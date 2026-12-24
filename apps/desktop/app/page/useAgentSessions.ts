import { useEffect, useLayoutEffect, useRef } from "react";
import type { AgentMessage, Conversation, ConversationMode, EditorTab, TokenUsage } from "@/types";
import {
  loadAgentSessionsFile,
  saveAgentSessionsFile,
  upsertPersistedSession,
  buffersToEntries,
  entriesToBuffers,
  hydrateAgentSessions,
  onAgentSessionsAdopted,
  sendAgentSessionsNow,
  sendAgentSessionsOnClose,
  withNewMessages,
} from "@/lib/agentSession";
import type { FileBuffer } from "@/lib/editorBuffers";
import type { useAgentStream } from "@/hooks/useAgentStream";

/** One agent conversation's editor state, kept while another one is shown. */
export type AgentEditorState = {
  openTabs: EditorTab[];
  activeTabIndex: number;
  fileBuffers: Map<string, FileBuffer>;
};

/**
 * Per-conversation caches of agent threads, token usage and editor state, and
 * the pending debounced write of the shown one. Filled from storage on mount.
 */
export function useAgentSessionCache() {
  // Per-conversation cache of agent stream messages. The useAgentStream hook
  // holds a single bucket of messages; without this, switching between agent
  // conversations would show the wrong thread.
  const agentMessagesByConvRef = useRef<Map<string, AgentMessage[]>>(new Map());
  const agentUsageByConvRef = useRef<Map<string, TokenUsage>>(new Map());
  // Per-conversation cache of editor tabs & buffers — keeps each agent
  // conversation's open files isolated. Workspace root itself is persisted on
  // the Conversation object (so it survives a reload).
  const agentEditorByConvRef = useRef<Map<string, AgentEditorState>>(new Map());
  // The conversation whose state is currently loaded — used to detect when we
  // need to save/restore.
  const lastAgentConvIdRef = useRef<string | null>(null);

  const persistAgentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The debounced agent-session write that hasn't run yet; flushed on quit so
  // the last 450ms of edits (tabs, unsaved buffers, agent thread) aren't lost.
  const persistAgentWriteRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const raw = loadAgentSessionsFile();
    for (const [convId, session] of Object.entries(raw)) {
      agentMessagesByConvRef.current.set(convId, session.messages);
      agentEditorByConvRef.current.set(convId, {
        openTabs: session.openTabs,
        activeTabIndex: session.activeTabIndex,
        fileBuffers: entriesToBuffers(session.buffers),
      });
    }
  }, []);

  return {
    agentMessagesByConvRef,
    agentUsageByConvRef,
    agentEditorByConvRef,
    lastAgentConvIdRef,
    persistAgentTimerRef,
    persistAgentWriteRef,
  };
}

type AgentSessionCache = ReturnType<typeof useAgentSessionCache>;

interface AgentSessionSyncArgs {
  cache: AgentSessionCache;
  agentStreamMessages: AgentMessage[];
  agentStreamLoadMessages: ReturnType<typeof useAgentStream>["loadMessages"];
  agentStreamUpdateMessages: ReturnType<typeof useAgentStream>["updateMessages"];
  activeConversationId: string | null;
  activeMode: ConversationMode;
  conversations: Conversation[];
  openTabs: EditorTab[];
  activeTabIndex: number;
  fileBuffers: Map<string, FileBuffer>;
  restoreEditor: (saved: AgentEditorState | null, root: string | null) => void;
  reloadOpenFiles: (root: string) => void;
  workspaceRoot: string | null;
  restoreWorkspaceFolder: (folderPath: string | null) => Promise<string | null>;
  loadWorkspaceFiles: (rootHint?: string) => Promise<void>;
  refreshFileBuffer: (rawPath: string, root?: string | null) => void;
  openFileTab: (rawPath: string) => void;
}

/**
 * Keeps the agent stream and the editor in step with the active agent
 * conversation: saves its thread and editor state (and writes them to
 * storage), swaps them when another agent conversation is opened, and shows
 * files the agent writes.
 */
export function useAgentSessionSync({
  cache,
  agentStreamMessages,
  agentStreamLoadMessages,
  agentStreamUpdateMessages,
  activeConversationId,
  activeMode,
  conversations,
  openTabs,
  activeTabIndex,
  fileBuffers,
  restoreEditor,
  reloadOpenFiles,
  workspaceRoot,
  restoreWorkspaceFolder,
  loadWorkspaceFiles,
  refreshFileBuffer,
  openFileTab,
}: AgentSessionSyncArgs) {
  const {
    agentMessagesByConvRef,
    agentEditorByConvRef,
    lastAgentConvIdRef,
    persistAgentTimerRef,
    persistAgentWriteRef,
  } = cache;

  // Save the agent stream's messages whenever they change so we can restore
  // them when the user switches between agent conversations.
  //
  // The hook's thread (and the editor state) always belongs to the agent
  // conversation last swapped in — lastAgentConvIdRef — NOT necessarily the
  // active conversation: mid-switch, activeConversationId is already the
  // incoming id while agentStreamMessages still holds the outgoing thread, and
  // while a chat conversation is open the previous agent run keeps streaming.
  // Keying the save on the owner (instead of activeConversationId + agent
  // mode) keeps both cases correct.
  useEffect(() => {
    const owner = lastAgentConvIdRef.current;
    if (!owner) return;
    agentMessagesByConvRef.current.set(owner, agentStreamMessages);
  }, [agentStreamMessages]);

  // Persist agent thread + editor (lib/agentSession.ts), so they survive a restart.
  useEffect(() => {
    const owner = lastAgentConvIdRef.current;
    if (!owner) return;
    if (persistAgentTimerRef.current) clearTimeout(persistAgentTimerRef.current);
    const write = () => {
      const file = loadAgentSessionsFile();
      saveAgentSessionsFile(
        upsertPersistedSession(file, owner, {
          messages: agentStreamMessages,
          openTabs,
          activeTabIndex,
          buffers: buffersToEntries(fileBuffers),
        }),
      );
    };
    persistAgentWriteRef.current = write;
    persistAgentTimerRef.current = setTimeout(() => {
      persistAgentTimerRef.current = null;
      persistAgentWriteRef.current = null;
      write();
    }, 450);
    return () => {
      // Cancel only the timer: the next run replaces the pending write, and
      // the unload listener below still flushes it if the app quits first.
      if (persistAgentTimerRef.current) clearTimeout(persistAgentTimerRef.current);
    };
  }, [agentStreamMessages, openTabs, activeTabIndex, fileBuffers, activeConversationId, activeMode]);

  useEffect(() => {
    const flush = () => {
      if (persistAgentTimerRef.current) {
        clearTimeout(persistAgentTimerRef.current);
        persistAgentTimerRef.current = null;
      }
      const write = persistAgentWriteRef.current;
      persistAgentWriteRef.current = null;
      write?.();
    };
    const onClose = () => {
      flush();
      sendAgentSessionsOnClose();
    };
    // The main process waits for this before quitting (electron/main.js).
    const w = window as typeof window & { __marvenFlushAgentSessions?: () => Promise<void> };
    w.__marvenFlushAgentSessions = () => {
      flush();
      return sendAgentSessionsNow();
    };
    window.addEventListener("pagehide", onClose);
    window.addEventListener("beforeunload", onClose);
    return () => {
      delete w.__marvenFlushAgentSessions;
      window.removeEventListener("pagehide", onClose);
      window.removeEventListener("beforeunload", onClose);
    };
  }, []);

  // The threads were first read from localStorage. Take the ones SQLite has a
  // newer copy of (or that didn't fit in localStorage), also for the shown one.
  const editorRef = useRef({ openTabs, fileBuffers, workspaceRoot, restoreEditor, reloadOpenFiles });
  editorRef.current = { openTabs, fileBuffers, workspaceRoot, restoreEditor, reloadOpenFiles };
  useEffect(() => {
    const unsubscribe = onAgentSessionsAdopted((adopted) => {
      for (const { id, session, remote, loaded } of adopted) {
        agentMessagesByConvRef.current.set(id, session.messages);
        const editor: AgentEditorState = {
          openTabs: session.openTabs,
          activeTabIndex: session.activeTabIndex,
          fileBuffers: entriesToBuffers(session.buffers),
        };
        agentEditorByConvRef.current.set(id, editor);
        if (id !== lastAgentConvIdRef.current) continue;
        agentStreamUpdateMessages((current) => withNewMessages(remote.messages, current, loaded?.messages));
        const now = editorRef.current;
        // Files opened or edited in the moment since startup stay.
        const pathsAtStart = new Set((loaded?.openTabs ?? []).map((t) => (t.kind === "file" ? t.path : "")));
        const have = new Set(editor.openTabs.map((t) => (t.kind === "file" ? t.path : "")));
        const edited = [...now.fileBuffers].filter(([path, b]) =>
          b.dirty && !loaded?.buffers.some((o) => o.path === path && o.content === b.content));
        const keep = new Set(edited.map(([path]) => path));
        const opened = now.openTabs.filter((t) =>
          t.kind === "file" && !have.has(t.path) && (keep.has(t.path) || !pathsAtStart.has(t.path)));
        now.restoreEditor({
          ...editor,
          openTabs: [...editor.openTabs, ...opened],
          fileBuffers: new Map([...editor.fileBuffers, ...edited]),
        }, now.workspaceRoot);
        if (now.workspaceRoot) now.reloadOpenFiles(now.workspaceRoot);
      }
    });
    void hydrateAgentSessions();
    return unsubscribe;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When the active conversation changes (or we enter agent mode), swap the
  // agent stream's messages AND the editor state (tabs, buffers, workspace
  // root) so each agent conversation is isolated.
  useEffect(() => {
    if (activeMode !== "agent") return;
    if (activeConversationId === lastAgentConvIdRef.current) return;
    const prevId = lastAgentConvIdRef.current;
    // Save the outgoing conversation's editor state to the cache.
    if (prevId) {
      agentEditorByConvRef.current.set(prevId, {
        openTabs,
        activeTabIndex,
        fileBuffers,
      });
    }
    lastAgentConvIdRef.current = activeConversationId;
    // Load the incoming conversation's messages. If this aborts a run that
    // belonged to the outgoing conversation, loadMessages hands back that
    // thread (in-flight tool calls marked cancelled).
    const savedMsgs = activeConversationId
      ? agentMessagesByConvRef.current.get(activeConversationId) ?? []
      : [];
    const abortedOutgoing = agentStreamLoadMessages(savedMsgs);
    // Snapshot the outgoing conversation now: its pending debounced persist
    // was cancelled by the switch, and an aborted run's last output (and the
    // cancelled tool-call states) would otherwise never be saved.
    if (prevId && (abortedOutgoing || agentMessagesByConvRef.current.has(prevId))) {
      const outgoingMsgs = abortedOutgoing ?? agentMessagesByConvRef.current.get(prevId) ?? [];
      agentMessagesByConvRef.current.set(prevId, outgoingMsgs);
      saveAgentSessionsFile(
        upsertPersistedSession(loadAgentSessionsFile(), prevId, {
          messages: outgoingMsgs,
          openTabs,
          activeTabIndex,
          buffers: buffersToEntries(fileBuffers),
        }),
      );
    }
    // Show the incoming conversation's tabs and unsaved edits, then open its
    // folder (or none) and read its files from disk: they may have changed
    // since it was last shown.
    const savedEditor = activeConversationId
      ? agentEditorByConvRef.current.get(activeConversationId) ?? null
      : null;
    const savedRoot = conversations.find((c) => c.id === activeConversationId)?.workspaceRoot ?? null;
    restoreEditor(savedEditor, savedRoot);
    void restoreWorkspaceFolder(savedRoot).then((root) => {
      if (root) reloadOpenFiles(root);
    });
  // The restore functions are intentionally excluded: they're new every render.
  // Same for openTabs/activeTabIndex/fileBuffers — we only read
  // them at switch-time to snapshot, not as deps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, activeMode, agentStreamLoadMessages, conversations]);

  // (file loading is now handled inside openFileTab)

  // Instant workspace refresh + auto-open + buffer refresh when agent writes files
  const processedWriteCallsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const lastMsg = agentStreamMessages[agentStreamMessages.length - 1];
    if (!lastMsg || lastMsg.role !== "assistant") return;
    const newDone = (lastMsg.toolCalls ?? []).filter(
      (tc) => (tc.tool === "write_file" || tc.tool === "apply_patch") && tc.status === "done" && !processedWriteCallsRef.current.has(tc.callId)
    );
    if (newDone.length === 0) return;
    newDone.forEach((tc) => processedWriteCallsRef.current.add(tc.callId));
    loadWorkspaceFiles().catch(() => {});
    // For every file the agent just wrote, re-fetch its content into the buffer so
    // the open tab reflects the new on-disk state (skip when user has unsaved edits)
    const writtenPaths = newDone
      .map((tc) => tc.args?.path as string | undefined)
      .filter((p): p is string => !!p);
    // Capture the current workspaceRoot at the moment the write completed so
    // any later state changes (e.g. server hot-reload race) don't strand us
    // with the wrong root when normalizing paths.
    const rootSnapshot = workspaceRoot;
    // Refresh ALL open file tabs — path-matching between agent (which may use
    // absolute paths) and tab keys (relative) is too brittle to rely on. The
    // open-tab paths are already normalized, so refreshing each one of them is
    // always safe and catches everything the agent could have touched.
    openTabs.forEach((tab) => {
      if (tab.kind === "file") refreshFileBuffer(tab.path, rootSnapshot);
    });
    // Also refresh under the agent-reported paths (in case the agent wrote a
    // file the user hadn't opened yet — refreshFileBuffer no-ops if no buffer
    // exists, but we also want the focus shift below).
    writtenPaths.forEach((p) => refreshFileBuffer(p, rootSnapshot));
    const lastWritten = writtenPaths[writtenPaths.length - 1];
    if (lastWritten) openFileTab(lastWritten);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentStreamMessages]);
}
