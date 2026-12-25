import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import type { NextRequest } from "next/server";

// Capture options handed to runAgentLoop.
const captured: { opts: { messages: unknown[]; systemPrompt?: string } | null } = { opts: null };

vi.mock("@/lib/agent/loop", () => ({
  runAgentLoop: vi.fn(async function* (opts: { messages: unknown[]; systemPrompt?: string }) {
    captured.opts = opts;
    yield { type: "done", toolCallCount: 0 };
  }),
}));

// Stub the provider step modules so importing the route doesn't require API keys.
vi.mock("@/lib/agent/groq", () => ({ groqAgentStep: vi.fn() }));
vi.mock("@/lib/agent/ollama", () => ({ ollamaAgentStep: vi.fn() }));
vi.mock("@/lib/agent/nim", () => ({ nimAgentStep: vi.fn() }));
vi.mock("@/lib/agent/openrouter", () => ({ openrouterAgentStep: vi.fn() }));
vi.mock("@/lib/agent/openai", () => ({ openaiAgentStep: vi.fn() }));
vi.mock("@/lib/agent/anthropic", () => ({ anthropicAgentStep: vi.fn() }));

import { POST } from "./route";
import { setActiveWorkspaceRoot } from "@/lib/workspaceState";

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "stream-route-"));
  captured.opts = null;
  // The route only honors registered workspace roots.
  setActiveWorkspaceRoot(tmpRoot);
});

afterEach(async () => {
  setActiveWorkspaceRoot(null);
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

function makeReq(body: unknown): NextRequest {
  return {
    json: async () => body,
    signal: new AbortController().signal,
  } as unknown as NextRequest;
}

async function drain(stream: ReadableStream): Promise<void> {
  const reader = stream.getReader();
  while (true) {
    const { done } = await reader.read();
    if (done) break;
  }
}

describe("POST /api/agent/stream — mention expansion", () => {
  it("prepends a <context> block containing the @file body to the user prompt", async () => {
    await fs.writeFile(path.join(tmpRoot, "snippet.ts"), "export const greet = 'hi';\n");
    const res = await POST(
      makeReq({
        prompt: "Explain greet",
        history: [],
        provider: "groq",
        model: "test-model",
        workspaceRoot: tmpRoot,
        mentions: [{ kind: "file", path: "snippet.ts" }],
      }),
    );
    expect(res.status).toBe(200);
    await drain(res.body!);

    const lastUserMsg = captured.opts!.messages.find(
      (m: unknown): m is { role: string; content: string } =>
        typeof m === "object" && m !== null && (m as { role?: string }).role === "user",
    )!;
    expect(lastUserMsg.content).toContain("<context>");
    expect(lastUserMsg.content).toContain("### File: snippet.ts");
    expect(lastUserMsg.content).toContain("export const greet");
    expect(lastUserMsg.content).toContain("</context>");
    // Original prompt still present after the context block.
    expect(lastUserMsg.content).toContain("Explain greet");
  });

  it("leaves the prompt untouched when no mentions are present", async () => {
    const res = await POST(
      makeReq({
        prompt: "Hello there",
        history: [],
        provider: "groq",
        model: "test-model",
        workspaceRoot: tmpRoot,
      }),
    );
    expect(res.status).toBe(200);
    await drain(res.body!);

    const lastUserMsg = captured.opts!.messages.find(
      (m: unknown): m is { role: string; content: string } =>
        typeof m === "object" && m !== null && (m as { role?: string }).role === "user",
    )!;
    expect(lastUserMsg.content).toBe("Hello there");
    expect(lastUserMsg.content).not.toContain("<context>");
  });
});

describe("POST /api/agent/stream — vision + lite mode", () => {
  const IMG = {
    base64: "data:image/png;base64,abc",
    mimeType: "image/png" as const,
    name: "m.png",
  };

  it("forces standard tier and full system prompt when Groq vision model has attachments (even if lite is on)", async () => {
    const res = await POST(
      makeReq({
        prompt: "Describe the menu",
        history: [],
        provider: "groq",
        model: "meta-llama/llama-4-scout-17b-16e-instruct",
        workspaceRoot: tmpRoot,
        liteAgentMode: true,
        attachments: [IMG],
      }),
    );
    expect(res.status).toBe(200);
    await drain(res.body!);

    const sys = captured.opts!.systemPrompt ?? "";
    expect(sys).toContain("expert software engineer");
    expect(sys).toContain("IMAGE INPUT");
    expect(sys).not.toContain("Your job: make exactly the change");
  });

  it("preserves image attachments on prior user turns in internal history", async () => {
    const res = await POST(
      makeReq({
        prompt: "Now use that style",
        history: [
          { role: "user", content: "see ref", attachments: [IMG] },
          { role: "assistant", content: "OK." },
        ],
        provider: "groq",
        model: "meta-llama/llama-4-scout-17b-16e-instruct",
        workspaceRoot: tmpRoot,
      }),
    );
    expect(res.status).toBe(200);
    await drain(res.body!);

    const users = captured.opts!.messages.filter(
      (m: unknown): m is { role: string; attachments?: unknown[] } =>
        typeof m === "object" && m !== null && (m as { role?: string }).role === "user",
    );
    expect(users.some((u) => u.attachments?.length)).toBe(true);
  });
});

describe("POST /api/agent/stream — MCP tools and secrets", () => {
  afterEach(() => vi.restoreAllMocks());

  it("tells the loop which tools are MCP tools (so it can ask before each call) and which secrets to guard", async () => {
    const { mcpClient } = await import("@/lib/mcpClient");
    vi.spyOn(mcpClient, "ensure").mockResolvedValue();
    vi.spyOn(mcpClient, "listTools").mockResolvedValue([
      { name: "write_file", description: "write", inputSchema: { type: "object", properties: {} } },
    ] as never);
    const res = await POST(
      makeReq({
        prompt: "Use the server",
        history: [],
        provider: "groq",
        model: "test-model",
        workspaceRoot: tmpRoot,
        safetyProfile: "ask-before-write",
        mcpServers: [{ id: "srv1", name: "files", command: "x", enabled: true, trusted: true }],
      }),
    );
    await drain(res.body!);
    const opts = captured.opts as unknown as { mcpTools?: Map<string, unknown>; secrets?: unknown };
    expect(opts.mcpTools?.get("files__write_file")).toEqual({ server: "files", tool: "write_file" });
    expect(Array.isArray(opts.secrets)).toBe(true);
  });
});

describe("POST /api/agent/stream — connectors that can't be reached", () => {
  afterEach(() => vi.restoreAllMocks());

  it("tells the user and the model, and never starts one the user hasn't trusted", async () => {
    const { mcpClient } = await import("@/lib/mcpClient");
    const ensure = vi.spyOn(mcpClient, "ensure").mockRejectedValue(new Error("no such file"));
    const res = await POST(makeReq({
      prompt: "go", history: [], provider: "groq", model: "m", workspaceRoot: tmpRoot, safetyProfile: "ask-before-write",
      mcpServers: [
        { id: "a", name: "files", command: "x", enabled: true, trusted: true },
        { id: "b", name: "restored", command: "y", enabled: true, trusted: false },
      ],
    }));
    const events = await new Response(res.body).text();
    expect(events).toMatch(/event: notice\ndata: .*files \(no such file\).*restored/);
    expect(captured.opts!.systemPrompt).toMatch(/not available in this run.*files/);
    expect(ensure).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/agent/stream — lite tools", () => {
  it("gives the lite tier apply_patch, so big files can still be edited", async () => {
    const res = await POST(
      makeReq({ prompt: "fix it", history: [], provider: "ollama", model: "m", workspaceRoot: tmpRoot, liteAgentMode: true }),
    );
    await drain(res.body!);
    const names = (captured.opts as unknown as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["read_file", "write_file", "apply_patch"]));
  });
});
