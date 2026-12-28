// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent } from "@/types";
import { useAgentStream } from "./useAgentStream";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sse = (events: AgentEvent[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200 });
const done: AgentEvent[] = [{ type: "text_delta", delta: "Done." }, { type: "done", toolCallCount: 0 }];
const wrote: AgentEvent[] = [
  { type: "tool_call", callId: "w", tool: "write_file", args: { path: "a.ts" } },
  { type: "tool_result", callId: "w", output: "ok", truncated: false },
];
const check = (code: number) => sse([
  { type: "tool_call", callId: "v", tool: "run_command", args: { command: "npm test" } },
  { type: "tool_result", callId: "v", output: `x\n[exit code: ${code}]`, truncated: false },
  { type: "done", toolCallCount: 1 },
]);

let root: Root;
let api: ReturnType<typeof useAgentStream>;
let runs: AgentEvent[][];
let checks: number[];
let sent: { prompt: string; model: string; conversationId: string }[];
let hang: boolean;
const onRunEnd = vi.fn();

function Harness({ conv, model }: { conv: string; model: string }) {
  api = useAgentStream({ provider: "groq", model, workspaceRoot: "/w", conversationId: conv, autoVerifyEnabled: true, onRunEnd });
  return null;
}
const show = (conv: string, model = "m") => act(async () => root.render(createElement(Harness, { conv, model })));
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const ends = () => onRunEnd.mock.calls.map(([id, ok]) => [id, ok]);

beforeEach(async () => {
  runs = []; checks = []; sent = []; hang = false;
  onRunEnd.mockReset();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url === "/api/agent/verify") return Promise.resolve(check(checks.shift() ?? 0));
    sent.push(JSON.parse(init!.body as string));
    if (hang) return new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError"))));
    return Promise.resolve(sse(runs.shift() ?? done));
  }));
  root = createRoot(document.createElement("div"));
  await show("a");
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

it("says a run went well once it's over", async () => {
  await act(async () => { await api.send("go"); });
  await settle();
  expect(ends()).toEqual([["a", true]]);
});

it("says it didn't after an error, a plan or a read-only folder", async () => {
  runs = [
    [{ type: "error", code: "provider_error", message: "limit" }],
    [{ type: "pending_approval", callId: "p", tool: "__plan__", args: { plan: "1." } }, ...done],
    [{ type: "tool_call", callId: "w", tool: "write_file", args: {} }, { type: "tool_result", callId: "w", output: "no", truncated: false, blocked: "read-only" }, ...done],
  ];
  for (const prompt of ["1", "2", "3"]) {
    await act(async () => { await api.send(prompt); });
    await settle();
  }
  expect(ends()).toEqual([["a", false], ["a", false], ["a", false]]);
});

it("says it didn't after Stop, and after another agent was opened", async () => {
  hang = true;
  await act(async () => { void api.send("go"); });
  await act(async () => api.stop());
  await settle();
  await act(async () => { void api.send("go"); });
  await show("b");
  await act(async () => { api.loadMessages([]); });
  await settle();
  expect(ends()).toEqual([["a", false], ["a", false]]);
});

it("waits for test-and-fix, and counts checks that still fail", async () => {
  runs = [[...wrote, ...done], [...wrote, ...done]];
  checks = [1, 0];
  await act(async () => { await api.send("go"); });
  await settle();
  expect(sent).toHaveLength(2);
  expect(ends()).toEqual([["a", true]]);

  onRunEnd.mockReset();
  runs = Array.from({ length: 3 }, () => [...wrote, ...done]);
  checks = [1, 1, 1];
  await act(async () => { await api.send("go"); });
  await settle();
  expect(ends()).toEqual([["a", false]]);
});

it("carries on with the run's own conversation and model while a chat is shown", async () => {
  runs = [[...wrote, ...done]];
  checks = [1];
  onRunEnd.mockImplementationOnce((_id, _ok, send) => void send("next"));
  await act(async () => { void api.send("go"); root.render(createElement(Harness, { conv: "a", model: "m" })); });
  await show("chat", "other");
  await settle();
  expect(sent.map((s) => [s.conversationId, s.model])).toEqual([["a", "m"], ["a", "m"], ["a", "m"]]);
  expect(sent.at(-1)!.prompt).toBe("next");
});
