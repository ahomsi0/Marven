// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createConversation, saveConversations } from "@/lib/storage";
import { saveProfile } from "@/lib/userProfile";
import type { Conversation } from "@/types";
import { createMessage } from "./chatHelpers";
import { useStartupLoad } from "./useStartupLoad";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let conversations: Conversation[];
let active: string | null;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
  root = createRoot(document.createElement("div"));
  saveProfile({ name: "Sam" });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Page() {
  const [list, setConversations] = useState<Conversation[]>([]);
  conversations = list;
  const conversationsRef = useRef(list);
  conversationsRef.current = list;
  const skip = () => {};
  const [activeId, setActiveConversationId] = useState<string | null>(null);
  active = activeId;
  useStartupLoad({ conversationsRef, setConversations, setActiveConversationId, setFolders: skip, setCustomShortcuts: skip, setUserProfile: skip, setMemories: skip });
  return null;
}
const start = async () => {
  act(() => root.render(createElement(Page)));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
};

it("leaves the greeting to the start screen when there is no chat, or an empty one", async () => {
  await start();
  expect(conversations).toEqual([]);

  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  sessionStorage.clear();
  saveConversations([createConversation("New chat")]);
  await start();
  expect(conversations.map((c) => c.messages)).toEqual([[]]);
});

it("still greets in a chat that has messages", async () => {
  saveConversations([{ ...createConversation("Trip"), messages: [createMessage("user", "hello")] }]);
  await start();
  expect(conversations[0].messages).toHaveLength(2);
  expect(conversations[0].messages[1].content).toContain("Sam");
});

it("opens the user's newest chat, not one Mini Me left, and greets there", async () => {
  const chat = (name: string) => ({ ...createConversation(name), messages: [createMessage("user", "hello")] });
  saveConversations([chat("Mine"), { ...chat("His"), origin: "mini-me" }]);
  await start();
  expect(active).toBe(conversations[0].id);
  expect(conversations.map((c) => c.messages.length)).toEqual([2, 1]);
});
