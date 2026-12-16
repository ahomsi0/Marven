// Streaming readers for agent steps. Each one passes text to `onText` as it
// arrives and returns the same shape the adapter would have parsed from a
// non-streaming response, so the adapters' tool-call handling is unchanged.

/** Called with each piece of reply text as the model writes it. */
export type OnText = (delta: string) => void;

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
  choices: Array<{ message: { content: string; tool_calls?: StreamedToolCall[] }; finish_reason: string | null }>;
}> {
  let content = "";
  let finish: string | null = null;
  const calls: StreamedToolCall[] = [];
  for await (const line of lines(res)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let chunk: {
      error?: unknown;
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
  // Some servers end tool-call streams with finish_reason "stop".
  if (toolCalls.length > 0 && finish !== "tool_calls") finish = "tool_calls";
  return {
    choices: [{
      message: { content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      finish_reason: finish,
    }],
  };
}

/**
 * Reads Ollama's /api/chat stream (newline-delimited JSON) and returns
 * `{ message: { content, tool_calls } }` like the non-streaming body.
 */
export async function readOllamaChatStream(res: Response, onText: OnText): Promise<{
  message: { content: string; tool_calls?: unknown[] };
}> {
  let content = "";
  const toolCalls: unknown[] = [];
  for await (const line of lines(res)) {
    if (!line.trim()) continue;
    let chunk: { error?: unknown; message?: { content?: string; tool_calls?: unknown[] } };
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
  }
  return { message: { content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } };
}
