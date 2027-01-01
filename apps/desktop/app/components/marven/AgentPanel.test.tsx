// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentMessage, ToolCallState } from "@/types";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

const noop = () => {};
const show = (messages: AgentMessage[], props: Record<string, unknown> = {}) =>
  act(() => root.render(createElement(AgentPanel, {
    messages, input: "", isRunning: false, error: null, provider: "groq", selectedModel: "m", tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    onModelSelect: noop, onInputChange: noop, onSend: noop, onMentionsChange: noop, onStop: noop, onSlashCommand: noop, readingId: null, onReadAloud: noop, ...props,
  } as never)));
const buttons = (label: string) => [...box.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`)];
const press = (el: Element, key: string) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const thread: AgentMessage[] = [
  { id: "u1", role: "user", content: "add a page" },
  { id: "a1", role: "assistant", content: "Added it." },
  { id: "u2", role: "user", content: "now a test" },
  { id: "a2", role: "assistant", content: "Done." },
];
const marks = () => box.querySelectorAll("svg .marven-ring").length;
const moving = () => box.querySelectorAll(".marven-thinking").length;

it("resends an edited message, and only closes one that wasn't changed", async () => {
  // Lasts as long as the agent works, which must not keep the field open.
  const onEditUserMessage = vi.fn(() => new Promise<void>(() => {}));
  show(thread, { onEditUserMessage });
  act(() => buttons("Edit message")[0].click());
  const field = () => box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit message"]');
  await act(async () => press(field()!, "Enter"));
  expect(field()).toBeNull();
  expect(onEditUserMessage).not.toHaveBeenCalled();

  act(() => buttons("Edit message")[0].click());
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "add two pages");
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => press(field()!, "Enter"));
  expect(onEditUserMessage).toHaveBeenCalledExactlyOnceWith("u1", "add two pages");
  expect(field()).toBeNull();
});

it("reads replies aloud and shows which one is being read", () => {
  const onReadAloud = vi.fn();
  show(thread, { onReadAloud, readingId: "a2" });
  act(() => buttons("Read aloud")[0].click());
  expect(onReadAloud).toHaveBeenLastCalledWith("a1", "Added it.");
  act(() => buttons("Stop reading")[0].click());
  expect(onReadAloud).toHaveBeenLastCalledWith("a2", "Done.");
});

it("has one Marven mark: moving for the whole run, still once it's over", () => {
  show([]);
  expect([marks(), moving()]).toEqual([1, 0]);
  const call = { callId: "c", tool: "read_file", args: { path: "a.ts" }, status: "done", output: "" } as ToolCallState;
  const run = (last: Partial<AgentMessage>) => [...thread.slice(0, 3), { id: "a2", role: "assistant", content: "", ...last }] as AgentMessage[];
  for (const last of [{}, { toolCalls: [call] }, { toolCalls: [call], content: "Nearly" }]) {
    show(run(last), { isRunning: true });
    expect([marks(), moving()]).toEqual([1, 1]);
  }
  // The reply being written has no buttons yet.
  expect(buttons("Read aloud")).toHaveLength(1);
  show(thread);
  expect([marks(), moving()]).toEqual([1, 0]);
});
