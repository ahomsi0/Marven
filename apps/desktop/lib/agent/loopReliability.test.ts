import { describe, it, expect, vi } from "vitest";
import { announcesNextStep, runAgentLoop } from "./loop";
import { registerApproval } from "./approvals";
import { streamShellCommand } from "./tools";
import type { AgentEvent, InternalMessage, ToolDefinition } from "@/types";

const echoTool: ToolDefinition = {
  name: "echo",
  description: "Echo",
  parameters: { type: "object", properties: { text: { type: "string", description: "t" } }, required: ["text"] },
};

async function collect(gen: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe("announcesNextStep", () => {
  it.each([
    "Let me read the config next.",
    "Not finished: next I'll update the tests.",
    "The file exists. I\u2019m going to edit it now.",
    "Now I'll add the route:",
  ])("%s", (text) => expect(announcesNextStep(text)).toBe(true));

  it.each([
    "The port is set in config.ts, line 12.",
    "It uses SQLite. Tests run with Vitest.",
    "Let me explain: the cache is keyed by path.\n\nThat is why it was stale.",
    "The build still fails because the key is missing.",
    "I updated both files. Let me know if you want more.",
    "Should I also change the tests?",
    "If you agree, I'll rename it.",
    "تم تحديث الملف.",
  ])("not: %s", (text) => expect(announcesNextStep(text)).toBe(false));

  it("ends the run with a plain answer after a tool, and asks once for an announced step", async () => {
    const call = { type: "tool_call", callId: "c", tool: "echo", args: { text: "x" } };
    const run = async (...texts: string[]) => {
      const step = vi.fn().mockResolvedValueOnce(call);
      for (const content of texts) step.mockResolvedValueOnce({ type: "text", content });
      const events = await collect(runAgentLoop({
        messages: [{ role: "user", content: "which port?" }], tools: [echoTool], workspaceRoot: "/tmp",
        providerStep: step, executeToolFn: async () => "ok",
      }));
      return { calls: step.mock.calls.length, text: events.flatMap((e) => (e.type === "text_delta" ? [e.delta] : [])).join("") };
    };
    expect(await run("The port is 3000.")).toEqual({ calls: 2, text: "The port is 3000." });
    expect(await run("Let me check the port.", "It is 3000.")).toEqual({ calls: 3, text: "It is 3000." });
  });
});

describe("long command output", () => {
  it("keeps the start, the error at the end and the exit code", async () => {
    const script = "echo START; i=0; while [ $i -lt 3000 ]; do echo filler-line-$i; i=$((i+1)); done; echo 'Error: missing key'; exit 3";
    const raw = process.platform === "win32" ? null : await streamShellCommand(script, process.cwd(), () => {});
    if (raw === null) return;
    expect(raw.length).toBeLessThan(8_200);
    const step = vi.fn()
      .mockResolvedValueOnce({ type: "tool_call", callId: "c", tool: "run_command", args: { command: script } })
      .mockResolvedValueOnce({ type: "text", content: "It failed." });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "go" }], tools: [echoTool], workspaceRoot: "/tmp",
      providerStep: step, executeToolFn: async () => raw, safetyProfile: "trusted",
    }));
    const result = events.find((e) => e.type === "tool_result") as { output: string };
    expect(result.output).toMatch(/^START/);
    expect(result.output).toMatch(/characters left out/);
    expect(result.output).toMatch(/Error: missing key\s+\[exit code: 3\]$/);
    expect(result.output.length).toBeLessThan(4_100);
  });
});

describe("history pruning", () => {
  it("never cuts a result the model hasn't seen: a parallel batch arrives whole", async () => {
    const big = "y".repeat(4_000); // ~1,000 tokens each, 5 of them > 3,000 budget
    const calls = ["p1", "p2", "p3", "p4", "p5"].map((callId) => ({ callId, tool: "echo", args: { text: callId } }));
    const step = vi.fn()
      .mockResolvedValueOnce({ type: "tool_calls", calls })
      .mockResolvedValueOnce({ type: "text", content: "done" });
    await collect(runAgentLoop({
      messages: [{ role: "user", content: "read everything" }],
      tools: [echoTool],
      workspaceRoot: "/tmp",
      providerStep: step,
      executeToolFn: vi.fn().mockResolvedValue(big),
    }));
    const seen = (step.mock.calls[1][0] as InternalMessage[]).filter((m) => m.role === "tool_result");
    expect(seen).toHaveLength(5);
    for (const m of seen) expect(m.content).toBe(big);
  });

  it("prunes only as much as needed, oldest first", async () => {
    const big = "z".repeat(4_000);
    const step = vi.fn();
    for (let i = 1; i <= 6; i++) step.mockResolvedValueOnce({ type: "tool_call", callId: `c${i}`, tool: "echo", args: { text: "x" } });
    step.mockResolvedValueOnce({ type: "text", content: "done" });
    await collect(runAgentLoop({
      messages: [{ role: "user", content: "go" }],
      tools: [echoTool],
      workspaceRoot: "/tmp",
      providerStep: step,
      executeToolFn: vi.fn().mockResolvedValue(big),
      contextBudgetTokens: 4_500,
    }));
    const results = (step.mock.calls[6][0] as InternalMessage[])
      .filter((m): m is Extract<InternalMessage, { role: "tool_result" }> => m.role === "tool_result");
    const pruned = results.map((m) => m.content.endsWith("[…truncated]"));
    // ~6,000 tokens of results against 4,500: the oldest two go, the rest stay.
    expect(pruned).toEqual([true, true, false, false, false, false]);
  });

  it("doesn't prune at all when the model's budget is large", async () => {
    const big = "w".repeat(4_000);
    const step = vi.fn();
    for (let i = 1; i <= 5; i++) step.mockResolvedValueOnce({ type: "tool_call", callId: `c${i}`, tool: "echo", args: { text: "x" } });
    step.mockResolvedValueOnce({ type: "text", content: "done" });
    await collect(runAgentLoop({
      messages: [{ role: "user", content: "go" }],
      tools: [echoTool],
      workspaceRoot: "/tmp",
      providerStep: step,
      executeToolFn: vi.fn().mockResolvedValue(big),
      contextBudgetTokens: 48_000,
    }));
    const results = (step.mock.calls[5][0] as InternalMessage[]).filter((m) => m.role === "tool_result");
    expect(results.every((m) => (m as { content: string }).content === big)).toBe(true);
  });
});

describe("Stop", () => {
  it("cancels the provider request in flight and doesn't fail over", async () => {
    const stop = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const primary = vi.fn((_m: InternalMessage[], _t: ToolDefinition[], signal?: AbortSignal) => {
      seenSignal = signal;
      return new Promise<never>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    });
    const fallback = vi.fn();
    const run = collect(runAgentLoop({
      messages: [{ role: "user", content: "go" }],
      tools: [echoTool],
      workspaceRoot: "/tmp",
      providerStep: primary,
      failoverPlan: [{ label: "other", providerStep: fallback }],
      signal: stop.signal,
    }));
    await vi.waitFor(() => expect(primary).toHaveBeenCalled());
    stop.abort();
    const events = await run;
    expect(seenSignal).toBe(stop.signal);
    expect(fallback).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === "model_fallback" || e.type === "error")).toBe(false);
  });

  it("runs no more calls of a batch once stopped", async () => {
    const stop = new AbortController();
    const exec = vi.fn(async (_n: string, args: Record<string, unknown>) => {
      if (args.text === "a") stop.abort();
      return "ok";
    });
    const step = vi.fn().mockResolvedValueOnce({
      type: "tool_calls",
      calls: [
        { callId: "a", tool: "echo", args: { text: "a" } },
        { callId: "b", tool: "echo", args: { text: "b" } },
      ],
    });
    await collect(runAgentLoop({
      messages: [{ role: "user", content: "go" }],
      tools: [echoTool],
      workspaceRoot: "/tmp",
      providerStep: step,
      executeToolFn: exec,
      signal: stop.signal,
    }));
    expect(exec).toHaveBeenCalledTimes(1);
    expect(step).toHaveBeenCalledTimes(1);
  });

  it("passes the signal to tools", async () => {
    const stop = new AbortController();
    const exec = vi.fn().mockResolvedValue("ok");
    const step = vi.fn()
      .mockResolvedValueOnce({ type: "tool_call", callId: "c1", tool: "echo", args: { text: "a" } })
      .mockResolvedValueOnce({ type: "text", content: "done" });
    await collect(runAgentLoop({
      messages: [{ role: "user", content: "go" }],
      tools: [echoTool],
      workspaceRoot: "/tmp",
      providerStep: step,
      executeToolFn: exec,
      signal: stop.signal,
    }));
    expect(exec.mock.calls[0][6]).toMatchObject({ signal: stop.signal });
  });

  it("turns down a pending approval at once", async () => {
    const stop = new AbortController();
    const started = Date.now();
    const answer = registerApproval("stop-test-approval", 60_000, stop.signal);
    stop.abort();
    expect(await answer).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it.skipIf(process.platform === "win32")("kills a running command", async () => {
    const stop = new AbortController();
    const started = Date.now();
    const out = streamShellCommand("sleep 20", process.cwd(), () => {}, 30_000, stop.signal);
    setTimeout(() => stop.abort(), 200);
    expect(await out).toContain("[killed: stopped by the user]");
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
