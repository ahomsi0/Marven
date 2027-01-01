import type { MutableRefObject } from "react";
import type { AgentMessage, Conversation, ConversationFolder, EditorTab } from "@/types";
import {
  buffersToEntries,
  loadAgentSessionsFile,
  removePersistedSession,
  saveAgentSessionsFile,
  upsertPersistedSession,
} from "@/lib/agentSession";
import { cancelInFlightToolCalls } from "@/lib/agent/thread";
import type { FileBuffer } from "@/lib/editorBuffers";
import i18n from "@/lib/i18n";
import { putBack, showUndo } from "@/lib/notices";
import { deleteConversation, nextConversationAfterDelete, saveConversations, settleInterruptedMessages } from "@/lib/storage";
import type { Setter } from "./chatHelpers";
import type { useAgentSessionCache } from "./useAgentSessions";
import { draftIsEmpty, joinDrafts, type Draft } from "./useDrafts";
import type { QueuedMessage } from "./useMessageQueue";

interface DeleteConversationArgs {
  conversations: Conversation[];
  setConversations: Setter<Conversation[]>;
  foldersRef: MutableRefObject<ConversationFolder[]>;
  activeConversationId: string | null;
  activeConversationIdRef: MutableRefObject<string | null>;
  setActiveConversationId: Setter<string | null>;
  chatSendsRef: MutableRefObject<Map<string, AbortController>>;
  queues: Record<string, QueuedMessage[]>;
  removeQueued: (convId: string) => void;
  drafts: Record<string, Draft>;
  dropDraft: (convId: string) => void;
  updateDraft: (convId: string, change: (draft: Draft) => Draft) => void;
  cache: ReturnType<typeof useAgentSessionCache>;
  agentRunningRef: MutableRefObject<boolean>;
  /** The agent thread and editor shown now; they belong to `cache.lastAgentConvIdRef`. */
  agentStreamMessages: AgentMessage[];
  agentStreamStop: () => void;
  openTabs: EditorTab[];
  activeTabIndex: number;
  fileBuffers: Map<string, FileBuffer>;
}

/**
 * Deletes a chat or agent, offering to bring it back with everything that
 * belongs to it: messages, agent thread, open files with unsaved edits, and
 * what was typed or queued but not sent.
 */
export function useDeleteConversation(args: DeleteConversationArgs) {
  const { conversations, setConversations, foldersRef, activeConversationId, activeConversationIdRef, setActiveConversationId, cache } = args;
  const { agentMessagesByConvRef, agentEditorByConvRef, lastAgentConvIdRef, persistAgentTimerRef, persistAgentWriteRef } = cache;

  /** The agent at work, if showing conversation `id` would stop it. */
  function runStoppedBy(id: string | null): string | null {
    const running = args.agentRunningRef.current ? lastAgentConvIdRef.current : null;
    return running !== id && conversations.find((c) => c.id === id)?.mode === "agent" ? running : null;
  }

  return function handleDeleteConversation(id: string) {
    const index = conversations.findIndex((c) => c.id === id);
    if (index === -1) return;
    const deleted = conversations[index];
    const shown = lastAgentConvIdRef.current === id;
    const thread = shown ? args.agentStreamMessages : agentMessagesByConvRef.current.get(id);
    const editor = shown
      ? { openTabs: args.openTabs, activeTabIndex: args.activeTabIndex, fileBuffers: args.fileBuffers }
      : agentEditorByConvRef.current.get(id);
    const unsent = [...(args.queues[id] ?? []), args.drafts[id]]
      .filter((d): d is Draft => !!d && !draftIsEmpty(d))
      .map(({ text, attachments, docs, mentions }) => ({ text, attachments, docs, mentions }));

    args.removeQueued(id);
    args.dropDraft(id);
    args.chatSendsRef.current.get(id)?.abort();
    // If the agent stream's thread belongs to this conversation, stop it and
    // drop ownership so the owner-keyed save/persist effects can't write the
    // deleted conversation back.
    if (shown) {
      args.agentStreamStop();
      lastAgentConvIdRef.current = null;
      if (persistAgentTimerRef.current) {
        clearTimeout(persistAgentTimerRef.current);
        persistAgentTimerRef.current = null;
      }
      persistAgentWriteRef.current = null;
    }
    agentMessagesByConvRef.current.delete(id);
    agentEditorByConvRef.current.delete(id);
    saveAgentSessionsFile(removePersistedSession(loadAgentSessionsFile(), id));
    setConversations((prev) => {
      const updated = deleteConversation(prev, id);
      saveConversations(updated);
      return updated;
    });
    const wasOpen = activeConversationId === id;
    const next = wasOpen ? nextConversationAfterDelete(conversations, id) : null;
    // Deleting a chat must not stop an agent: go to the one at work rather than to another.
    const openedInstead = runStoppedBy(next) ?? next;
    if (wasOpen) setActiveConversationId(openedInstead);

    showUndo(i18n.t("undo.deleted", { name: deleted.name || i18n.t("sidebar.untitled") }), () => {
      if (thread) {
        const messages = cancelInFlightToolCalls(thread, i18n.t("undo.stopped"));
        const { openTabs = [], activeTabIndex = -1, fileBuffers = new Map<string, FileBuffer>() } = editor ?? {};
        agentMessagesByConvRef.current.set(id, messages);
        agentEditorByConvRef.current.set(id, { openTabs, activeTabIndex, fileBuffers });
        saveAgentSessionsFile(
          upsertPersistedSession(loadAgentSessionsFile(), id, { messages, openTabs, activeTabIndex, buffers: buffersToEntries(fileBuffers) }),
        );
      }
      // Its folder may have been deleted too, meanwhile.
      const folderId = foldersRef.current.some((f) => f.id === deleted.folderId) ? deleted.folderId : null;
      // A new object, so that it is sent to the database again (lib/conversationSync.ts).
      const restored = { ...deleted, folderId, messages: settleInterruptedMessages(deleted.messages) };
      setConversations((prev) => (prev.some((c) => c.id === id) ? prev : putBack(prev, index, restored)));
      if (unsent.length) args.updateDraft(id, (draft) => [...unsent, draft].reduce(joinDrafts));
      // Back on screen, unless something else was opened since or an agent works there now.
      if (wasOpen && activeConversationIdRef.current === openedInstead && !runStoppedBy(id)) setActiveConversationId(id);
    });
  };
}
