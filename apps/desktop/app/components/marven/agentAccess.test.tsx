// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useApprovalNotification } from "@/app/page/useApprovalNotification";
import { useAgentStream } from "@/hooks/useAgentStream";
import type { AgentEvent, AgentMessage, AgentSafetyProfile, ToolCallState } from "@/types";
import { AgentPanel } from "./AgentPanel";
import { ToolCallCard } from "./ToolCallCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text)!;

function panel(access: AgentSafetyProfile, messages: AgentMessage[], handlers: Record<string, unknown> = {}) {
  const noop = () => {};
  act(() => root.render(createElement(AgentPanel, {
    messages, input: "", isRunning: false, error: null, provider: "groq", selectedModel: "m", tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, onModelSelect: noop,
    onInputChange: noop, onSend: noop, onStop: noop, onSlashCommand: noop, onApproveToolCall: noop, attachments: [], onAttachmentsChange: noop,
    isVoiceSupported: false, voiceState: "idle", onVoiceClick: noop, access, folderName: "shop", onAccessChange: noop, onAllowEdits: noop, ...handlers,
  } as never)));
}

it("chooses the folder's permission beside the message box, with the keyboard too", () => {
  const onAccessChange = vi.fn();
  panel("ask-before-write", [], { onAccessChange });
  const control = box.querySelector<HTMLButtonElement>('[aria-label="Agent permission: Ask before changes"]')!;
  control.focus();
  act(() => control.click());
  expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement?.textContent).toContain("Ask before changes");
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  expect(document.activeElement?.textContent).toContain("Full access");
  act(() => (document.activeElement as HTMLButtonElement).click());
  expect(onAccessChange).toHaveBeenCalledWith("trusted");
  expect(box.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(control);
});

it("explains a read-only folder before and after a request, and offers to allow edits", () => {
  const onAccessChange = vi.fn();
  const onAllowEdits = vi.fn();
  panel("read-only", [], { onAccessChange });
  expect(box.textContent).toContain("shop is read-only for now");
  act(() => button("Allow edits").click());
  expect(onAccessChange).toHaveBeenCalledWith("ask-before-write");

  const call = { callId: "c", tool: "write_file", args: { path: "a.ts" }, status: "rejected", output: "Blocked", blocked: "read-only" } as ToolCallState;
  const thread: AgentMessage[] = [{ id: "u", role: "user", content: "add a page" }, { id: "a", role: "assistant", content: "I would add a page.", toolCalls: [call] }];
  panel("read-only", thread, { onAllowEdits });
  expect(box.textContent).toContain("shop is read-only, so Marven couldn't finish this");
  act(() => button("Allow edits and continue").click());
  expect(onAllowEdits).toHaveBeenCalledTimes(1);
  // Allowed from the menu instead: the request can still be picked up.
  panel("ask-before-write", thread, { onAllowEdits });
  expect(button("Continue")).toBeTruthy();
  panel("ask-before-write", [...thread, { id: "u2", role: "user", content: "never mind" }], { onAllowEdits });
  expect(button("Continue")).toBeUndefined();
});

it("shows no countdown on an approval", () => {
  vi.useFakeTimers();
  const toolCall = { callId: "c", tool: "git_commit", args: { message: "m" }, status: "awaiting_approval" } as ToolCallState;
  act(() => root.render(createElement(ToolCallCard, { toolCall })));
  act(() => void vi.advanceTimersByTime(10 * 60_000));
  expect(box.textContent).toContain("Waiting for your approval");
  expect(box.textContent).not.toMatch(/\ds left|Timed out/);
  expect(button("Approve")).toBeTruthy();
});

it("carries on with the level just chosen, before it has rendered", async () => {
  const sent: { safetyProfile: string; prompt: string }[] = [];
  const refused: AgentEvent[] = [
    { type: "tool_call", callId: "w", tool: "write_file", args: { path: "a.ts" } },
    { type: "tool_result", callId: "w", output: "Blocked", truncated: false, blocked: "read-only" },
    { type: "done", toolCallCount: 1 },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "/api/agent/stream") return new Response("{}");
    sent.push(JSON.parse(init!.body as string));
    return new Response(refused.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
  }));
  let api!: ReturnType<typeof useAgentStream>;
  function Harness() {
    api = useAgentStream({ provider: "groq", model: "m", workspaceRoot: "/w", conversationId: "c", safetyProfile: "read-only" });
    return null;
  }
  await act(async () => root.render(createElement(Harness)));
  await act(async () => { await api.send("add a page"); });
  expect(api.messages.at(-1)?.toolCalls?.[0]).toMatchObject({ status: "rejected", blocked: "read-only" });
  await act(async () => { await api.resumeBlocked("carry on", "ask-before-write"); });
  expect(sent.map((s) => s.safetyProfile)).toEqual(["read-only", "ask-before-write"]);
});

it("notifies once per approval, only when Marven isn't in front, without showing the command", async () => {
  const shown: string[] = [];
  vi.stubGlobal("Notification", class { static permission = "granted"; constructor(title: string, o: { body: string }) { shown.push(`${title}: ${o.body}`); } });
  let front = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => front);
  const wait = (id?: string) => {
    const call = id ? ({ callId: id, tool: "run_command", args: { command: "secret --token x" }, status: "awaiting_approval" } as ToolCallState) : undefined;
    function Harness() { useApprovalNotification(call, "shop"); return null; }
    return act(async () => root.render(createElement(Harness)));
  };
  await wait("one");
  expect(shown).toEqual([]);
  const leave = () => act(async () => { front = false; window.dispatchEvent(new Event("blur")); await new Promise((r) => setTimeout(r, 5)); });
  await leave();
  await leave();
  expect(shown).toEqual(["Marven needs your approval: The agent wants to run a command in shop. It waits until you answer."]);
  await wait();
  await wait("two");
  expect(shown).toHaveLength(2);
});

it("queues a message while the agent works, but not a command", () => {
  const onSend = vi.fn();
  const onEditQueued = vi.fn();
  const sendNext = () => box.querySelector<HTMLButtonElement>('[aria-label="Send when the agent finishes"]');
  const enter = () => act(() => void box.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  panel("trusted", [], { isRunning: true, onSend });
  expect(sendNext()).toBeNull();
  panel("trusted", [], { isRunning: true, onSend, input: "/clear" });
  enter();
  expect(sendNext()).toBeNull();
  expect(onSend).not.toHaveBeenCalled();
  panel("trusted", [], { isRunning: true, onSend, input: "then add tests", queued: [{ id: "q", text: "fix the README" }], onEditQueued });
  enter();
  act(() => sendNext()!.click());
  expect(onSend).toHaveBeenCalledTimes(2);
  expect(box.querySelector('[title="Stop agent"]')).not.toBeNull();
  act(() => box.querySelector<HTMLButtonElement>('[aria-label="Put back in the box: fix the README"]')!.click());
  expect(onEditQueued).toHaveBeenCalledWith("q");
});
