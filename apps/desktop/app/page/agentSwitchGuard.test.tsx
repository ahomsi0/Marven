// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation } from "@/types";
import { StopAgentModal } from "@/app/components/marven/StopAgentModal";
import i18n from "@/lib/i18n";
import { useAgentSwitchGuard } from "./useAgentSwitchGuard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conv = (id: string, mode: "chat" | "agent") => ({ id, name: `${id} name`, mode, messages: [] }) as unknown as Conversation;
const agentRunningRef = { current: true };
const lastAgentConvIdRef = { current: "working" as string | null };
let root: Root;
let box: HTMLDivElement;
let active: string | null;
let select: (id: string) => void;
let handOver: (added: Conversation) => void;

function Harness() {
  const [conversations, setConversations] = useState([conv("chat", "chat"), conv("working", "agent"), conv("other", "agent")]);
  const [shown, setShown] = useState<string | null>("working");
  active = shown;
  const guard = useAgentSwitchGuard({ conversations, setActiveConversationId: setShown, agentRunningRef, lastAgentConvIdRef });
  select = (id) => guard.beforeOpening(id, conversations.find((c) => c.id === id)?.mode, () => setShown(id));
  // Mini Me keeps the function of the first render.
  const [first] = useState(() => guard.openHandedOver);
  handOver = (added) => { setConversations((all) => [...all, added]); first(added.id); };
  const q = guard.stopQuestion;
  return q && createElement(StopAgentModal, { name: q.name, onKeep: q.keep, onStop: q.stopAndOpen });
}
const dialog = () => box.querySelector('[role="alertdialog"]');
const press = (key: "stopAgent.keep" | "stopAgent.stop") => act(() => {
  [...box.querySelectorAll("button")].find((b) => b.textContent === i18n.t(key))!.click();
});

beforeEach(() => {
  agentRunningRef.current = true;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  act(() => root.render(createElement(Harness)));
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

it("asks before another agent opens, and stays when told to keep working", () => {
  act(() => select("other"));
  expect([active, dialog()!.textContent!.includes("working name")]).toEqual(["working", true]);
  expect(document.activeElement!.textContent).toBe(i18n.t("stopAgent.keep"));
  press("stopAgent.keep");
  expect([active, dialog()]).toEqual(["working", null]);

  act(() => select("other"));
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect([active, dialog()]).toEqual(["working", null]);

  act(() => select("other"));
  press("stopAgent.stop");
  expect([active, dialog()]).toEqual(["other", null]);
});

it("doesn't ask for a chat, for the agent at work, or when none is", () => {
  for (const id of ["chat", "working"]) {
    act(() => select(id));
    expect([active, dialog()]).toEqual([id, null]);
  }
  agentRunningRef.current = false;
  act(() => select("other"));
  expect([active, dialog()]).toEqual(["other", null]);
});

it("asks for an agent Mini Me hands over, not for a chat", () => {
  act(() => handOver(conv("new chat", "chat")));
  expect([active, dialog()]).toEqual(["new chat", null]);
  act(() => handOver(conv("new agent", "agent")));
  expect([active, !!dialog()]).toEqual(["new chat", true]);
  press("stopAgent.stop");
  expect(active).toBe("new agent");
});

it("keeps keys from the shortcuts behind the question", () => {
  const behind = vi.fn();
  document.body.addEventListener("keydown", behind);
  act(() => select("other"));
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  expect(document.activeElement!.textContent).toBe(i18n.t("stopAgent.stop"));
  expect(behind).not.toHaveBeenCalled();
  document.body.removeEventListener("keydown", behind);
});
