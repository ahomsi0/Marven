// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { __resetAgentSessionsForTests, loadAgentSessionsFile } from "@/lib/agentSession";
import { CHATS_KEY, chatMessageId, saveChat } from "@/lib/companion/handover";
import { THREADS_KEY, appendThread, loadThread } from "@/lib/companion/project";
import type { AgentMessage, Conversation, ConversationFolder } from "@/types";
import { useMiniMeThreads } from "./useMiniMeThreads";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/Users/sam/Marven Projects/bakery";
let root: Root;
let list: Conversation[], setList: (apply: (l: Conversation[]) => Conversation[]) => void;
let folders: ConversationFolder[], setFolderList: (f: ConversationFolder[]) => void;
let api: ReturnType<typeof useMiniMeThreads>;
let threads: Map<string, AgentMessage[]>, shown: { current: string | null }, stream: AgentMessage[];
let gone: string[];

function Page({ running = false, loading = [] as string[], active = null as string | null }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [folderState, setFolders] = useState<ConversationFolder[]>([]);
  [list, setList, folders, setFolderList] = [conversations, setConversations, folderState, setFolders];
  const conversationsRef = useRef(conversations); conversationsRef.current = conversations;
  const foldersRef = useRef(folderState); foldersRef.current = folderState;
  const agentRunningRef = useRef(running); agentRunningRef.current = running;
  const loadingKey = loading.join();
  const loadingConvIds = useRef(new Set<string>());
  if ([...loadingConvIds.current].join() !== loadingKey) loadingConvIds.current = new Set(loading);
  api = useMiniMeThreads({
    ready: true, conversationsRef, setConversations, activeConversationId: active, foldersRef, setFolders, loadingConvIds: loadingConvIds.current,
    cache: { agentMessagesByConvRef: useRef(threads), lastAgentConvIdRef: shown },
    agentRunningRef, agentStreamIsRunning: running, agentStreamUpdateMessages: (change) => { stream = change(stream); },
  });
  return null;
}
const show = (props = {}) => act(async () => root.render(createElement(Page, props)));
/** What the other window's write does here. */
const told = (key: string) => act(async () => void window.dispatchEvent(new StorageEvent("storage", { key, newValue: "x" })));
const build = async (...said: [role: "user" | "assistant", content: string][]) => {
  for (const [role, content] of said) appendThread(localStorage, ROOT, [{ role, content }]);
  await told(THREADS_KEY);
};
const talk = async (id: string, ...said: string[]) => {
  saveChat(localStorage, { id, messages: said.map((content, i) => ({ id: chatMessageId(id, i + 1), role: i % 2 ? "assistant" : "user", content, at: 1_000 + i })) });
  await told(CHATS_KEY);
};
const said = (id: string, ...texts: string[]) =>
  texts.map((content, i) => ({ id: chatMessageId(id, i + 1), role: i % 2 ? "assistant" as const : "user" as const, content }));
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const remove = (id: string) => act(async () => setList((l) => l.filter((c) => c.id !== id)));
const texts = (messages: { content: string }[] = []) => messages.map((m) => m.content);

beforeEach(() => {
  localStorage.clear();
  __resetAgentSessionsForTests();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
  threads = new Map(); shown = { current: null }; stream = []; gone = [];
  (window as never as { marvenElectron: unknown }).marvenElectron = {
    companionProjectFolders: async (roots: string[]) => roots.map((r) => (gone.includes(r) ? null : r)),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("puts a finished site in Agents, in his folder, and saves its thread", async () => {
  await show();
  await build(["user", "Build a bakery site"]);
  expect(list).toEqual([]);
  await build(["assistant", "Done"]);
  expect(list).toMatchObject([{ mode: "agent", name: "Build a bakery site", workspaceRoot: ROOT, origin: "mini-me", folderId: folders[0].id }]);
  expect(folders).toMatchObject([{ name: "Mini Me" }]);
  expect(texts(threads.get(list[0].id))).toEqual(["Build a bakery site", "Done"]);
  expect(texts(loadAgentSessionsFile()[list[0].id].messages)).toEqual(["Build a bakery site", "Done"]);

  await build(["user", "Make it red"], ["assistant", "Now red"]);
  expect(list).toHaveLength(1);
  expect(texts(threads.get(list[0].id))).toEqual(["Build a bakery site", "Done", "Make it red", "Now red"]);
});

it("brings in what was there before Marven opened, once, but not projects whose folder is gone", async () => {
  appendThread(localStorage, ROOT, [{ role: "user", content: "Build a bakery site" }]);
  appendThread(localStorage, "/gone", [{ role: "user", content: "Old" }, { role: "assistant", content: "Done" }]);
  gone = ["/gone"];
  await show();
  expect(list.map((c) => c.name)).toEqual(["Build a bakery site"]);
  const before = list;
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  await show();
  await act(async () => setList(() => before));
  await told(THREADS_KEY);
  expect(list).toHaveLength(1);
});

it("adds to the agent already on that folder", async () => {
  await show();
  await act(async () => setList(() => [{ id: "mine", name: "Mine", mode: "agent", workspaceRoot: `${ROOT}/`, messages: [], createdAt: "", updatedAt: "" }]));
  threads.set("mine", [{ id: "a", role: "user", content: "Hello" }]);
  await build(["user", "Make it red"], ["assistant", "Now red"]);
  expect(list).toMatchObject([{ id: "mine", name: "Mine" }]);
  expect(list[0].origin).toBeUndefined();
  expect(texts(threads.get("mine"))).toEqual(["Hello", "Make it red", "Now red"]);
});

it("waits for the agent working on that project, and updates the thread on screen", async () => {
  await show();
  await build(["user", "Build"], ["assistant", "Done"]);
  shown.current = list[0].id;
  stream = threads.get(list[0].id)!;
  await show({ running: true });
  await build(["user", "Make it red"], ["assistant", "Now red"]);
  expect(stream).toHaveLength(2);
  await show({ running: false });
  expect(texts(stream)).toEqual(["Build", "Done", "Make it red", "Now red"]);
});

it("puts each chat in Chats and keeps adding to it", async () => {
  await show();
  await talk("minime-chat-a", "How far is the moon?", "Far.");
  expect(list).toMatchObject([{ mode: "chat", name: "How far is the moon?", origin: "mini-me", folderId: folders[0].id }]);
  expect(list[0].messages[0].timestamp).toEqual(new Date(1_000));
  await talk("minime-chat-a", "How far is the moon?", "Far.", "How far?", "384,400 km");
  await talk("minime-chat-b", "Hi", "Hello");
  expect(list.map((c) => texts(c.messages))).toEqual([["How far is the moon?", "Far.", "How far?", "384,400 km"], ["Hi", "Hello"]]);
  expect(folders).toHaveLength(1);
});

it("waits while a reply is on its way to that chat", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  await show({ loading: [list[0].id] });
  await talk("minime-chat-a", "One", "1", "Two", "2");
  expect(list[0].messages).toHaveLength(2);
  await show({ loading: [] });
  expect(texts(list[0].messages)).toEqual(["One", "1", "Two", "2"]);
});

it("doesn't bring back what was deleted, only what he says after that", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  await build(["user", "Build"], ["assistant", "Done"]);
  vi.useFakeTimers();
  for (const { id } of list) { threads.delete(id); await remove(id); }
  await told(CHATS_KEY);
  await later(60_000);
  expect(list).toEqual([]);
  await talk("minime-chat-a", "One", "1", "Two", "2");
  await build(["user", "Make it red"], ["assistant", "Now red"]);
  expect(list).toEqual([]);
  await later(31_000);
  const [site, chat] = list;
  expect(texts(chat.messages)).toEqual(["Two", "2"]);
  expect(texts(threads.get(site.id))).toEqual(["Make it red", "Now red"]);

  // Opening them doesn't put the deleted part after the new one either.
  await act(async () => {
    expect(api.openChat(said("minime-chat-a", "One", "1", "Two", "2"))).toBe(chat.id);
    expect(api.openSite(ROOT, loadThread(localStorage, ROOT))).toBe(site.id);
  });
  expect(texts(list[1].messages)).toEqual(["Two", "2"]);
  expect(texts(threads.get(site.id))).toEqual(["Make it red", "Now red"]);
});

it("goes on in the one Undo brings back", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  const [chat] = list;
  vi.useFakeTimers();
  await remove(chat.id);
  await talk("minime-chat-a", "One", "1", "Two", "2");
  await later(5_000);
  await act(async () => setList(() => [chat]));
  await later(31_000);
  expect(list.map((c) => texts(c.messages))).toEqual([["One", "1", "Two", "2"]]);
});

it("waits for Undo each time a chat is deleted", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  vi.useFakeTimers();
  await remove(list[0].id);
  await talk("minime-chat-a", "One", "1", "Two", "2");
  await later(31_000);
  await remove(list[0].id);
  await talk("minime-chat-a", "One", "1", "Two", "2", "Three", "3");
  await later(5_000);
  expect(list).toEqual([]);
  await later(31_000);
  expect(list.map((c) => texts(c.messages))).toEqual([["Three", "3"]]);
});

it("doesn't start over after a launch in the middle of a change", async () => {
  for (const [role, content] of [["user", "Build"], ["assistant", "Done"], ["user", "Make it red"]] as const) {
    appendThread(localStorage, ROOT, [{ role, content }]);
  }
  await show();
  expect(threads.get(list[0].id)).toHaveLength(3);
  vi.useFakeTimers();
  await remove(list[0].id);
  await told(THREADS_KEY);
  await later(60_000);
  expect(list).toEqual([]);
  await build(["assistant", "Now red"]);
  await later(31_000);
  expect(texts(threads.get(list[0].id))).toEqual(["Now red"]);
});

it("counts as the user's once they open it in the sidebar", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  await show({ active: list[0].id });
  expect(list[0].origin).toBeUndefined();
});

it("leaves an answer the user asked for again as it is", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  const [chat] = list;
  await act(async () => setList(() => [{ ...chat, messages: chat.messages.map((m) => ({ ...m, id: `new-${m.id}` })) }]));
  await act(async () => void api.openChat(said("minime-chat-a", "One", "1")));
  expect(list[0].messages).toHaveLength(2);
});

it("keeps to the agent a site is in when there is a newer one on its folder", async () => {
  await show();
  await build(["user", "Build"], ["assistant", "Done"]);
  const [site] = list;
  await act(async () => setList((l) => [...l, { ...site, id: "newer", origin: undefined }]));
  await build(["user", "Make it red"], ["assistant", "Now red"]);
  await act(async () => expect(api.openSite(ROOT, loadThread(localStorage, ROOT))).toBe(site.id));
  expect(threads.get(site.id)).toHaveLength(4);
  expect(threads.has("newer")).toBe(false);
});

it("uses his folder from a restored backup", async () => {
  await show();
  await act(async () => setFolderList([{ id: "restored", name: "Mini Me", origin: "mini-me", createdAt: "" }]));
  await talk("minime-chat-a", "One", "1");
  expect(folders).toHaveLength(1);
  expect(list[0].folderId).toBe("restored");
  await act(async () => setFolderList([]));
  await talk("minime-chat-b", "Two", "2");
  expect(folders).toEqual([]);
});

it("goes without a folder once the user has deleted his", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  await act(async () => setFolderList([]));
  await talk("minime-chat-b", "Two", "2");
  expect(folders).toEqual([]);
  expect(list[1].folderId).toBeNull();
});

it("opens the one already there when asked to, which makes it the user's", async () => {
  await show();
  await talk("minime-chat-a", "One", "1");
  await build(["user", "Build"], ["assistant", "Done"]);
  const [chat, site] = list;
  await act(async () => {
    expect(api.openChat(said("minime-chat-a", "One", "1"))).toBe(chat.id);
    expect(api.openSite(ROOT, loadThread(localStorage, ROOT))).toBe(site.id);
  });
  expect(list).toHaveLength(2);
  expect(list.map((c) => [c.origin, c.messages.length])).toEqual([[undefined, 2], [undefined, 0]]);
  expect(api.openChat([{ role: "user", content: "no id" }])).toBeNull();
});

it("opens one that isn't there yet, without a second copy when it arrives", async () => {
  await show();
  await act(async () => void api.openChat(said("minime-chat-a", "One", "1")));
  await talk("minime-chat-a", "One", "1");
  expect(list.map((c) => texts(c.messages))).toEqual([["One", "1"]]);
});
