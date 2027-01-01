// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentMessage, Conversation, ConversationFolder } from "@/types";
import { __resetAgentSessionsForTests, loadAgentSessionsFile, saveAgentSessionsFile } from "@/lib/agentSession";
import type { FileBuffer } from "@/lib/editorBuffers";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { useAgentSessionCache } from "./useAgentSessions";
import { useDeleteConversation } from "./useDeleteConversation";
import { useDrafts } from "./useDrafts";
import { useMessageQueue } from "./useMessageQueue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conv = (id: string, extra: Partial<Conversation> = {}) => ({
  id, name: id, mode: "chat", createdAt: "2026-01-01", updatedAt: `2026-01-0${id.length}`,
  messages: [{ id: `${id}-1`, role: "user", content: id, createdAt: new Date() }], ...extra,
}) as unknown as Conversation;
const running = [{ id: "m", role: "assistant", content: "", toolCalls: [{ callId: "1", tool: "run_command", status: "running", args: {} }] }] as unknown as AgentMessage[];
const dirty = new Map<string, FileBuffer>([["a.ts", { content: "unsaved", dirty: true, loading: false, root: "/w", version: "1" }]]);

let root: Root;
let notices: Notice[];
let page: ReturnType<typeof usePage>;
let folders: ConversationFolder[];
const stop = vi.fn();
const agentRunning = { current: false };
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

function usePage(start: Conversation[], open: string) {
  const [conversations, setConversations] = useState(start);
  const [active, setActive] = useState<string | null>(open);
  const activeRef = useRef(active);
  activeRef.current = active;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const cache = useAgentSessionCache();
  const drafts = useDrafts(active);
  const [loading] = useState(new Set(start.map((c) => c.id)));
  const queue = useMessageQueue({ loadingConvIds: loading, send: async () => {}, giveBack: () => {} });
  const chatSendsRef = useRef(new Map<string, AbortController>());
  const remove = useDeleteConversation({
    conversations, setConversations, foldersRef, activeConversationId: active, activeConversationIdRef: activeRef, setActiveConversationId: setActive,
    chatSendsRef, queues: queue.queues, removeQueued: queue.removeQueued, drafts: drafts.drafts, dropDraft: drafts.dropDraft, updateDraft: drafts.updateDraft,
    cache, agentRunningRef: agentRunning, agentStreamMessages: running, agentStreamStop: stop, openTabs: [{ kind: "file", path: "a.ts" }] as never, activeTabIndex: 0, fileBuffers: dirty,
  });
  return { conversations, active, setActive, cache, drafts, queue, chatSendsRef, remove };
}
function Harness({ start, open }: { start: Conversation[]; open: string }) {
  page = usePage(start, open);
  return null;
}
const show = (start: Conversation[], open: string) => act(() => root.render(createElement(Harness, { start, open })));
const ids = () => page.conversations.map((c) => c.id);
const undo = () => act(() => { notices.at(-1)!.action!.run(); });

beforeEach(() => {
  localStorage.clear();
  __resetAgentSessionsForTests();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  notices = [];
  folders = [];
  agentRunning.current = false;
  window.addEventListener(NOTICE_EVENT, onNotice);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  window.removeEventListener(NOTICE_EVENT, onNotice);
  __resetAgentSessionsForTests();
  vi.unstubAllGlobals();
});

it("brings a chat back in its place, open again, with what wasn't sent", () => {
  const b = conv("bb");
  show([conv("a"), b, conv("ccc")], "bb");
  act(() => page.queue.enqueue("bb", { text: "queued", attachments: [], docs: [] }));
  act(() => page.drafts.setText("typed"));
  const sending = new AbortController();
  page.chatSendsRef.current.set("bb", sending);

  act(() => page.remove("bb"));
  expect([ids(), page.active, sending.signal.aborted]).toEqual([["a", "ccc"], "ccc", true]);
  undo();
  expect([ids(), page.active]).toEqual([["a", "bb", "ccc"], "bb"]);
  expect(page.drafts.draft.text).toBe("queued\n\ntyped");
  // The same object would count as already stored and never reach the database again.
  expect(page.conversations[1]).not.toBe(b);
});

it("doesn't take you away from what you opened since, nor point at a deleted folder", () => {
  folders = [{ id: "f", name: "f", createdAt: "" }];
  show([conv("a"), conv("bb", { folderId: "f" }), conv("ccc")], "bb");
  act(() => page.remove("bb"));
  act(() => page.setActive("a"));
  folders = [];
  show([], "");
  undo();
  expect([page.active, page.conversations[1].id, page.conversations[1].folderId]).toEqual(["a", "bb", null]);
});

it("brings back the agent shown, with its thread and unsaved edits, no longer running", () => {
  show([conv("a"), conv("bb", { mode: "agent" })], "bb");
  page.cache.lastAgentConvIdRef.current = "bb";
  act(() => page.remove("bb"));
  expect(stop).toHaveBeenCalled();
  expect(loadAgentSessionsFile()).toEqual({});
  undo();
  const saved = loadAgentSessionsFile().bb;
  expect(saved.buffers).toMatchObject([{ path: "a.ts", content: "unsaved" }]);
  expect(saved.messages[0].toolCalls![0].status).toBe("error");
  expect(page.cache.agentMessagesByConvRef.current.get("bb")).toEqual(saved.messages);
  expect(page.cache.agentEditorByConvRef.current.get("bb")!.fileBuffers).toBe(dirty);
});

it("brings back an agent that wasn't shown", () => {
  saveAgentSessionsFile({ bb: { messages: [{ id: "x", role: "user", content: "hi" }] as never, openTabs: [], activeTabIndex: -1, buffers: [], savedAt: "2026-01-01" } });
  show([conv("a"), conv("bb", { mode: "agent" })], "a");
  act(() => page.remove("bb"));
  undo();
  expect(loadAgentSessionsFile().bb.messages.map((m) => m.id)).toEqual(["x"]);
  expect([ids(), page.active]).toEqual([["a", "bb"], "a"]);
});

it("never stops an agent at work elsewhere, neither when deleting nor when undoing", () => {
  // Without other chats the latest agent would open, which isn't the one at work.
  show([conv("a"), conv("bb", { mode: "agent" }), conv("ccc", { mode: "agent" })], "a");
  page.cache.lastAgentConvIdRef.current = "bb";
  agentRunning.current = true;
  act(() => page.remove("a"));
  expect(page.active).toBe("bb");

  // Deleted while it was shown; the other one has started to work before Undo.
  agentRunning.current = false;
  act(() => page.remove("bb"));
  expect(page.active).toBe("ccc");
  page.cache.lastAgentConvIdRef.current = "ccc";
  agentRunning.current = true;
  undo();
  expect([ids(), page.active]).toEqual([["bb", "ccc"], "ccc"]);
});
