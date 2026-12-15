// Summarize and inline edit must use the provider the user picked. With a
// local provider (Ollama, LM Studio, llama-server) they used to fall through
// to Groq, sending local-only users' conversations and code to the cloud.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { ERROR_SENTINEL } from "@/lib/chatStream";

const textStream = (text: string) => () =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });

const streamGroq = vi.fn(textStream("from groq"));
const streamOllama = vi.fn(textStream("• from ollama"));
const streamLMStudio = vi.fn(textStream("• from lm studio"));
const streamLlamaServer = vi.fn(textStream("• from llama-server"));
const streamAnthropic = vi.fn(textStream("• from claude"));

vi.mock("@/lib/groq", () => ({ streamGroq, DEFAULT_MODEL: "g" }));
vi.mock("@/lib/ollama", () => ({ streamOllama, DEFAULT_MODEL: "phi3" }));
vi.mock("@/lib/lmstudio", () => ({ streamLMStudio, DEFAULT_MODEL: "local-model" }));
vi.mock("@/lib/llamaserver", () => ({ streamLlamaServer, DEFAULT_MODEL: "local-model" }));
vi.mock("@/lib/anthropic", () => ({ streamAnthropic, DEFAULT_MODEL: "claude-default" }));
vi.mock("@/lib/openai", () => ({ streamOpenAI: vi.fn(textStream("o")), DEFAULT_MODEL: "o" }));
vi.mock("@/lib/openrouter", () => ({ streamOpenRouter: vi.fn(textStream("r")), DEFAULT_MODEL: "r" }));
vi.mock("@/lib/nim", () => ({ streamNim: vi.fn(textStream("n")), DEFAULT_MODEL: "n" }));

const summarize = (await import("./summarize/route")).POST;
const inlineEdit = (await import("./inline-edit/route")).POST;

function req(body: unknown): NextRequest {
  return {
    json: async () => body,
    headers: new Headers(),
    signal: new AbortController().signal,
  } as unknown as NextRequest;
}

const conversation = [
  { role: "user" as const, content: "secret project details" },
  { role: "assistant" as const, content: "noted" },
];

beforeEach(() => vi.clearAllMocks());

describe("/api/agent/summarize", () => {
  it.each([
    ["ollama", streamOllama, "• from ollama"],
    ["lmstudio", streamLMStudio, "• from lm studio"],
    ["llamaserver", streamLlamaServer, "• from llama-server"],
  ] as const)("summarizes a %s thread locally and never calls Groq", async (provider, stream, expected) => {
    const res = await summarize(req({ messages: conversation, provider, model: "qwen2.5-coder" }));
    expect(res.status).toBe(200);
    expect((await res.json()).summary).toBe(expected);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(streamGroq).not.toHaveBeenCalled();
  });

  it("sends the conversation and the thread's own model", async () => {
    await summarize(req({ messages: conversation, provider: "ollama", model: "qwen2.5-coder" }));
    const [messages, model] = streamOllama.mock.calls[0] as unknown as [Array<{ content: string }>, string];
    expect(model).toBe("qwen2.5-coder");
    expect(messages[0].content).toContain("secret project details");
  });

  it("uses a cheaper Claude model when none is named", async () => {
    await summarize(req({ messages: conversation, provider: "anthropic" }));
    expect((streamAnthropic.mock.calls[0] as unknown as [unknown, string])[1]).toBe("claude-haiku-5-5");
  });

  it("returns an error, not an empty summary, when the provider fails", async () => {
    streamOllama.mockImplementationOnce(
      textStream(`${ERROR_SENTINEL}${JSON.stringify({ provider: "Ollama", message: "model not found" })}`),
    );
    const res = await summarize(req({ messages: conversation, provider: "ollama", model: "m" }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("model not found");
  });

  it("refuses an unknown provider instead of sending it to Groq", async () => {
    const res = await summarize(req({ messages: conversation, provider: "constructor" }));
    expect(res.status).toBe(400);
    expect(streamGroq).not.toHaveBeenCalled();
  });
});

describe("/api/agent/inline-edit", () => {
  const edit = (provider: string) => ({ selection: "const a = 1;", instruction: "rename a to b", provider, model: "m" });

  it.each([
    ["ollama", streamOllama],
    ["lmstudio", streamLMStudio],
    ["llamaserver", streamLlamaServer],
  ] as const)("rewrites with %s and never calls Groq", async (provider, stream) => {
    const res = await inlineEdit(req(edit(provider)));
    expect(res.status).toBe(200);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(streamGroq).not.toHaveBeenCalled();
  });

  it("still defaults to Groq when no provider is named", async () => {
    await inlineEdit(req({ selection: "x", instruction: "y" }));
    expect(streamGroq).toHaveBeenCalledTimes(1);
  });
});
