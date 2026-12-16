import { describe, expect, it } from "vitest";
import { ProviderStreamError, readOllamaChatStream, readOpenAiChatStream } from "./stepStream";

function streamOf(chunks: string[]): Response {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  }));
}

describe("readOpenAiChatStream", () => {
  it("passes text on as it arrives and returns the whole message", async () => {
    const pieces: string[] = [];
    const data = await readOpenAiChatStream(streamOf([
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]), (d) => pieces.push(d));
    expect(pieces).toEqual(["Hel", "lo"]);
    expect(data.choices[0]).toEqual({ message: { content: "Hello" }, finish_reason: "stop" });
  });

  it("joins tool-call fragments split across chunks (and across a chunk boundary mid-line)", async () => {
    const data = await readOpenAiChatStream(streamOf([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read_','file","arguments":"{\\"pa"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\"a.ts\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"c2","function":{"name":"list_files","arguments":"{}"}}]},"finish_reason":"stop"}]}\n\n',
    ]), () => {});
    expect(data.choices[0].finish_reason).toBe("tool_calls");
    expect(data.choices[0].message.tool_calls).toEqual([
      { id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
      { id: "c2", type: "function", function: { name: "list_files", arguments: "{}" } },
    ]);
  });

  it("raises an error the provider sends inside the stream", async () => {
    await expect(readOpenAiChatStream(streamOf(['data: {"error":{"message":"tool_use_failed","failed_generation":"x"}}\n\n']), () => {}))
      .rejects.toBeInstanceOf(ProviderStreamError);
  });
});

describe("readOllamaChatStream", () => {
  it("streams content and collects tool calls", async () => {
    const pieces: string[] = [];
    const data = await readOllamaChatStream(streamOf([
      '{"message":{"content":"Let me "}}\n{"message":{"content":"look"}}\n',
      '{"message":{"content":"","tool_calls":[{"function":{"name":"list_files","arguments":{}}}]},"done":true}\n',
    ]), (d) => pieces.push(d));
    expect(pieces).toEqual(["Let me ", "look"]);
    expect(data.message.content).toBe("Let me look");
    expect(data.message.tool_calls).toHaveLength(1);
  });
});
