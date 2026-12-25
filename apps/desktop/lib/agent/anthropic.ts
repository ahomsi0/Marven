// lib/agent/anthropic.ts — Anthropic agent step adapter

import Anthropic from "@anthropic-ai/sdk";
import type { ToolDefinition, InternalMessage } from "@/types";
import { markCutOff, type ProviderStepResult } from "./groq";
import { buildAnthropicContent } from "@/lib/imageHelpers";
import { parseNarratedToolCall } from "./parseNarratedToolCall";
import { ANTHROPIC_REFUSAL_MESSAGE } from "@/lib/anthropic";
import type { OnText, OnUsage } from "./stepStream";

/** Extract system prompt and convert remaining messages to Anthropic format. */
function toAnthropicMessages(messages: InternalMessage[]): {
  system: string;
  messages: Anthropic.MessageParam[];
} {
  const systemMsg = messages.find((m) => m.role === "system");
  const system = systemMsg?.content ?? "";

  const converted: Anthropic.MessageParam[] = messages
    .filter((m) => m.role !== "system")
    .flatMap((m): Anthropic.MessageParam[] => {
      if (m.role === "user") {
        const content = m.attachments?.length
          ? buildAnthropicContent(m.content, m.attachments)
          : m.content;
        return [{ role: "user" as const, content: content as Anthropic.MessageParam["content"] }];
      }
      if (m.role === "assistant") {
        return [{ role: "assistant" as const, content: m.content }];
      }
      if (m.role === "assistant_tool_call") {
        return [
          {
            role: "assistant" as const,
            content: [
              {
                type: "tool_use" as const,
                id: m.callId,
                name: m.tool,
                input: m.args,
              },
            ],
          },
        ];
      }
      if (m.role === "tool_result") {
        return [
          {
            role: "user" as const,
            content: [
              {
                type: "tool_result" as const,
                tool_use_id: m.callId,
                content: m.content,
              },
            ],
          },
        ];
      }
      return [];
    });

  return { system, messages: converted };
}

const EPHEMERAL = { type: "ephemeral" } as const;

/** Start of the line every agent system prompt ends with (lib/agent/systemPrompts.ts). */
const VOLATILE_TAIL_MARKER = "\n\nCurrent date and time:";

/**
 * The system prompt as blocks: everything up to the date/time line, which is
 * the same on every request and gets a cache breakpoint, then the date/time
 * line (and anything after it, such as plan-mode instructions), which changes
 * on every message and so stays outside the cached part.
 */
export function cachedSystem(system: string): Anthropic.TextBlockParam[] | string {
  if (!system) return system;
  const at = system.lastIndexOf(VOLATILE_TAIL_MARKER);
  if (at <= 0) return [{ type: "text", text: system, cache_control: EPHEMERAL }];
  return [
    { type: "text", text: system.slice(0, at), cache_control: EPHEMERAL },
    { type: "text", text: system.slice(at + 2) },
  ];
}

export async function anthropicAgentStep(
  messages: InternalMessage[],
  tools: ToolDefinition[],
  model: string,
  /** Stop: cancels the request. */
  signal?: AbortSignal,
  /** Streams the reply text as it's written (the result is the same either way). */
  onText?: OnText,
  /** Receives the provider's token counts for this call. */
  onUsage?: OnUsage,
): Promise<ProviderStepResult> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set in Settings");

  const client = new Anthropic({ apiKey: key });
  const { system, messages: anthropicMessages } = toAnthropicMessages(messages);

  // Current Claude models think before answering and that counts against
  // max_tokens. 16000 leaves room for it while staying under the SDK's limit
  // for non-streaming requests. Thinking blocks aren't kept in the history,
  // which the API accepts (each step reasons afresh).
  // Prompt caching. An agent run re-sends the same tools, system prompt and
  // growing conversation on every step; cached, those cost a tenth and are
  // read faster. Breakpoints: the tool list and the stable part of the system
  // prompt (both reused across messages), and, through the top-level
  // cache_control, the conversation so far (reused by the next step).
  const anthropicTools = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Tool["input_schema"],
  }));
  if (anthropicTools.length > 0) {
    anthropicTools[anthropicTools.length - 1] = { ...anthropicTools[anthropicTools.length - 1], cache_control: EPHEMERAL } as (typeof anthropicTools)[number];
  }
  const params = {
    model,
    max_tokens: 16000,
    system: cachedSystem(system),
    messages: anthropicMessages,
    tools: anthropicTools,
    cache_control: EPHEMERAL,
  } satisfies Anthropic.MessageCreateParamsNonStreaming;
  let response: Anthropic.Message;
  if (onText) {
    const stream = client.messages.stream(params, { signal });
    stream.on("text", (delta) => onText(delta));
    response = await stream.finalMessage();
  } else {
    response = await client.messages.create(params, { signal });
  }
  {
    // input_tokens counts only uncached input: add the cached parts so the
    // total is the real prompt size.
    const u = response.usage;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    onUsage?.({
      inputTokens: u.input_tokens + cacheRead + cacheWrite,
      outputTokens: u.output_tokens,
      ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
      ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
    });
  }

  if (response.stop_reason === "refusal") {
    return { type: "text", content: ANTHROPIC_REFUSAL_MESSAGE };
  }

  // Collect ALL tool_use blocks — Claude routinely emits parallel calls, and
  // dropping the rest silently discarded requested work. Text Claude writes
  // alongside tool_use (a sentence like "I'll read the file") is narration and
  // isn't shown; the final answer comes as its own text reply.
  const toolUseBlocks = response.content.filter(
    (b): b is Extract<typeof b, { type: "tool_use" }> => b.type === "tool_use",
  );
  if (toolUseBlocks.length > 0) {
    // Out of room mid-call, the API still hands over the arguments written so
    // far as if they were whole.
    const outOfRoom = ["max_tokens", "model_context_window_exceeded"].includes(response.stop_reason ?? "");
    const calls = markCutOff(
      toolUseBlocks.map((b) => ({ callId: b.id, tool: b.name, args: (b.input ?? {}) as Record<string, unknown> })),
      outOfRoom && response.content.at(-1)?.type === "tool_use",
    );
    return calls.length === 1 ? { type: "tool_call", ...calls[0] } : { type: "tool_calls", calls };
  }

  // Text response
  const textBlock = response.content.find((b) => b.type === "text");
  const text = textBlock && textBlock.type === "text" ? textBlock.text.trim() : "";
  const narrated = parseNarratedToolCall(text);
  if (narrated) {
    return { type: "tool_call", callId: `anthropic-narrated-${Date.now()}`, tool: narrated.tool, args: narrated.args };
  }
  return { type: "text", content: text };
}
