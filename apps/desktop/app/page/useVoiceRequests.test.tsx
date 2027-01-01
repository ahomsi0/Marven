// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { LAST_AGENT_KEY } from "./chatHelpers";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation } from "@/types";
import { useVoiceRequests } from "./useVoiceRequests";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conv = (id: string, mode: "chat" | "agent", workspaceRoot?: string, updatedAt = "1") =>
  ({ id, name: id, mode, messages: [], workspaceRoot, updatedAt }) as unknown as Conversation;

let root: Root;
let say: (text: string) => void;
let render: () => void;
let show: (id: string) => void;
let shownId: string | null;
let list: Conversation[];
let log: string[];
let started: { convId: string } | { problem: string };
/** What the page would know at that moment. */
let now: { asks?: boolean; running: boolean; loading: string[]; folder: string | null; agentMessages: number; lastAgent: { current: string | null } };

function Harness({ first, shownFirst }: { first: Conversation[]; shownFirst: string | null }) {
  const [conversations, setConversations] = useState(first);
  const [shown, setShown] = useState(shownFirst);
  const [, tick] = useState(0);
  render = () => act(() => tick((n) => n + 1));
  show = (id) => act(() => setShown(id));
  shownId = shown;
  list = conversations;
  const mode = conversations.find((c) => c.id === shown)?.mode ?? "chat";
  const add = (what: string) => (a: string, b?: string) => { log.push([what, a, b].filter(Boolean).join(": ")); };
  say = useVoiceRequests({
    conversations, setConversations, activeConversationId: shown, activeMode: mode,
    openConversation: setShown, loadingConvIds: new Set(now.loading), agentRunning: now.running,
    lastAgentConvIdRef: now.lastAgent, agentMessageCount: now.agentMessages, workspaceRoot: now.folder, agentReady: true, modelReady: true,
    agentAsks: !!now.asks,
    sendToChat: (id, t, justOpened) => { expect(id).toBe(shown); add(justOpened ? "chat (box kept)" : "chat")(id, t); }, sendToAgent: (t) => add("agent")(shown!, t),
    queueForChat: add("queue chat"), queueForAgent: add("queue agent"), stopChat: add("stop chat"), stopAgent: () => add("stop agent")(""),
    putInBox: add("box"), startProject: async (name, t) => { add("project")(name, t); return started; },
    follow: () => {}, failed: () => add("failed")(""), done: () => {},
  });
  return null;
}
const open = (conversations: Conversation[], shown: string | null) =>
  act(() => root.render(createElement(Harness, { first: conversations, shownFirst: shown })));
const speak = (text: string) => act(async () => say(text));

beforeEach(() => {
  localStorage.clear();
  log = [];
  started = { convId: "new" };
  now = { running: false, loading: [], folder: null, agentMessages: 0, lastAgent: { current: null } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { vi.useRealTimers(); act(() => root.unmount()); });

it("a question asked in Agents goes to a chat of its own, and the next one goes on there", async () => {
  now = { ...now, folder: "/site", lastAgent: { current: "site" } };
  open([conv("old", "chat"), conv("site", "agent", "/site")], "site");
  await speak("what time is it in Tokyo?");
  const own = shownId!;
  expect([list.length, list.at(-1)!.id, list.at(-1)!.mode]).toEqual([3, own, "chat"]);
  show("site");
  await speak("who won the match?");
  expect([shownId, list.length]).toEqual([own, 3]);
  expect(log).toEqual([`chat (box kept): ${own}: what time is it in Tokyo?`, `chat (box kept): ${own}: who won the match?`]);
});

it("coding work asked in Chats goes to the last project, once its folder is open", async () => {
  open([conv("talk", "chat"), conv("a", "agent", "/a", "1"), conv("b", "agent", "/b", "2")], "talk");
  await speak("fix the bug in the login page");
  expect([shownId, log]).toEqual(["b", []]);
  now.lastAgent.current = "b";
  render();
  expect(log).toEqual([]);
  now.folder = "/b";
  render();
  render();
  expect(log).toEqual(["agent: b: fix the bug in the login page"]);
});

it("goes on with the project last worked in, never one Mini Me added by himself", async () => {
  const his = { ...conv("his", "agent", "/his", "9"), origin: "mini-me" } as Conversation;
  localStorage.setItem(LAST_AGENT_KEY, "a");
  open([conv("talk", "chat"), conv("a", "agent", "/a", "1"), conv("b", "agent", "/b", "2"), his], "talk");
  await speak("fix the bug in the login page");
  expect(shownId).toBe("a");
  localStorage.clear();
  show("talk");
  await speak("fix the bug in the login page");
  expect(shownId).toBe("b");
});

it("keeps a request that was still waiting when the next one comes, or \"stop\"", async () => {
  open([conv("talk", "chat"), conv("a", "agent", "/slow")], "talk");
  await speak("fix the bug in the login page");
  await speak("who won the match?");
  expect(log).toEqual(["box: a: fix the bug in the login page", `chat (box kept): ${shownId}: who won the match?`]);
  log = [];
  await speak("fix the login page");
  await speak("stop");
  expect(log).toEqual(["box: a: fix the login page"]);
});

it("doesn't queue an answer meant for the agent's card", async () => {
  now = { ...now, asks: true, running: true, folder: "/a", lastAgent: { current: "a" } };
  open([conv("a", "agent", "/a")], "a");
  await speak("approve");
  expect(log).toEqual(["failed"]);
});

it("stays where the user is when that's the right place", async () => {
  now = { ...now, folder: "/site", lastAgent: { current: "site" } };
  open([conv("talk", "chat"), conv("site", "agent", "/site")], "talk");
  await speak("tell me a joke");
  show("site");
  await speak("make the header blue");
  expect(log).toEqual(["chat: talk: tell me a joke", "agent: site: make the header blue"]);
});

it("never stops a working agent: questions go to Chats, more work waits", async () => {
  now = { ...now, running: true, folder: "/a", lastAgent: { current: "a" } };
  open([conv("talk", "chat"), conv("a", "agent", "/a"), conv("b", "agent", "/b", "9")], "a");
  await speak("run the tests");
  await speak("how do I make pasta?");
  expect(list.find((c) => c.id === shownId)!.mode).toBe("chat");
  await speak("fix the login page");
  expect(shownId).toBe("a");
  await speak("build me a landing page for my cafe");
  expect(log.filter((l) => !l.startsWith("chat"))).toEqual(["queue agent: a: run the tests", "queue agent: a: fix the login page", "box: a: build me a landing page for my cafe", "failed"]);
  await speak("stop");
  expect(log.at(-1)).toBe("stop agent");
});

it("\"never mind\" in a chat leaves the agent working out of sight alone; \"stop\" doesn't", async () => {
  now = { ...now, running: true, folder: "/a", lastAgent: { current: "a" } };
  open([conv("talk", "chat"), conv("a", "agent", "/a")], "talk");
  await speak("never mind");
  await speak("stop talking");
  expect(log).toEqual([]);
  await speak("stop");
  show("a");
  await speak("never mind");
  expect(log).toEqual(["stop agent", "stop agent"]);
});

it("a question during an answer waits its turn", async () => {
  now.loading = ["talk"];
  open([conv("talk", "chat")], "talk");
  await speak("and who was second?");
  await speak("stop");
  expect(log).toEqual(["queue chat: talk: and who was second?", "stop chat: talk"]);
});

it("a new project gets its own folder, unless an empty agent is open on one", async () => {
  open([conv("talk", "chat"), conv("a", "agent", "/a")], "talk");
  await speak("build me a landing page for my cafe");
  expect(log).toEqual(["project: landing page cafe: build me a landing page for my cafe"]);
  started = { problem: "no" };
  await speak("make a new game");
  expect(log.slice(1)).toEqual(["project: game: make a new game", "box: talk: make a new game", "failed"]);
  log = [];
  now = { ...now, folder: "/a", lastAgent: { current: "a" } };
  show("a");
  await speak("build me a landing page for my cafe");
  expect(log).toEqual(["agent: a: build me a landing page for my cafe"]);
});

it("without any project the request is kept in the box of a new agent", async () => {
  open([conv("talk", "chat")], "talk");
  await speak("refactor this function");
  expect(list.at(-1)!.mode).toBe("agent");
  expect([shownId, log]).toEqual([list.at(-1)!.id, [`box: ${shownId}: refactor this function`, "failed"]]);
});

it("a conversation that doesn't open, or is left again, keeps the request in its box", async () => {
  vi.useFakeTimers();
  open([conv("talk", "chat"), conv("a", "agent", "/gone")], "talk");
  await speak("run the tests");
  act(() => { vi.advanceTimersByTime(16_000); });
  expect(log).toEqual(["box: a: run the tests", "failed"]);
  log = [];
  show("talk");
  await speak("run the tests");
  show("talk");
  expect(log).toEqual(["box: a: run the tests", "failed"]);
});

it("\"stop\" with nothing going on does nothing", async () => {
  open([conv("talk", "chat")], "talk");
  await speak("stop");
  expect(log).toEqual([]);
});
