import { useEffect, useRef, type MutableRefObject } from "react";
import type { AgentMessage, Conversation, ConversationFolder, CustomShortcut, MCPServer, PromptTemplate } from "@/types";
import type { UserProfile } from "@/lib/userProfile";
import {
  saveConversations,
  saveCustomShortcuts,
  saveConversationFolders,
  hydrateMessage,
  settleInterruptedMessages,
} from "@/lib/storage";
import {
  BACKUP_EXPORT_EVENT, BACKUP_RESTORE_EVENT, addMissing, collectBackup, describeRestore, mergeAgentSessions,
  mergeConversationsForImport, mergeMemories, untrustConnectors,
  type BackupExportRequest, type BackupRestoreRequest,
} from "@/lib/backup";
import { loadProfile, saveProfile, loadMemories, saveMemories } from "@/lib/userProfile";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { loadAgentSessionsFile, saveAgentSessionsFile, entriesToBuffers } from "@/lib/agentSession";
import type { ScopedMemories } from "@/lib/chatPrompt";
import type { Setter } from "./chatHelpers";
import type { AgentEditorState } from "./useAgentSessions";

interface BackupRestoreArgs {
  conversations: Conversation[];
  folders: ConversationFolder[];
  promptTemplates: PromptTemplate[];
  customShortcuts: CustomShortcut[];
  mcpServers: MCPServer[];
  setConversations: Setter<Conversation[]>;
  setFolders: Setter<ConversationFolder[]>;
  setMemories: Setter<ScopedMemories>;
  setPromptTemplates: Setter<PromptTemplate[]>;
  setCustomShortcuts: Setter<CustomShortcut[]>;
  setMcpServers: Setter<MCPServer[]>;
  setUserProfile: Setter<UserProfile | null | undefined>;
  agentMessagesByConvRef: MutableRefObject<Map<string, AgentMessage[]>>;
  agentEditorByConvRef: MutableRefObject<Map<string, AgentEditorState>>;
  persistAgentTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  persistAgentWriteRef: MutableRefObject<(() => void) | null>;
}

/**
 * Backup & restore (Settings → Your data): answers the export and
 * restore requests Settings sends as window events.
 */
export function useBackupRestore({
  conversations,
  folders,
  promptTemplates,
  customShortcuts,
  mcpServers,
  setConversations,
  setFolders,
  setMemories,
  setPromptTemplates,
  setCustomShortcuts,
  setMcpServers,
  setUserProfile,
  agentMessagesByConvRef,
  agentEditorByConvRef,
  persistAgentTimerRef,
  persistAgentWriteRef,
}: BackupRestoreArgs) {
  // The latest state, for the window-event handlers below (registered once).
  const backupStateRef = useRef({ conversations, folders, promptTemplates, customShortcuts, mcpServers });
  backupStateRef.current = { conversations, folders, promptTemplates, customShortcuts, mcpServers };
  useEffect(() => {
    const onExport = (e: Event) => {
      const { onReady } = (e as CustomEvent<BackupExportRequest>).detail;
      // Write anything still waiting to be saved, so the file is up to date.
      const pendingAgent = persistAgentWriteRef.current;
      if (pendingAgent) {
        if (persistAgentTimerRef.current) clearTimeout(persistAgentTimerRef.current);
        persistAgentTimerRef.current = null;
        persistAgentWriteRef.current = null;
        pendingAgent();
      }
      saveConversations(backupStateRef.current.conversations);
      const backup = collectBackup(localStorage);
      // All of them: localStorage may hold only some (lib/agentSession.ts).
      backup.data.agentSessions = loadAgentSessionsFile() as unknown as Record<string, unknown>;
      onReady(backup);
    };

    const onRestore = (e: Event) => {
      const { backup, onDone } = (e as CustomEvent<BackupRestoreRequest>).detail;
      const d = backup.data;
      const current = backupStateRef.current;

      // Chats: dates come back as strings; turn them into Dates like a load does.
      // Mini Me has one folder: what was in the backup's goes into the one here.
      const his = (list: typeof d.folders) => list.find((f) => f.origin === "mini-me")?.id;
      const hisHere = his(current.folders), hisThere = his(d.folders);
      const imported: Conversation[] = d.conversations.map((c) => ({
        ...c,
        ...(hisHere && hisThere && c.folderId === hisThere ? { folderId: hisHere } : {}),
        mode: c.mode ?? "chat",
        messages: settleInterruptedMessages(
          (c.messages as unknown as Record<string, unknown>[]).map(hydrateMessage),
        ),
      }));
      const merged = mergeConversationsForImport(current.conversations, imported);
      const fromBackup = new Set(merged.conversations.filter((c) => imported.includes(c)).map((c) => c.id));
      // The save effect writes them locally and to SQLite (which also clears
      // the tombstone of a chat that had been deleted and is now restored).
      setConversations(merged.conversations);

      const folderMerge = addMissing(current.folders, d.folders, (f) => f.origin ?? f.id);
      if (folderMerge.added) {
        setFolders(folderMerge.items);
        saveConversationFolders(folderMerge.items);
      }

      // Agent threads' own state (messages, open files).
      const before = loadAgentSessionsFile();
      const sessions = mergeAgentSessions(before, d.agentSessions, fromBackup) as ReturnType<typeof loadAgentSessionsFile>;
      for (const [id, session] of Object.entries(sessions)) {
        if (session === before[id]) continue;
        if (!session || !Array.isArray(session.messages)) {
          // Not a thread: keep what's here.
          if (before[id]) sessions[id] = before[id];
          else delete sessions[id];
          continue;
        }
        // Restored now: with its old time it would lose to a copy already stored.
        sessions[id] = { ...session, openTabs: session.openTabs ?? [], buffers: session.buffers ?? [], savedAt: new Date().toISOString() };
      }
      saveAgentSessionsFile(sessions);
      for (const id of Object.keys(d.agentSessions)) {
        const session = sessions[id];
        if (!session || !(fromBackup.has(id) || !agentMessagesByConvRef.current.has(id))) continue;
        agentMessagesByConvRef.current.set(id, session.messages ?? []);
        agentEditorByConvRef.current.set(id, {
          openTabs: session.openTabs ?? [],
          activeTabIndex: session.activeTabIndex ?? 0,
          fileBuffers: entriesToBuffers(session.buffers ?? []),
        });
      }

      let other = 0;
      const memoryMerge = mergeMemories(loadMemories(), d.memories);
      if (memoryMerge.added) {
        saveMemories(memoryMerge.items);
        setMemories((prev) => ({ ...prev, legacy: memoryMerge.items }));
        other += memoryMerge.added;
      }
      const templateMerge = addMissing(current.promptTemplates, d.promptTemplates, (t) => t.id);
      if (templateMerge.added) {
        setPromptTemplates(templateMerge.items);
        localStorage.setItem("marven_prompt_templates", JSON.stringify(templateMerge.items));
        other += templateMerge.added;
      }
      const shortcutMerge = addMissing(current.customShortcuts, d.customShortcuts, (x) => x.trigger);
      if (shortcutMerge.added) {
        setCustomShortcuts(shortcutMerge.items);
        saveCustomShortcuts(shortcutMerge.items);
        other += shortcutMerge.added;
      }
      // Connectors come back switched off: their commands need approving again.
      const mcpMerge = addMissing(current.mcpServers, untrustConnectors(d.mcpServers), (x) => x.id);
      if (mcpMerge.added) {
        setMcpServers(mcpMerge.items);
        localStorage.setItem("marven_mcp_servers", JSON.stringify(mcpMerge.items));
        other += mcpMerge.added;
      }
      // Only filled in where this install has none, never overwritten.
      if (d.systemPrompt.trim() && !getSystemPrompt().trim()) setSystemPrompt(d.systemPrompt);
      if (d.userProfile && !loadProfile()) {
        saveProfile(d.userProfile as UserProfile);
        setUserProfile(d.userProfile as UserProfile);
      }

      onDone(describeRestore({ added: merged.added, updated: merged.updated, folders: folderMerge.added, other }));
    };

    window.addEventListener(BACKUP_EXPORT_EVENT, onExport);
    window.addEventListener(BACKUP_RESTORE_EVENT, onRestore);
    return () => {
      window.removeEventListener(BACKUP_EXPORT_EVENT, onExport);
      window.removeEventListener(BACKUP_RESTORE_EVENT, onRestore);
    };
    // Handlers read live state through backupStateRef; setters are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
