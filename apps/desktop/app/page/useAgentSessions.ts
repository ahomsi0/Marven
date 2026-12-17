import { useEffect, useLayoutEffect, useRef } from "react";
import type { AgentMessage, Conversation, ConversationMode, EditorTab, TokenUsage, WorkspaceFile } from "@/types";
import {
  loadAgentSessionsFile,
  saveAgentSessionsFile,
  upsertPersistedSession,
  buffersToEntries,
  entriesToBuffers,
} from "@/lib/agentSession";
import type { useAgentStream } from "@/hooks/useAgentStream";
import type { Setter } from "./chatHelpers";
import type { FileBuffer } from "./useEditorTabs";

/** One agent conversation's editor state, kept while another one is shown. */
export type AgentEditorState = {
  openTabs: EditorTab[];
  activeTabIndex: number;
  fileBuffers: Map<string, { content: string; dirty: boolean; loading: boolean }>;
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
  activeConversationId: string | null;
  activeMode: ConversationMode;
  conversations: Conversation[];
  openTabs: EditorTab[];
  setOpenTabs: Setter<EditorTab[]>;
  activeTabIndex: number;
  setActiveTabIndex: Setter<number>;
  fileBuffers: Map<string, FileBuffer>;
  setFileBuffers: Setter<Map<string, FileBuffer>>;
  workspaceRoot: string | null;
  setWorkspaceRoot: Setter<string | null>;
  setWorkspaceFiles: Setter<WorkspaceFile[]>;
  openWorkspaceFolder: (folderPath: string) => Promise<void>;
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
  activeConversationId,
  activeMode,
  conversations,
  openTabs,
  setOpenTabs,
  activeTabIndex,
  setActiveTabIndex,
  fileBuffers,
  setFileBuffers,
  workspaceRoot,
  setWorkspaceRoot,
  setWorkspaceFiles,
  openWorkspaceFolder,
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

  // Persist agent thread + editor to localStorage (survives app restart).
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
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
    };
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
    // Load the incoming conversation's editor state (or empty defaults).
    const savedEditor = activeConversationId
      ? agentEditorByConvRef.current.get(activeConversationId)
      : null;
    setOpenTabs(savedEditor?.openTabs ?? []);
    setActiveTabIndex(savedEditor?.activeTabIndex ?? -1);
    setFileBuffers(savedEditor?.fileBuffers ?? new Map());
    // Load this conversation's workspace root (if any) — re-PATCH the server
    // and refresh files so the explorer matches.
    const conv = conversations.find((c) => c.id === activeConversationId);
    const savedRoot = conv?.workspaceRoot ?? null;
    if (savedRoot) {
      openWorkspaceFolder(savedRoot).catch(() => {});
    } else {
      // No workspace for this conversation — clear UI state so the landing
      // page shows for a fresh agent.
      setWorkspaceRoot(null);
      setWorkspaceFiles([]);
    }
  // openWorkspaceFolder is intentionally excluded — it depends on activeConversationId
  // and would loop. Same for openTabs/activeTabIndex/fileBuffers — we only read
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
