// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentMessage, Conversation, TokenUsage } from "@/types";
import { useAgentStream } from "@/hooks/useAgentStream";
import { __resetAgentSessionsForTests, loadAgentSessionsFile, saveAgentSessionsFile } from "@/lib/agentSession";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { zeroUsage } from "./chatHelpers";
import { useAgentSessionCache, useAgentSessionSync } from "./useAgentSessions";
import { useAgentThread } from "./useAgentThread";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const before = [
  { id: "1", role: "user", content: "first" },
  { id: "2", role: "assistant", content: "done", toolCalls: [{ callId: "c", tool: "run_command", args: {}, status: "done", output: "ok" }] },
  { id: "3", role: "user", content: "second" },
  { id: "4", role: "assistant", content: "done too" },
] as AgentMessage[];
const session = (messages: AgentMessage[]) => ({ messages, openTabs: [], activeTabIndex: -1, buffers: [], savedAt: "2026-01-01" });
const conversations = ["a", "b"].map((id) => ({ id, name: id, mode: "agent", messages: [] }) as unknown as Conversation);
const noop = () => {};

let root: Root;
let page: ReturnType<typeof usePage>;
let notices: Notice[];
let requests: { signal: AbortSignal; history: unknown[] }[];
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

function usePage() {
  const [active, setActive] = useState<string | null>("a");
  const activeRef = useRef(active);
  activeRef.current = active;
  const [usage, setUsage] = useState<TokenUsage>(zeroUsage("estimated"));
  const cache = useAgentSessionCache();
  const stream = useAgentStream({ provider: "groq", model: "m", workspaceRoot: "/w", conversationId: active });
  useAgentSessionSync({
    cache, agentStreamMessages: stream.messages, agentStreamLoadMessages: stream.loadMessages, agentStreamUpdateMessages: stream.updateMessages,
    activeConversationId: active, activeMode: "agent", conversations, openTabs: [], activeTabIndex: -1, fileBuffers: useRef(new Map()).current,
    restoreEditor: noop, reloadOpenFiles: noop, workspaceRoot: "/w", restoreWorkspaceFolder: async () => null, loadWorkspaceFiles: async () => {},
    refreshFileBuffer: noop, openFileTab: noop,
  });
  const thread = useAgentThread({ activeConversationId: active, activeConversationIdRef: activeRef, cache, stream, setAgentTokenUsage: setUsage });
  return { setActive, cache, stream, thread, usage };
}
function Harness() {
  page = usePage();
  return null;
}
const undo = () => act(async () => { notices.at(-1)!.action!.run(); });
const edit = (id: string, text: string) => act(async () => { void page.thread.editAgentMessage(id, text); });
const stored = (id: string) => loadAgentSessionsFile()[id].messages;

beforeEach(async () => {
  localStorage.clear();
  __resetAgentSessionsForTests();
  requests = [];
  notices = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url !== "/api/agent/stream") return Promise.resolve(new Response(null, { status: 500 }));
    const signal = init!.signal!;
    requests.push({ signal, history: JSON.parse(init!.body as string).history });
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError"))));
  }));
  window.addEventListener(NOTICE_EVENT, onNotice);
  saveAgentSessionsFile({ a: session(before), b: session([]) });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
});
afterEach(() => {
  act(() => root.unmount());
  window.removeEventListener(NOTICE_EVENT, onNotice);
  __resetAgentSessionsForTests();
  vi.unstubAllGlobals();
});

it("sends the edit, and Undo stops it and puts the thread back exactly, also in storage", async () => {
  page.cache.agentUsageByConvRef.current.set("a", { ...zeroUsage("actual"), totalTokens: 9 });
  await edit("1", "first, but better");
  expect(page.stream.messages.map((m) => m.content)).toEqual(["first, but better", ""]);
  expect([page.stream.isRunning, requests[0].history]).toEqual([true, []]);
  await act(() => new Promise((r) => setTimeout(r, 500)));
  expect(stored("a")).toHaveLength(2);

  await undo();
  expect([page.stream.isRunning, requests[0].signal.aborted]).toEqual([false, true]);
  expect(page.stream.messages).toEqual(before);
  expect(page.usage.totalTokens).toBe(9);
  await act(() => new Promise((r) => setTimeout(r, 500)));
  expect(stored("a")).toEqual(before);
});

it("puts it back while another agent is shown, without touching that one", async () => {
  await edit("3", "other");
  await act(async () => page.setActive("b"));
  await act(async () => { void page.stream.send("work"); });
  await undo();
  expect(stored("a")).toEqual(before);
  expect(page.stream.isRunning).toBe(true);
  expect(page.stream.messages.map((m) => m.content)).toEqual(["work", ""]);
  await act(async () => page.setActive("a"));
  expect(page.stream.messages).toEqual(before);
});

it("leaves replies and empty edits alone, and sends the same words again", async () => {
  await edit("2", "not mine to edit");
  await edit("1", "  ");
  expect([page.stream.messages, requests, notices]).toEqual([before, [], []]);
  await edit("3", "second");
  expect(page.stream.messages.map((m) => m.content)).toEqual(["first", "done", "second", ""]);
  expect(requests).toHaveLength(1);
});

it("keeps what was sent after the edit, and its run, when that is undone", async () => {
  await edit("3", "other");
  await act(async () => page.stream.stop());
  await act(async () => { void page.stream.send("follow-up"); });
  await undo();
  expect(page.stream.messages.slice(0, 4)).toEqual(before);
  expect(page.stream.messages.slice(4).map((m) => m.content)).toEqual(["follow-up", ""]);
  expect([page.stream.isRunning, requests[1].signal.aborted]).toEqual([true, false]);
});

it("clears the thread, and Undo keeps what was said since", async () => {
  await act(async () => page.thread.clearAgentThread());
  expect(page.stream.messages).toEqual([]);
  await act(async () => page.stream.injectAssistantMessage("later"));
  await undo();
  expect(page.stream.messages.map((m) => m.content)).toEqual(["first", "done", "second", "done too", "later"]);
});
