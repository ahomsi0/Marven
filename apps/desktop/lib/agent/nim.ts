import type { ToolDefinition, InternalMessage } from "@/types";
import type { ProviderStepResult } from "./groq";
import { hitLengthLimit, markCutOff, parseOpenAiStyleToolCall } from "./groq";
import { stripAttachments } from "@/lib/imageHelpers";
import { parseNarratedToolCall } from "./parseNarratedToolCall";
import { readOpenAiChatStream, usageFromOpenAi, type OnText, type OnUsage } from "./stepStream";

const NIM_API_URL = "https://integrate.api.nvidia.com/v1/chat/completions";

function toNimMessages(messages: InternalMessage[]): Array<Record<string, unknown>> {
  return messages.flatMap((m) => {
    if (m.role === "system") return [{ role: "system", content: m.content }];
    if (m.role === "user") {
      const content = m.attachments?.length
        ? stripAttachments(m.content, m.attachments)
        : m.content;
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

export async function nimAgentStep(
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
  const key = process.env.NIM_API_KEY;
  if (!key) throw new Error("NIM_API_KEY is not set. Add it in Settings → Model APIs.");

  const res = await fetch(NIM_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages: toNimMessages(messages),
      tools: tools.map((t) => ({ type: "function", function: t })),
      tool_choice: "auto",
      temperature: 0.2,
      // Usage arrives on the stream's last chunk only when asked for.
      ...(onText ? { stream: true, stream_options: { include_usage: true } } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`NIM error (${res.status}): ${text || "unknown"}`);
  }

  const data = onText ? await readOpenAiChatStream(res, onText) : await res.json();
  const usage = usageFromOpenAi(data.usage);
  if (usage) onUsage?.(usage);
  const choice = data.choices?.[0];

  // Dispatch native tool_calls whenever they're present — NIM sometimes
  // returns them with finish_reason="stop" instead of "tool_calls", and the
  // previous strict check made the agent fall through to "text" and just
  // describe the call instead of executing it.
  if (choice?.message?.tool_calls?.length) {
    const calls = markCutOff(choice.message.tool_calls.map((tc: Parameters<typeof parseOpenAiStyleToolCall>[0]) =>
      parseOpenAiStyleToolCall(tc, "nim-call"),
    ), hitLengthLimit(choice));
    if (calls.length === 1) {
      // Keep malformedError: the loop reports it to the model instead of
      // running the tool with empty arguments.
      return { type: "tool_call", ...calls[0] };
    }
    return { type: "tool_calls", calls };
  }

  const content = (choice?.message?.content as string ?? "").trim();
  const narrated = parseNarratedToolCall(content);
  if (narrated) {
    return { type: "tool_call", callId: `nim-narrated-${Date.now()}`, tool: narrated.tool, args: narrated.args };
  }
  return { type: "text", content };
}
