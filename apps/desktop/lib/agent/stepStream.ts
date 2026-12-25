// Streaming readers for agent steps. Each one passes text to `onText` as it
// arrives and returns the same shape the adapter would have parsed from a
// non-streaming response, so the adapters' tool-call handling is unchanged.

/** Called with each piece of reply text as the model writes it. */
export type OnText = (delta: string) => void;

/** Tokens one model call used, as the provider reported them. */
export interface StepUsage {
  /** Prompt tokens, including any read from or written to the provider's cache. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** Called once per model call with the provider's own token counts. */
export type OnUsage = (usage: StepUsage) => void;

/** Usage from an OpenAI-style `usage` object (chat completions), if present. */
export function usageFromOpenAi(u: unknown): StepUsage | null {
  if (!u || typeof u !== "object") return null;
  const o = u as { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  if (typeof o.prompt_tokens !== "number" || typeof o.completion_tokens !== "number") return null;
  const cached = o.prompt_tokens_details?.cached_tokens;
  return { inputTokens: o.prompt_tokens, outputTokens: o.completion_tokens, ...(cached ? { cacheReadTokens: cached } : {}) };
}

/** An error the provider sent inside the stream (after a 200 response). */
export class ProviderStreamError extends Error {
  /** The provider's error object, as JSON text (same as an error response body). */
  readonly body: string;
  constructor(body: string) {
    super(`Provider error in stream: ${body.slice(0, 500)}`);
    this.name = "ProviderStreamError";
    this.body = body;
  }
}

async function* lines(res: Response): AsyncGenerator<string> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body");
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
    }
  }
  buf += dec.decode();
  if (buf.trim()) yield buf;
}

interface StreamedToolCall {
  id?: string;
  type: "function";
  function: { name: string; arguments: string };
}

/**
 * Reads an OpenAI-style chat-completions stream (`stream: true`) and returns
 * `{ choices: [{ message, finish_reason }] }` like the non-streaming body.
 * Tool-call fragments are joined by index.
 */
export async function readOpenAiChatStream(res: Response, onText: OnText): Promise<{
  choices: Array<{ message: { content: string; tool_calls?: StreamedToolCall[] }; finish_reason: string | null; cut_off?: true }>;
  usage?: unknown;
}> {
  let content = "";
  let usage: unknown;
  let finish: string | null = null;
  const calls: StreamedToolCall[] = [];
  for await (const line of lines(res)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let chunk: {
      error?: unknown;
      usage?: unknown;
      x_groq?: { usage?: unknown };
      choices?: Array<{
        delta?: { content?: string | null; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> };
        finish_reason?: string | null;
      }>;
    };
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.error) throw new ProviderStreamError(JSON.stringify({ error: chunk.error }));
    // Usage arrives on the last chunk (stream_options.include_usage), or in
    // Groq's x_groq field.
    if (chunk.usage) usage = chunk.usage;
    else if (chunk.x_groq?.usage) usage = chunk.x_groq.usage;
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta;
    if (typeof delta?.content === "string" && delta.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const tc of delta?.tool_calls ?? []) {
      const i = tc.index ?? calls.length;
      const call = (calls[i] ??= { type: "function", function: { name: "", arguments: "" } });
      if (tc.id) call.id = tc.id;
      if (tc.function?.name) call.function.name += tc.function.name;
      if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  const toolCalls = calls.filter(Boolean);
  const cutOff = finish === "length";
  // Some servers end tool-call streams with finish_reason "stop".
  if (toolCalls.length > 0 && finish !== "tool_calls") finish = "tool_calls";
  return {
    choices: [{
      message: { content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      finish_reason: finish,
      ...(cutOff ? { cut_off: true as const } : {}),
    }],
    ...(usage ? { usage } : {}),
  };
}

/**
 * Reads Ollama's /api/chat stream (newline-delimited JSON) and returns
 * `{ message: { content, tool_calls } }` like the non-streaming body.
 */
export async function readOllamaChatStream(res: Response, onText: OnText): Promise<{
  message: { content: string; tool_calls?: unknown[] };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}> {
  let content = "";
  let promptEval: number | undefined;
  let evalCount: number | undefined;
  let doneReason: string | undefined;
  const toolCalls: unknown[] = [];
  for await (const line of lines(res)) {
    if (!line.trim()) continue;
    let chunk: { error?: unknown; message?: { content?: string; tool_calls?: unknown[] }; done_reason?: string; prompt_eval_count?: number; eval_count?: number };
    try {
      chunk = JSON.parse(line);
    } catch {
      continue;
    }
    if (chunk.error) throw new ProviderStreamError(JSON.stringify({ error: chunk.error }));
    const piece = chunk.message?.content;
    if (typeof piece === "string" && piece) {
      content += piece;
      onText(piece);
    }
    if (Array.isArray(chunk.message?.tool_calls)) toolCalls.push(...chunk.message.tool_calls);
    if (typeof chunk.prompt_eval_count === "number") promptEval = chunk.prompt_eval_count;
    if (typeof chunk.eval_count === "number") evalCount = chunk.eval_count;
    if (typeof chunk.done_reason === "string") doneReason = chunk.done_reason;
  }
  return {
    message: { content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
    ...(doneReason ? { done_reason: doneReason } : {}),
    ...(promptEval !== undefined ? { prompt_eval_count: promptEval } : {}),
    ...(evalCount !== undefined ? { eval_count: evalCount } : {}),
  };
}
