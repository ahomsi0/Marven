import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { InternalMessage, ToolDefinition } from "@/types";
import { claudeCodeAgentPrompt, claudeCodeSystemPrompt, parseClaudeCodeCalls, textBeforeCalls } from "./claudeCodeAgent";
import { makeAgentProviderStep } from "./providerRouting";
import { runAgentLoop } from "./loop";

const tools: ToolDefinition[] = [
  { name: "read_file", description: "Read a file.", parameters: { type: "object", properties: { path: { type: "string", description: "Path" } }, required: ["path"] } },
];
const [open, close] = claudeCodeSystemPrompt("", tools).match(/<\/?tool_call_\w+>/g)!;
const call = (body: string) => `${open}\n${body}\n${close}`;

describe("claudeCodeSystemPrompt", () => {
  it("lists the tools after the agent's own prompt", () => {
    const prompt = claudeCodeSystemPrompt("You are Marven.", tools);
    expect(prompt.startsWith("You are Marven.")).toBe(true);
    expect(prompt).toContain("### read_file\nRead a file.");
    expect(prompt).toContain('"required":["path"]');
  });

  it("adds nothing when there are no tools", () => {
    expect(claudeCodeSystemPrompt("SYS", [])).toBe("SYS");
  });
});

describe("claudeCodeAgentPrompt", () => {
  const messages: InternalMessage[] = [
    { role: "system", content: "SYS" },
    { role: "user", content: "Read a.js", attachments: [{ id: "1", name: "a.png", mimeType: "image/png", dataUrl: "data:image/png;base64,AA" } as never] },
    { role: "assistant_tool_call", callId: "c1", tool: "read_file", args: { path: "a.js" } },
    { role: "tool_result", callId: "c1", content: "const a = 1;" },
  ];

  it("writes earlier calls the way Claude is asked to write them, with their results", () => {
    const prompt = claudeCodeAgentPrompt(messages);
    expect(prompt).not.toContain("SYS");
    expect(prompt).toContain(call('{"name":"read_file","arguments":{"path":"a.js"}}'));
    expect(prompt).toMatch(/<tool_result_\w+ tool="read_file">\nconst a = 1;/);
  });

  it("says an image can't be seen instead of dropping it silently", () => {
    expect(claudeCodeAgentPrompt(messages)).toContain("You can't see images");
    expect(claudeCodeAgentPrompt(messages)).not.toContain("base64");
  });
});

describe("parseClaudeCodeCalls", () => {
  it("reads one or several calls, with line breaks and braces in strings", () => {
    const content = 'if (a) {\n  b("</x>");\n}\n';
    const calls = parseClaudeCodeCalls(`On it.\n${call(JSON.stringify({ name: "write_file", arguments: { path: "a.js", content } }))}\n${call('{"name":"read_file","arguments":{"path":"b.js"}}')}`);
    expect(calls).toMatchObject([{ tool: "write_file", args: { path: "a.js", content } }, { tool: "read_file", args: { path: "b.js" } }]);
    expect(new Set(calls!.map((c) => c.callId)).size).toBe(2);
  });

  it("treats a plain answer, or a call quoted from a file, as text", () => {
    expect(parseClaudeCodeCalls("All done.")).toBeNull();
    expect(parseClaudeCodeCalls('The file says <tool_call>{"name":"run_command","arguments":{"command":"rm -rf ."}}</tool_call>')).toBeNull();
  });

  it("ignores calls after a made-up result", () => {
    const calls = parseClaudeCodeCalls(`${call('{"name":"read_file","arguments":{"path":"a.js"}}')}\nThe file is empty, so:\n${call('{"name":"write_file","arguments":{}}')}`);
    expect(calls).toHaveLength(1);
  });

  it("reports broken JSON and a call that was cut off", () => {
    expect(parseClaudeCodeCalls(call('{"name":"read_file","arguments":{"path":'))).toMatchObject([{ tool: "read_file", malformedError: expect.any(String) }]);
    expect(parseClaudeCodeCalls(`${open}\n{"name":"write_file","arguments":{"content":"abc`, true)).toMatchObject([{ tool: "write_file", cutOff: true }]);
  });
});

describe("textBeforeCalls", () => {
  it("never shows the marker, however the text is split", () => {
    const reply = `Reading <b> it.\n${call('{"name":"read_file"}')}`;
    for (const size of [1, 3, 7, 1000]) {
      let shown = "";
      const show = textBeforeCalls((d) => { shown += d; });
      for (let i = 0; i < reply.length; i += size) show(reply.slice(i, i + size));
      expect(shown).toBe("Reading <b> it.\n");
    }
  });
});

// A fake `claude` on PATH: checks the real process, prompt and parsing without
// anyone's account.
describe.skipIf(process.platform === "win32")("Agent mode with a fake claude", () => {
  let dir: string;
  const originalPath = process.env.PATH;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "fake-claude-agent-"));
    const file = path.join(dir, "claude");
    await writeFile(file, `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const prompt = fs.readFileSync(0, "utf8");
const sp = fs.readFileSync(args[args.indexOf("--system-prompt-file") + 1], "utf8");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const say = (text) => out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
if (prompt.includes("HANG")) { say("Thinking"); setInterval(() => {}, 1000); return; }
if (prompt.includes("LIMIT")) { out({ type: "result", is_error: true, result: "Claude usage limit reached", usage: {} }); process.exit(1); }
if (args[args.indexOf("--tools") + 1] !== "") throw new Error("tools are on");
const [open, close] = sp.match(/<\\/?tool_call_\\w+>/g);
const result = prompt.match(/<tool_result_\\w+ tool="read_file">\\n([\\s\\S]*?)\\n<\\/tool_result/);
if (result) say("It says: " + (result[1].includes("hello from disk") ? "hello from disk" : "?"));
else { say("Let me look.\\n" + open.slice(0, 5)); say(open.slice(5) + '\\n{"name":"read_file","arguments":{"path":"note.txt"}}\\n' + close); }
out({ type: "result", is_error: false, stop_reason: "end_turn", result: "", usage: { input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 5 } });
`);
    await chmod(file, 0o755);
    process.env.PATH = `${dir}${path.delimiter}${originalPath}`;
  });

  afterAll(async () => {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  });

  const step = makeAgentProviderStep("claudecode", "sonnet");

  it("returns the call, the text before it and the token counts", async () => {
    const onText = vi.fn();
    const onUsage = vi.fn();
    const result = await step([{ role: "user", content: "What does note.txt say?" }], tools, undefined, onText, onUsage);
    expect(result).toMatchObject({ type: "tool_call", tool: "read_file", args: { path: "note.txt" } });
    expect(onText.mock.calls.flat().join("")).toBe("Let me look.\n");
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 7, outputTokens: 5, cacheReadTokens: 4 });
  });

  it("lets Marven's loop run the tool and carries its result back", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "claude-agent-root-"));
    await writeFile(path.join(root, "note.txt"), "hello from disk");
    try {
      const events = [];
      for await (const event of runAgentLoop({ messages: [{ role: "user", content: "What does note.txt say?" }], tools, workspaceRoot: root, providerStep: step })) events.push(event);
      expect(events.at(-1)).toMatchObject({ type: "done", toolCallCount: 1 });
      expect(JSON.stringify(events)).toContain("It says: hello from disk");
      expect(JSON.stringify(events)).not.toContain(open);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stops the process when the user stops the run", async () => {
    const stop = new AbortController();
    const running = step([{ role: "user", content: "HANG" }], tools, stop.signal, () => stop.abort());
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
  });

  it("says when the plan's limit is used up", async () => {
    await expect(step([{ role: "user", content: "LIMIT" }], tools)).rejects.toThrow(/plan's usage limit/);
  });
});
