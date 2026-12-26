import type { ToolDefinition, InternalMessage } from "@/types";
import { groqUserMessageContent } from "@/lib/imageHelpers";
import { parseNarratedToolCall } from "./parseNarratedToolCall";
import { ProviderStreamError, readOpenAiChatStream, usageFromOpenAi, type OnText, type OnUsage } from "./stepStream";

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";

export interface ProviderToolCall {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  /** Set when `arguments` wasn't valid JSON — the loop reports it back to the model instead of executing with empty args. */
  malformedError?: string;
  /** Set when the reply hit its length limit inside this call: its arguments may be missing their end. */
  cutOff?: boolean;
}

export type ProviderStepResult =
  | { type: "tool_call"; callId: string; tool: string; args: Record<string, unknown>; malformedError?: string; cutOff?: boolean }
  | { type: "tool_calls"; calls: ProviderToolCall[] }
  | { type: "text"; content: string };

/** Whether an OpenAI-style reply stopped at its length limit. */
export function hitLengthLimit(choice: { finish_reason?: unknown; cut_off?: unknown } | undefined): boolean {
  return choice?.finish_reason === "length" || choice?.cut_off === true;
}

/**
 * Marks the last call of a reply that hit its length limit. Calls before it
 * are whole; the last may have been closed for the model halfway through (some
 * servers and SDKs repair the JSON), which reads as "replace with nothing".
 */
export function markCutOff(calls: ProviderToolCall[], cutOff: boolean): ProviderToolCall[] {
  return cutOff ? calls.map((c, i) => (i === calls.length - 1 ? { ...c, cutOff: true } : c)) : calls;
}

/**
 * Parse one OpenAI-style tool call. Handles providers that deliver
 * `arguments` as a JSON string or as an already-parsed object, and flags
 * unparseable arguments instead of silently executing with `{}`.
 */
export function parseOpenAiStyleToolCall(
  tc: { id?: string; function?: { name?: string; arguments?: unknown } },
  fallbackCallId: string,
): ProviderToolCall {
  const callId = tc.id || `${fallbackCallId}-${Date.now()}`;
  const tool = tc.function?.name ?? "";
  const rawArgs = tc.function?.arguments;
  if (rawArgs && typeof rawArgs === "object") {
    return { callId, tool, args: rawArgs as Record<string, unknown> };
  }
  if (typeof rawArgs === "string") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object") {
        return { callId, tool, args: parsed as Record<string, unknown> };
      }
      return {
        callId,
        tool,
        args: {},
        malformedError: "arguments decoded to a non-object",
      };
    } catch (err) {
      return {
        callId,
        tool,
        args: {},
        malformedError:
          err instanceof Error ? err.message : "arguments were not valid JSON",
      };
    }
  }
  return { callId, tool, args: {} };
}

/** Convert internal loop messages to the Groq (OpenAI-compatible) format. */
function toGroqMessages(
  messages: InternalMessage[],
  model: string
): Array<Record<string, unknown>> {
  return messages.flatMap((m) => {
    if (m.role === "system") return [{ role: "system", content: m.content }];
    if (m.role === "user") {
      const content = groqUserMessageContent(m.content, m.attachments, model);
      return [{ role: "user", content }];
    }
    if (m.role === "assistant") return [{ role: "assistant", content: m.content }];
    if (m.role === "assistant_tool_call") {
      return [{
        role: "assistant",
        content: null,
        tool_calls: [{
          id: m.callId,
          type: "function",
          function: { name: m.tool, arguments: JSON.stringify(m.args) },
        }],
      }] as Array<Record<string, unknown>>;
    }
    if (m.role === "tool_result") {
      return [{ role: "tool", tool_call_id: m.callId, content: m.content }];
    }
    return [];
  }) as Array<Record<string, unknown>>;
}

/** Waits `ms`, or rejects with an AbortError as soon as `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Llama models sometimes narrate the tool call as text instead of using
 * OpenAI tool_calls JSON. Groq then reports an error with the raw output in
 * failed_generation; parse it ourselves so the loop can continue.
 */
function recoverFailedGeneration(errorBody: string): ProviderStepResult | null {
  try {
    const parsed = JSON.parse(errorBody);
    const raw: string = parsed?.error?.failed_generation ?? "";
    const narrated = parseNarratedToolCall(raw);
    if (narrated) {
      return { type: "tool_call", callId: `groq-fallback-${Date.now()}`, tool: narrated.tool, args: narrated.args };
    }
    // A tool that doesn't exist (gpt-oss makes some up, like
    // "repo_browser.open_file"). Passed on, so the loop tells the model instead
    // of the whole run ending. Tool names can't have dots in the next request.
    const made = JSON.parse(raw) as { name?: unknown; arguments?: unknown } | null;
    if (typeof made?.name === "string" && made.name) {
      const args = made.arguments && typeof made.arguments === "object" && !Array.isArray(made.arguments) ? made.arguments as Record<string, unknown> : {};
      return { type: "tool_call", callId: `groq-fallback-${Date.now()}`, tool: made.name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64), args };
    }
  } catch { /* not JSON */ }
  return null;
}

const DEFAULT_RATE_LIMIT_WAIT_MS = 6_000;
/** Longer than this isn't a pause but a used-up allowance: say so instead of waiting. */
const MAX_RATE_LIMIT_WAIT_MS = 90_000;

/** What Groq says about a refused request: how long to wait, and which allowance ran out. */
function readRateLimit(errorBody: string, retryAfter: string | null): { waitMs: number; limit: string } {
  let message = "";
  try {
    message = String(JSON.parse(errorBody)?.error?.message ?? "");
  } catch { /* not JSON */ }
  // "Please try again in 14m24s", "in 7.66s", "in 1h2m3.5s", "in 430ms"
  const units: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1_000, ms: 1 };
  const wait = message.match(/try again in ((?:[\d.]+(?:ms|h|m|s))+)/i)?.[1] ?? "";
  let waitMs = 0;
  for (const [, amount, unit] of wait.matchAll(/([\d.]+)(ms|h|m|s)/gi)) waitMs += parseFloat(amount) * units[unit.toLowerCase()];
  if (!waitMs && Number(retryAfter) > 0) waitMs = Number(retryAfter) * 1_000;
  const limit = message.match(/\b(requests|tokens) per (minute|hour|day)\b[^:]*: Limit (\d+(?:,\d+)*)/i);
  return {
    waitMs: waitMs ? Math.ceil(waitMs) + 500 : DEFAULT_RATE_LIMIT_WAIT_MS,
    limit: limit ? `${limit[3]} ${limit[1].toLowerCase()} per ${limit[2].toLowerCase()}` : "",
  };
}

function rateLimitMessage(model: string, waitMs: number, limit: string): string {
  const minutes = Math.ceil(waitMs / 60_000);
  const when = waitMs <= MAX_RATE_LIMIT_WAIT_MS ? "in a moment" : minutes < 120 ? `in about ${minutes} minutes` : `in about ${Math.round(minutes / 60)} hours`;
  const why = limit ? `your Groq plan allows ${limit} for ${model}, and they are used up` : `Groq isn't taking more requests for ${model} right now`;
  return `Rate limit reached: ${why}. Try again ${when}, or choose another model.`;
}

export async function groqAgentStep(
  messages: InternalMessage[],
  tools: ToolDefinition[],
  model: string,
  /** Stop: cancels the request and any rate-limit wait. */
  signal?: AbortSignal,
  /** Streams the reply text as it's written (the result is the same either way). */
  onText?: OnText,
  /** Receives the provider's token counts for this call. */
  onUsage?: OnUsage,
  _attempt = 0
): Promise<ProviderStepResult> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set in .env.local");

  const res = await fetch(GROQ_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages: toGroqMessages(messages, model),
      tools: tools.map((t) => ({ type: "function", function: t })),
      tool_choice: "auto",
      temperature: 0.2,
      ...(onText ? { stream: true } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");

    if (res.status === 429) {
      const { waitMs, limit } = readRateLimit(text, res.headers.get("retry-after"));
      if (_attempt >= 3 || waitMs > MAX_RATE_LIMIT_WAIT_MS) throw new Error(rateLimitMessage(model, waitMs, limit));
      await sleep(waitMs, signal);
      return groqAgentStep(messages, tools, model, signal, onText, onUsage, _attempt + 1);
    }

    if (res.status === 400) {
      const recovered = recoverFailedGeneration(text);
      if (recovered) return recovered;
    }

    throw new Error(`Groq error (${res.status}): ${text || "unknown"}`);
  }

  let data;
  if (onText) {
    try {
      data = await readOpenAiChatStream(res, onText);
    } catch (err) {
      // In a stream, Groq reports a failed tool call as an error event.
      if (err instanceof ProviderStreamError) {
        const recovered = recoverFailedGeneration(err.body);
        if (recovered) return recovered;
        throw new Error(`Groq error: ${err.body}`);
      }
      throw err;
    }
  } else {
    data = await res.json();
  }
  const usage = usageFromOpenAi(data.usage);
  if (usage) onUsage?.(usage);
  const choice = data.choices?.[0];

  if ((choice?.finish_reason === "tool_calls" || hitLengthLimit(choice)) && choice.message?.tool_calls?.length) {
    const calls = markCutOff(choice.message.tool_calls.map((tc: Parameters<typeof parseOpenAiStyleToolCall>[0]) =>
      parseOpenAiStyleToolCall(tc, "groq-call"),
    ), hitLengthLimit(choice));
    if (calls.length === 1) {
      // Keep malformedError: the loop reports it to the model instead of
      // running the tool with empty arguments.
      return { type: "tool_call", ...calls[0] };
    }
    return { type: "tool_calls", calls };
  }

  const content = (choice?.message?.content as string ?? "").trim();
  // Successful response but the model narrated a tool call inside the text.
  // Recover so the user doesn't have to copy-paste the call themselves.
  const narrated = parseNarratedToolCall(content);
  if (narrated) {
    return { type: "tool_call", callId: `groq-narrated-${Date.now()}`, tool: narrated.tool, args: narrated.args };
  }
  return { type: "text", content };
}
