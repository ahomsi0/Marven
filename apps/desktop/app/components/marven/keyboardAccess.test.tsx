// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import type { ToolCallState } from "@/types";
import { ReplyAnnouncer } from "./ReplyAnnouncer";
import { Sidebar } from "./Sidebar";
import { Splitter } from "./Splitter";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  HTMLElement.prototype.getClientRects = () => [{}] as unknown as DOMRectList; // jsdom has no layout
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});
const press = (key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => void document.activeElement!.dispatchEvent(e));
  return e.defaultPrevented;
};
const focused = () => document.activeElement?.textContent;

it("moves a chat to a folder and opens a folder without a mouse", () => {
  const onMoveConversation = vi.fn();
  const noop = () => {};
  const conv = { id: "c1", name: "Trip", mode: "chat", messages: [], createdAt: new Date(), updatedAt: new Date() };
  act(() => root.render(createElement(Sidebar, {
    conversations: [conv], activeConversationId: "c1", isOpen: true, folders: [{ id: "f1", name: "Work" }, { id: "f2", name: "Home" }],
    onMoveConversation, onNewChat: noop, onNewAgent: noop, onSelectConversation: noop, onDeleteConversation: noop, onPinConversation: noop,
    onRenameConversation: noop, onOpenSettings: noop, onCreateFolder: noop, onRenameFolder: noop, onDeleteFolder: noop, onCloseSidebar: noop,
    userName: "", userAvatar: null, appVersion: null,
  } as never)));

  const dots = box.querySelector<HTMLButtonElement>('[aria-label$="Trip"]')!;
  dots.focus();
  act(() => dots.click());
  expect(focused()).toBe("Rename");
  press("ArrowDown"); press("ArrowDown");
  expect(focused()).toBe("Work");
  press("Escape");
  expect(document.activeElement).toBe(dots);
  act(() => dots.click());
  press("End"); press("ArrowUp");
  expect(focused()).toBe("Home");
  act(() => (document.activeElement as HTMLButtonElement).click());
  expect(onMoveConversation).toHaveBeenCalledWith("c1", "f2");

  const folder = [...box.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((b) => b.textContent === "Work")!;
  expect(folder.getAttribute("aria-expanded")).toBe("true");
  act(() => folder.click());
  expect(folder.getAttribute("aria-expanded")).toBe("false");
  act(() => box.querySelector<HTMLButtonElement>('[aria-label="Options for Work"]')!.click());
  expect(focused()).toBe("Rename");
});

it("keeps focus in a dialog, and closes it without closing the window", () => {
  const onClose = vi.fn();
  function Dialog() {
    const ref = useRef<HTMLDivElement>(null);
    const onKeyDown = useDialogFocus(ref, onClose);
    return createElement("div", { onKeyDown }, createElement("div", { ref, tabIndex: -1 }, createElement("button", null, "first"), createElement("button", null, "last")));
  }
  function App({ open }: { open: boolean }) {
    return createElement("div", null, createElement("button", null, "opener"), open && createElement(Dialog));
  }
  act(() => root.render(createElement(App, { open: false })));
  const opener = box.querySelector("button")!;
  opener.focus();
  act(() => root.render(createElement(App, { open: true })));
  expect(focused()).toBe("firstlast");
  press("Tab", { shiftKey: true });
  expect(focused()).toBe("last");
  press("Tab");
  expect(focused()).toBe("first");
  expect(press("w", { metaKey: true })).toBe(true);
  press("Escape");
  expect(onClose).toHaveBeenCalledTimes(2);
  act(() => root.render(createElement(App, { open: false })));
  expect(focused()).toBe("opener");
});

it("sizes a panel with the arrow keys, within its limits", () => {
  function Panel() {
    const [value, onChange] = useState(320);
    return createElement(Splitter, { label: "Resize", value, min: 300, max: 330, growsTowardStart: true, onChange, onMouseDown() {} });
  }
  act(() => root.render(createElement(Panel)));
  const edge = box.querySelector<HTMLElement>('[role="separator"]')!;
  edge.focus();
  const now = () => Number(edge.getAttribute("aria-valuenow"));
  press("ArrowRight"); expect(now()).toBe(304);
  press("ArrowLeft"); press("ArrowLeft"); expect(now()).toBe(330);
  press("Home"); expect(now()).toBe(300);
});

it("says when a reply starts, when an approval is waiting, and the finished reply once", () => {
  const show = (content: string, busy: boolean, toolCalls?: Partial<ToolCallState>[]) =>
    act(() => root.render(createElement(ReplyAnnouncer, { busy, messages: [{ role: "assistant", content, toolCalls: toolCalls as ToolCallState[] }] })));
  const said = () => ["status", "alert"].map((r) => box.querySelector(`[role="${r}"]`)!.textContent);
  show("old reply", false);
  expect(said()).toEqual(["", ""]);
  show("", true);
  show("half a", true, [{ tool: "run_command", args: { command: "npm test" }, status: "awaiting_approval" }]);
  expect(said()).toEqual(["Marven is working…", "Approval needed: run_command npm test"]);
  show("**Done.** See [the log](x).\n```\ncode\n```", false);
  expect(said()).toEqual(["Marven: Done. See the log. (code block)", ""]);
});
