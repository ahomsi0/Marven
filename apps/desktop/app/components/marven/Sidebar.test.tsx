// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLDivElement;
const open = vi.fn(), newAgent = vi.fn();
const noop = () => {};

beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false })) as never;
  open.mockClear();
  newAgent.mockClear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

const conv = (id: string, mode: string, day: number) =>
  ({ id, name: `name ${id}`, mode, messages: [], createdAt: "2026-01-01", updatedAt: `2026-01-0${day}` });
const all = [conv("c1", "chat", 1), conv("c2", "chat", 2), conv("a1", "agent", 3), conv("a2", "agent", 2)];

const show = (activeConversationId: string, conversations = all, agentWaiting = false) => act(() => root.render(createElement(Sidebar, {
  conversations, activeConversationId, agentWaiting, isOpen: true, folders: [], onSelectConversation: open, onNewAgent: newAgent,
  onNewChat: noop, onMoveConversation: noop, onDeleteConversation: noop, onPinConversation: noop, onRenameConversation: noop,
  onOpenSettings: noop, onCreateFolder: noop, onRenameFolder: noop, onDeleteFolder: noop,
} as never)));
const side = (name: string) => box.querySelector<HTMLButtonElement>(`[role=group] button[aria-label^="${name}"]`)!;

it("shows only the side the open conversation is on", () => {
  show("c1");
  expect(side("Chats").getAttribute("aria-pressed")).toBe("true");
  expect(box.textContent).toContain("name c2");
  expect(box.textContent).not.toContain("name a1");
  show("a1");
  expect(side("Agents").getAttribute("aria-pressed")).toBe("true");
  expect(box.textContent).not.toContain("name c2");
});

it("goes to the latest on the other side, then back to what was open there", () => {
  show("c1");
  act(() => side("Chats").click());
  expect(open).not.toHaveBeenCalled();
  act(() => side("Agents").click());
  expect(open).toHaveBeenLastCalledWith("a1");
  show("a2");
  act(() => side("Chats").click());
  expect(open).toHaveBeenLastCalledWith("c1");
  show("c1");
  act(() => side("Agents").click());
  expect(open).toHaveBeenLastCalledWith("a2");
});

it("lists the newest first, also inside a folder", () => {
  act(() => root.render(createElement(Sidebar, {
    conversations: all.slice(0, 2).map((c) => ({ ...c, folderId: "f" })), activeConversationId: "c1", isOpen: true,
    folders: [{ id: "f", name: "Folder", createdAt: "" }],
  } as never)));
  expect(box.textContent!.indexOf("name c2")).toBeLessThan(box.textContent!.indexOf("name c1"));
});

it("starts an agent when there is none to go to", () => {
  show("c1", all.slice(0, 2));
  act(() => side("Agents").click());
  expect(newAgent).toHaveBeenCalledOnce();
});

it("says when an agent is waiting, only from the chat side", () => {
  show("c1", all, true);
  expect(side("Agents").title).toBe("Agents, waiting for your approval");
  show("a1", all, true);
  expect(side("Agents").title).toBe("Agents");
});

it("opens a chat's menu with Enter, without opening the chat", () => {
  show("c1");
  const dots = box.querySelector<HTMLButtonElement>('[aria-label$="name c2"]')!;
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  act(() => void dots.dispatchEvent(enter));
  expect(enter.defaultPrevented).toBe(false);
  expect(open).not.toHaveBeenCalled();
});
