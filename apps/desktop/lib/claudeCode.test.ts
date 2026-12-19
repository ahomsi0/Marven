import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildClaudeCodePrompt,
  claudeCodeArgs,
  claudeCodeStatus,
  describeClaudeCodeError,
  parseAuthStatus,
  parseClaudeCodeLine,
  streamClaudeCode,
} from "./claudeCode";
import { parseChatStream } from "./chatStream";
import { providerStreamer } from "./providerStreams";
import { makeAgentProviderStep, CLAUDE_CODE_AGENT_MESSAGE } from "./agent/providerRouting";

describe("claudeCodeArgs", () => {
  it("runs headless with no tools, settings, MCP servers or saved session", () => {
    const args = claudeCodeArgs("opus", "/tmp/sp.txt");
    expect(args[0]).toBe("-p");
    expect(args).toEqual(expect.arrayContaining(["--output-format", "stream-json", "--include-partial-messages", "--strict-mcp-config", "--no-session-persistence"]));
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
    expect(args[args.indexOf("--system-prompt-file") + 1]).toBe("/tmp/sp.txt");
  });

  it("falls back to the default model", () => {
    const args = claudeCodeArgs("", "/tmp/sp.txt");
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
  });
});

describe("buildClaudeCodePrompt", () => {
  it("sends a single message as is", () => {
    expect(buildClaudeCodePrompt([{ role: "user", content: "hi" }])).toBe("hi");
  });

  it("puts earlier turns in a transcript and the latest message last", () => {
    const prompt = buildClaudeCodePrompt([
      { role: "user", content: "My name is Sam." },
      { role: "assistant", content: "Hello Sam." },
      { role: "user", content: "What's my name?" },
    ]);
    expect(prompt).toContain("User: My name is Sam.");
    expect(prompt).toContain("Assistant: Hello Sam.");
    expect(prompt.trim().endsWith("What's my name?")).toBe(true);
  });

  it("returns nothing for an empty conversation", () => {
    expect(buildClaudeCodePrompt([])).toBe("");
  });
});

describe("parseClaudeCodeLine", () => {
  it("reads text deltas", () => {
    const line = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hel" } } });
    expect(parseClaudeCodeLine(line)).toEqual({ kind: "text", text: "Hel" });
  });

  it("ignores thinking deltas and other events", () => {
    const thinking = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "…" } } });
    expect(parseClaudeCodeLine(thinking).kind).toBe("other");
    expect(parseClaudeCodeLine(JSON.stringify({ type: "system", subtype: "init" })).kind).toBe("other");
    expect(parseClaudeCodeLine("not json").kind).toBe("other");
  });

  it("reads a successful result with usage, counting cached input", () => {
    const line = JSON.stringify({
      type: "result", subtype: "success", is_error: false, result: "Hello",
      usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 7 },
    });
    expect(parseClaudeCodeLine(line)).toEqual({
      kind: "result", isError: false, message: "Hello",
      usage: { prompt_tokens: 17, completion_tokens: 7, total_tokens: 24 },
    });
  });

  it("flags an error result even when subtype says success", () => {
    const line = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate", usage: { input_tokens: 0, output_tokens: 0 } });
    expect(parseClaudeCodeLine(line)).toMatchObject({ kind: "result", isError: true, message: "Failed to authenticate", usage: null });
  });
});

describe("describeClaudeCodeError", () => {
  it("explains sign-in problems", () => {
    expect(describeClaudeCodeError("Failed to authenticate: OAuth session expired and could not be refreshed")).toMatch(/isn't signed in/);
    expect(describeClaudeCodeError("Invalid API key · Fix external API key")).toMatch(/isn't signed in/);
  });

  it("explains an old Claude Code", () => {
    expect(describeClaudeCodeError("error: unknown option '--system-prompt-file'")).toMatch(/too old/);
  });

  it("passes other messages through", () => {
    expect(describeClaudeCodeError("Something odd")).toBe("Something odd");
  });
});

describe("parseAuthStatus", () => {
  it("keeps only the sign-in state", () => {
    const status = parseAuthStatus(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.com", orgName: "Org" }));
    expect(status).toEqual({ installed: true, loggedIn: true });
  });

  it("treats unreadable output as signed out", () => {
    expect(parseAuthStatus("oops")).toMatchObject({ installed: true, loggedIn: false });
  });
});

describe("routing", () => {
  it("chat streams through Claude Code", () => {
    expect(providerStreamer("claudecode")?.defaultModel).toBe("sonnet");
  });

  it("Agent mode refuses Claude Code instead of falling through to Ollama", async () => {
    await expect(makeAgentProviderStep("claudecode", "sonnet")([], [])).rejects.toThrow(CLAUDE_CODE_AGENT_MESSAGE);
  });
});

// Runs a fake `claude` on PATH, so this checks the real spawn, stdin and
// stream parsing without touching anyone's account.
describe.skipIf(process.platform === "win32")("streamClaudeCode with a fake claude", () => {
  let binDir: string;
  const originalPath = process.env.PATH;

  beforeAll(async () => {
    binDir = await mkdtemp(path.join(tmpdir(), "fake-claude-"));
    const script = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: process.env.FAKE_CLAUDE_SIGNED_OUT ? false : true, email: "x@example.com" }));
  process.exit(process.env.FAKE_CLAUDE_SIGNED_OUT ? 1 : 0);
}
const fs = require("fs");
const prompt = fs.readFileSync(0, "utf8");
const sp = fs.readFileSync(args[args.indexOf("--system-prompt-file") + 1], "utf8");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
out({ type: "system", subtype: "init" });
if (process.env.FAKE_CLAUDE_FAIL) {
  out({ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate: OAuth session expired", usage: {} });
  process.exit(1);
}
if (process.env.ANTHROPIC_API_KEY) {
  out({ type: "result", subtype: "success", is_error: true, result: "leaked key", usage: {} });
  process.exit(1);
}
for (const piece of ["echo:", prompt, "|sys:", sp]) {
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: piece } } });
}
out({ type: "result", subtype: "success", is_error: false, result: "", usage: { input_tokens: 3, output_tokens: 4 } });
`;
    const file = path.join(binDir, "claude");
    await writeFile(file, script);
    await chmod(file, 0o755);
    process.env.PATH = `${binDir}${path.delimiter}${originalPath}`;
  });

  afterAll(async () => {
    process.env.PATH = originalPath;
    delete process.env.FAKE_CLAUDE_FAIL;
    delete process.env.FAKE_CLAUDE_SIGNED_OUT;
    await rm(binDir, { recursive: true, force: true });
  });

  async function readAll(stream: ReadableStream<Uint8Array>) {
    const reader = stream.getReader();
    const dec = new TextDecoder();
    let raw = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += dec.decode(value, { stream: true });
    }
    return parseChatStream(raw, true);
  }

  it("streams the reply and usage, sending the prompt on stdin and the system prompt in a file", async () => {
    const parsed = await readAll(streamClaudeCode([{ role: "user", content: "ping" }], "sonnet", "SYS"));
    expect(parsed.error).toBeFalsy();
    expect(parsed.text).toBe("echo:ping|sys:SYS");
    expect(parsed.usage).toMatchObject({ prompt_tokens: 3, completion_tokens: 4 });
  });

  it("does not pass Marven's Anthropic key to Claude Code", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-marven-settings";
    try {
      const parsed = await readAll(streamClaudeCode([{ role: "user", content: "ping" }], "sonnet"));
      expect(parsed.error).toBeFalsy();
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("reports Claude Code's errors as a provider error", async () => {
    process.env.FAKE_CLAUDE_FAIL = "1";
    try {
      const parsed = await readAll(streamClaudeCode([{ role: "user", content: "ping" }], "sonnet"));
      expect(parsed.error?.message).toMatch(/isn't signed in/);
    } finally {
      delete process.env.FAKE_CLAUDE_FAIL;
    }
  });

  it("checks sign-in without keeping the account details", async () => {
    expect(await claudeCodeStatus()).toEqual({ installed: true, loggedIn: true });
    process.env.FAKE_CLAUDE_SIGNED_OUT = "1";
    try {
      expect(await claudeCodeStatus()).toEqual({ installed: true, loggedIn: false });
    } finally {
      delete process.env.FAKE_CLAUDE_SIGNED_OUT;
    }
  });

  it("says when Claude Code isn't installed", async () => {
    process.env.PATH = "/nonexistent";
    try {
      expect(await claudeCodeStatus()).toMatchObject({ installed: false, loggedIn: false });
      const parsed = await readAll(streamClaudeCode([{ role: "user", content: "ping" }], "sonnet"));
      expect(parsed.error?.message).toMatch(/isn't installed/);
    } finally {
      process.env.PATH = `${binDir}${path.delimiter}${originalPath}`;
    }
  });
});
