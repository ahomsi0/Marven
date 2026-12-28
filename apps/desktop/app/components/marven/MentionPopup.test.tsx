// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Mention } from "@/types";
import { AgentPanel } from "./AgentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
const send = vi.fn();
const noop = () => {};

function Host() {
  const [input, setInput] = useState("");
  const [mentions, setMentions] = useState<Mention[]>([]);
  return createElement(AgentPanel, {
    messages: [], input, isRunning: false, error: null, provider: "groq", selectedModel: "m", tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, onModelSelect: noop,
    onInputChange: setInput, onSend: () => send({ mentions }), mentions, onMentionsChange: setMentions, onStop: noop, onSlashCommand: noop, onApproveToolCall: noop, attachments: [], onAttachmentsChange: noop,
    isVoiceSupported: false, voiceState: "idle", onVoiceClick: noop, access: "trusted", folderName: "shop", onAccessChange: noop, onAllowEdits: noop,
    workspaceFiles: [{ path: "src/cart.ts" }, { path: "src/checkout/pay.ts" }],
  } as never);
}

beforeEach(() => {
  vi.useFakeTimers();
  send.mockClear();
  Element.prototype.scrollIntoView = noop;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  act(() => root.render(createElement(Host)));
  area().focus();
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); });

const area = () => box.querySelector("textarea")!;
const menu = () => box.querySelector('[role="dialog"]');
const options = () => [...box.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent!.startsWith(text))!;
function type(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => void vi.advanceTimersByTime(10));
}
function press(key: string) {
  const el = document.activeElement!;
  act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true })));
  act(() => void vi.advanceTimersByTime(300));
}
/** A real click: the browser moves the focus on mousedown unless the page prevents it. */
function click(el: HTMLElement) {
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  act(() => void el.dispatchEvent(down));
  if (!down.defaultPrevented) act(() => (document.activeElement as HTMLElement).blur());
  act(() => void vi.advanceTimersByTime(300));
  if (el.isConnected) act(() => el.click());
}
const sent = () => send.mock.calls[0][0].mentions;

it("adds a file with the mouse, in two clicks", () => {
  type(area(), "look at @");
  click(option("File"));
  expect(area().value).toBe("look at @");
  click(option("src/cart.ts"));
  expect(menu()).toBeNull();
  expect(area().value).toBe("look at ");
  expect(document.activeElement).toBe(area());
  press("Enter");
  expect(sent()).toEqual([{ kind: "file", path: "src/cart.ts" }]);
});

it("finds files straight from what is typed after @", () => {
  type(area(), "@pay");
  expect(options().map((o) => o.textContent)).toEqual(["src/checkout/pay.ts"]);
  press("Enter");
  expect(send).not.toHaveBeenCalled();
  press("Enter");
  expect(sent()).toEqual([{ kind: "file", path: "src/checkout/pay.ts" }]);
});

it("does not filter by the category name once a category is chosen", () => {
  type(area(), "@file");
  press("Enter");
  expect(area().value).toBe("@");
  expect(options()).toHaveLength(2);
});

it("keeps Codebase and Web open while a query is written", () => {
  type(area(), "@");
  click(option("Codebase"));
  const field = box.querySelector<HTMLInputElement>("#mention-text")!;
  expect(document.activeElement).toBe(field);
  type(field, "sign-in check");
  press("Enter");
  expect(menu()).toBeNull();
  type(area(), "@web");
  press("Enter");
  type(box.querySelector<HTMLInputElement>("#mention-text")!, "example.com");
  press("Enter");
  expect(box.querySelector('[role="alert"]')).not.toBeNull();
  type(box.querySelector<HTMLInputElement>("#mention-text")!, "https://example.com");
  press("Enter");
  press("Enter");
  expect(sent()).toEqual([{ kind: "codebase", query: "sign-in check" }, { kind: "web", url: "https://example.com" }]);
});

it("sends with Enter when nothing matches", () => {
  type(area(), "install @types/node");
  expect(menu()).toBeNull();
  press("Enter");
  expect(send).toHaveBeenCalledOnce();
});

it("stays closed after Escape until another @ is written", () => {
  type(area(), "@cart");
  press("Escape");
  expect(menu()).toBeNull();
  type(area(), "@cart.");
  expect(menu()).toBeNull();
  press("Enter");
  expect(send).toHaveBeenCalledOnce();
  type(area(), "@cart. and @pay");
  expect(menu()).not.toBeNull();
});

it("closes when the focus goes elsewhere", () => {
  type(area(), "@");
  act(() => area().blur());
  expect(menu()).toBeNull();
  act(() => area().focus());
  type(area(), "@w");
  press("Enter");
  act(() => (document.activeElement as HTMLElement).blur());
  expect(menu()).toBeNull();
});
