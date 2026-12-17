// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@/types";
import { useAgentStream } from "./useAgentStream";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sse = (events: AgentEvent[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200 });

const agentWrites = () => sse([
  { type: "tool_call", callId: "w1", tool: "write_file", args: { path: "a.ts", content: "x" } },
  { type: "tool_result", callId: "w1", output: "ok", truncated: false },
  { type: "text_delta", delta: "Done." },
  { type: "done", toolCallCount: 1 },
]);
const verify = (passed: boolean) => sse([
  { type: "tool_call", callId: "v1", tool: "run_command", args: { command: "npm test" } },
  { type: "tool_result", callId: "v1", output: passed ? "ok\n[exit code: 0]" : "FAIL: expected 2 to be 3\n[exit code: 1]", truncated: false },
  { type: "text_delta", delta: passed ? "Auto-verify passed." : "Auto-verify found issues." },
  { type: "done", toolCallCount: 1 },
]);

describe("test-and-fix", () => {
  let root: Root;
  let prompts: string[];
  let verifyResults: boolean[];

  beforeEach(() => {
    prompts = [];
    verifyResults = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/agent/stream") {
        prompts.push(JSON.parse(init!.body as string).prompt);
        return agentWrites();
      }
      if (url === "/api/agent/verify") return verify(verifyResults.shift() ?? false);
      return new Response("{}", { status: 200 });
    }));
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  async function run(autoFixEnabled: boolean) {
    let api: ReturnType<typeof useAgentStream> | null = null;
    function Harness() {
      api = useAgentStream({ provider: "groq", model: "m", workspaceRoot: "/tmp/ws", conversationId: "c1", autoVerifyEnabled: true, autoFixEnabled });
      return null;
    }
    await act(async () => root.render(createElement(Harness)));
    await act(async () => { await api!.send("add a feature"); });
    // Let the follow-up turns (scheduled after each run) play out.
    for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    return api!;
  }

  it("sends a failing check back to the agent, and stops once it passes", async () => {
    verifyResults = [false, true];
    const api = await run(true);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/^Auto-fix \(attempt 1 of 2\):/);
    expect(prompts[1]).toContain("FAIL: expected 2 to be 3");
    expect(api.messages.some((m) => m.content.includes("Sending the failures back"))).toBe(true);
  });

  it("gives up after two attempts and says so", async () => {
    verifyResults = [false, false, false];
    const api = await run(true);
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).toMatch(/^Auto-fix \(attempt 2 of 2\):/);
    expect(api.messages.at(-1)?.content).toMatch(/tried to fix this 2 times/);
  });

  it("does nothing more when test-and-fix is off", async () => {
    verifyResults = [false];
    await run(false);
    expect(prompts).toHaveLength(1);
  });
});
