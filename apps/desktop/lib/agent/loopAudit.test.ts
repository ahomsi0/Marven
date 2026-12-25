import { describe, it, expect, vi } from "vitest";
import { runAgentLoop } from "./loop";
import { getCheckpoint, recordCheckpoint, beginCheckpointRun } from "./checkpointStore";
import type { AgentEvent, ToolDefinition } from "@/types";

const tool = (name: string): ToolDefinition => ({
  name,
  description: name,
  parameters: { type: "object", properties: {}, required: [] },
});

async function collect(gen: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

const results = (events: AgentEvent[]) =>
  events.filter((e): e is Extract<AgentEvent, { type: "tool_result" }> => e.type === "tool_result").map((e) => e.output);

describe("agent loop: audit fixes", () => {
  it("reports malformed arguments on a single call instead of running the tool with {}", async () => {
    const exec = vi.fn().mockResolvedValue("ran");
    const step = vi.fn()
      .mockResolvedValueOnce({ type: "tool_call", callId: "c1", tool: "echo", args: {}, malformedError: "Unexpected token" })
      .mockResolvedValueOnce({ type: "text", content: "Done." });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [tool("echo")], workspaceRoot: "/tmp",
      providerStep: step, executeToolFn: exec,
    }));
    expect(exec).not.toHaveBeenCalled();
    expect(results(events)[0]).toMatch(/invalid JSON arguments \(Unexpected token\)/);
  });

  it("plan mode refuses changes before the plan is approved, but allows reading", async () => {
    const exec = vi.fn().mockResolvedValue("contents");
    const step = vi.fn()
      .mockResolvedValueOnce({ type: "tool_call", callId: "w", tool: "write_file", args: { path: "a.ts", content: "x" } })
      .mockResolvedValueOnce({ type: "tool_call", callId: "r", tool: "read_file", args: { path: "a.ts" } })
      .mockResolvedValueOnce({ type: "text", content: "PLAN:\n1. Edit a.ts" });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [tool("write_file"), tool("read_file")], workspaceRoot: "/tmp",
      providerStep: step, executeToolFn: exec, planMode: true, safetyProfile: "trusted",
    }));
    expect(results(events)[0]).toMatch(/Plan mode: nothing can be changed/);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][0]).toBe("read_file");
    expect(events.some((e) => e.type === "pending_approval" && e.tool === "__plan__")).toBe(true);
  });

  it("stays on the fallback model after a failover instead of retrying the rate-limited one", async () => {
    const primary = vi.fn().mockRejectedValue(new Error("429 rate limit"));
    const fallback = vi.fn()
      .mockResolvedValueOnce({ type: "tool_call", callId: "c1", tool: "echo", args: {} })
      .mockResolvedValueOnce({ type: "text", content: "Done." });
    await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [tool("echo")], workspaceRoot: "/tmp",
      providerStep: primary, executeToolFn: vi.fn().mockResolvedValue("ok"),
      failoverPlan: [{ label: "backup", providerStep: fallback }],
    }));
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(2);
  });

  it("cuts old tool results and retries once when the request is too long for the model", async () => {
    const big = "z".repeat(2_000);
    const step = vi.fn()
      .mockResolvedValueOnce({ type: "tool_calls", calls: ["a", "b", "c"].map((id) => ({ callId: id, tool: "echo", args: {} })) })
      .mockRejectedValueOnce(new Error("This model's maximum context length is 8192 tokens"))
      .mockResolvedValueOnce({ type: "text", content: "Done." });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [tool("echo")], workspaceRoot: "/tmp",
      providerStep: step, executeToolFn: vi.fn().mockResolvedValue(big), contextBudgetTokens: 1_000_000,
    }));
    expect(step).toHaveBeenCalledTimes(3);
    const retried = step.mock.calls[2][0].filter((m: { role: string }) => m.role === "tool_result");
    expect(retried.map((m: { content: string }) => m.content.length < big.length)).toEqual([true, true, false]);
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("a run doesn't erase undo baselines another run in the same folder still needs", async () => {
    const root = "/tmp/marven-ckpt-test";
    const endFirst = beginCheckpointRun(root);
    recordCheckpoint(`${root}/a.ts`, "before", root);
    const endSecond = beginCheckpointRun(root); // concurrent run starts
    expect(getCheckpoint(`${root}/a.ts`)).toBe("before");
    endSecond();
    endFirst();
    beginCheckpointRun(root)(); // next run once both finished resets
    expect(getCheckpoint(`${root}/a.ts`)).toBeUndefined();
  });

  it("obeys a stricter level chosen while the run is going, and marks what read-only refused", async () => {
    let level: "trusted" | "read-only" = "trusted";
    const commit = (callId: string) => ({ type: "tool_call", callId, tool: "git_commit", args: { message: "m" } });
    const step = vi.fn()
      .mockResolvedValueOnce(commit("one"))
      .mockResolvedValueOnce(commit("two"))
      .mockResolvedValueOnce({ type: "text", content: "Done." });
    const exec = vi.fn(async () => { level = "read-only"; return "ok"; });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [tool("git_commit")], workspaceRoot: "/tmp",
      providerStep: step, executeToolFn: exec, safetyProfile: "trusted", currentSafetyProfile: () => level,
    }));
    expect(exec).toHaveBeenCalledTimes(1);
    const [first, second] = events.filter((e) => e.type === "tool_result");
    expect(first).not.toHaveProperty("blocked");
    expect(second).toMatchObject({ callId: "two", blocked: "read-only", output: expect.stringMatching(/read-only/) });
  });
});
