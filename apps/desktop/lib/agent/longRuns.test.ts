import { describe, expect, it, vi } from "vitest";
import type { AgentEvent, AgentMessage, InternalMessage, ToolCallState, ToolDefinition } from "@/types";
import { PAUSE_AFTER_STEPS } from "./limits";
import { runAgentLoop } from "./loop";
import { parseTaskList, taskListResult, visibleTaskList } from "./taskList";
import { turnRecord } from "./thread";

const tool = (name: string): ToolDefinition => ({
  name, description: name, parameters: { type: "object", properties: {}, required: [] },
});
const tools = ["echo", "read_file", "write_file", "update_tasks"].map(tool);

type Step = Record<string, unknown>;
const call = (n: number, name = "echo", args: Record<string, unknown> = { n }): Step => ({ type: "tool_call", callId: `c${n}`, tool: name, args });

/** Runs `steps`, then a text reply; also returns what the model was sent each time (the loop reuses its array). */
async function run(steps: Step[], options: Partial<Parameters<typeof runAgentLoop>[0]> = {}) {
  const sent: InternalMessage[][] = [];
  let i = 0;
  const events: AgentEvent[] = [];
  for await (const e of runAgentLoop({
    messages: [{ role: "user", content: "the job" }], tools, workspaceRoot: "/tmp", safetyProfile: "trusted",
    executeToolFn: async (name, args) => (name === "update_tasks" ? taskListResult(args) : `ok ${JSON.stringify(args)}`),
    ...options,
    providerStep: (async (messages: InternalMessage[]) => {
      sent.push(structuredClone(messages));
      return steps[i++] ?? { type: "text", content: "All finished." };
    }) as never,
  })) events.push(e);
  return { events, sent };
}
const errors = (events: AgentEvent[]) => events.flatMap((e) => (e.type === "error" ? [e.code] : []));
const size = (messages: InternalMessage[]) => JSON.stringify(messages.filter((m) => m.role !== "system")).length;

describe("long runs", () => {
  it("goes well past 20 steps", async () => {
    const { events, sent } = await run(Array.from({ length: 60 }, (_, n) => call(n)));
    expect(sent).toHaveLength(61);
    expect(errors(events)).toEqual([]);
  });

  it("pauses at the backstop", async () => {
    const { events, sent } = await run(Array.from({ length: PAUSE_AFTER_STEPS + 5 }, (_, n) => call(n)));
    expect(sent).toHaveLength(PAUSE_AFTER_STEPS);
    expect(errors(events)).toEqual(["max_iterations"]);
  });

  it("doesn't take reading many files a second time, or repeats between new steps, for going in circles", async () => {
    const files = Array.from({ length: 12 }, (_, n) => n);
    const again = [...files, ...files].map((n) => call(n));
    const mixed = Array.from({ length: 30 }, (_, n) => (n % 2 ? call(1000 + n) : call(500, "echo", { same: true })));
    expect(errors((await run([...again, ...mixed])).events)).toEqual([]);
  });

  it("notices a loop of several steps", async () => {
    const { events } = await run(Array.from({ length: 60 }, (_, n) => call(n % 3)));
    expect(errors(events)).toEqual(["going_in_circles"]);
  });

  it("keeps what it sends within bounds, and still says what was done", async () => {
    const steps = Array.from({ length: 80 }, (_, n) => call(n, "echo", { path: `f${n}.ts`, content: "x".repeat(2_000) }));
    const { events, sent } = await run(steps, { contextBudgetTokens: 6_000 });
    expect(errors(events)).toEqual([]);
    expect(Math.max(...sent.slice(21).map(size))).toBeLessThan(6_000 * 4 * 1.3);
    const last = sent.at(-1)!;
    expect(last.find((m) => m.role === "user")).toMatchObject({ content: "the job" });
    expect(last.some((m) => m.role === "user" && m.content.includes("already done: carry on"))).toBe(true);
    // Every result still has its call.
    const calls = new Set(last.flatMap((m) => (m.role === "assistant_tool_call" ? [m.callId] : [])));
    for (const m of last) if (m.role === "tool_result") expect(calls.has(m.callId)).toBe(true);
  });

  it("repeats the task list to the model once its own call is folded away", async () => {
    const tasks = [{ title: "Rename the parser", status: "done" }, { title: "Write the docs", status: "in_progress" }];
    const steps = [call(0, "update_tasks", { tasks }), ...Array.from({ length: 40 }, (_, n) => call(n + 1, "echo", { n, content: "x".repeat(2_000) }))];
    const { sent } = await run(steps, { contextBudgetTokens: 5_000 });
    const last = sent.at(-1)!;
    expect(last.some((m) => m.role === "assistant_tool_call" && m.tool === "update_tasks")).toBe(false);
    expect(JSON.stringify(last)).toContain("[in_progress] Write the docs");
  });

  it("folds older steps when the model says a request is still too long", async () => {
    let calls = 0;
    const lengths: number[] = [];
    const step = vi.fn(async (messages: InternalMessage[]) => {
      calls++;
      if (calls <= 6) return call(calls, "echo", { n: calls, content: "x".repeat(4_000) });
      lengths.push(size(messages));
      if (calls <= 8) throw new Error("maximum context length is 8192 tokens");
      return { type: "text", content: "Done." };
    });
    const events: AgentEvent[] = [];
    for await (const e of runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools, workspaceRoot: "/tmp", safetyProfile: "trusted",
      executeToolFn: async () => "ok", providerStep: step as never, contextBudgetTokens: 1_000_000,
    })) events.push(e);
    expect(errors(events)).toEqual([]);
    expect(lengths[2]).toBeLessThan(lengths[0] / 2);
  });
});

describe("the task list", () => {
  it("runs in a read-only folder and in plan mode, without asking", async () => {
    const steps = [call(0, "update_tasks", { tasks: [{ title: "Look", status: "in_progress" }] })];
    for (const options of [{ safetyProfile: "read-only" as const }, { planMode: true }]) {
      const { events } = await run(steps, options);
      expect(events.find((e) => e.type === "tool_result")).toMatchObject({ output: "Task list updated: 0 of 1 done. Next: Look" });
    }
  });

  it("reads what models really send, and says so when it can't", () => {
    expect(parseTaskList({ tasks: '[{"title":" A  b ","status":"Completed"},"C",{"title":"D","status":"in progress"},{"status":"done"}]' }))
      .toEqual([{ title: "A b", status: "done" }, { title: "C", status: "pending" }, { title: "D", status: "in_progress" }]);
    for (const args of [null, {}, { tasks: "nope" }, { tasks: [{}] }]) expect(parseTaskList(args)).toBeNull();
    expect(taskListResult({ tasks: 3 })).toMatch(/not changed/);
    expect(parseTaskList({ tasks: Array.from({ length: 90 }, () => "t") })).toHaveLength(40);
  });

  const sentList = (id: string, status: string): AgentMessage => ({
    id, role: "assistant", content: "", toolCalls: [{ callId: id, tool: "update_tasks", args: { tasks: [{ title: "A", status }] }, status: "done" } as ToolCallState],
  });
  const user = (id: string): AgentMessage => ({ id, role: "user", content: "hi" });
  const reply = (id: string): AgentMessage => ({ id, role: "assistant", content: "ok" });

  it("shows the current turn's list, and an unfinished one only while the next turn runs", () => {
    expect(visibleTaskList([user("1"), sentList("2", "pending"), sentList("3", "done")], false)).toEqual([{ title: "A", status: "done" }]);
    const next = [user("1"), sentList("2", "pending"), user("3")];
    expect(visibleTaskList(next, true)).toEqual([{ title: "A", status: "pending" }]);
    expect(visibleTaskList([...next, reply("4")], false)).toBeNull();
    expect(visibleTaskList([user("1"), sentList("2", "done"), user("3")], true)).toBeNull();
    expect(visibleTaskList([], false)).toBeNull();
  });

  it("carries only the last list into the next turn's record", () => {
    const calls = [...sentList("1", "pending").toolCalls!, ...sentList("2", "in_progress").toolCalls!];
    expect(turnRecord(calls)).toBe("[Your task list at the end of that turn:\n- [in_progress] A]");
  });
});
