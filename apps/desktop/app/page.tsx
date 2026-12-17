"use client";

import packageJson from "@/package.json";
import { useState, useRef, useEffect, useCallback, useLayoutEffect, useMemo } from "react";
import type {
  AIProvider,
  DocAttachment,
  Message,
  ChatRequest,
  OllamaModel,
  TokenUsage,
  Conversation,
  ConversationFolder,
  CustomShortcut,
  HistoryMessage,
  WorkspaceFile,
  ConversationMode,
  MCPServer,
  PromptTemplate,
  ImageAttachment,
  EditorTab,
  AgentMessage,
  LspWorkspaceEdit,
  LspTextEdit,
  LspPosition,
  AgentSafetyProfile,
} from "@/types";
import type { UserProfile } from "@/lib/userProfile";
import { useVoice } from "@/hooks/useVoice";
import { useNotchStatus } from "@/hooks/useNotchStatus";
import { getWakeWordOn, setWakeWordOn } from "@/lib/voice/wakeSetting";
import { useAgentStream } from "@/hooks/useAgentStream";
import { speak, stopSpeaking } from "@/lib/speak";
import { getRequireWriteApproval, getPlanMode, setPlanMode } from "@/lib/agentSettings";
import { ChatLayout } from "@/app/components/marven/ChatLayout";
import { SetupModal } from "@/app/components/marven/SetupModal";
import { WhatsNewCard } from "@/app/components/marven/WhatsNewCard";
import { GlobalPanels } from "@/app/components/marven/GlobalPanels";
import { parseCommand } from "@/lib/commandParser";
import {
  loadConversations,
  saveConversations,
  createConversation,
  createConversationWithMode,
  deleteConversation, nextConversationAfterDelete,
  loadCustomShortcuts,
  saveCustomShortcuts,
  loadConversationFolders,
  saveConversationFolders,
  createConversationFolder,
  hydrateMessage,
  settleInterruptedMessages,
} from "@/lib/storage";
import {
  BACKUP_EXPORT_EVENT, BACKUP_RESTORE_EVENT, addMissing, collectBackup, describeRestore, mergeAgentSessions,
  mergeConversationsForImport, mergeMemories, untrustConnectors,
  type BackupExportRequest, type BackupRestoreRequest,
} from "@/lib/backup";
import {
  hydrateConversationsFromServer,
  scheduleServerPush,
} from "@/lib/conversationSync";
import {
  loadProfile,
  PROFILE_CHANGED_EVENT,
  saveProfile,
  loadMemories,
  saveMemories,
} from "@/lib/userProfile";
import {
  ChatStreamInterruptedError,
  chatErrorMessage,
  providerErrorMessage,
  readChatReply,
} from "@/lib/chatErrors";
import { parseChatStream } from "@/lib/chatStream";
import { listUnsavedFiles } from "@/lib/unsavedFiles";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { parseRememberCommand } from "@/lib/memoryHelpers";
import { parseTimer, detectClipboardAction, clipboardPrompt } from "@/lib/chatIntents";
import { buildMemoryContext, buildSystemPrompt, type ScopedMemories } from "@/lib/chatPrompt";
import { MEMORY_CHANGED_EVENT, MEMORY_SAVED_EVENT, dispatchMemorySaved } from "@/lib/memoryEvents";
import {
  loadChatProvider,
  loadAgentProvider,
  loadChatModelMap,
  loadAgentModelMap,
  saveChatProvider,
  saveAgentProvider,
  saveChatModelMap,
  saveAgentModelMap,
} from "@/lib/modelPrefs";
import { normalizeAgentSafetyProfile } from "@/lib/agent/safety";
import { isStopCommand } from "@/lib/voice/stopCommand";
import { notifyUser } from "@/lib/notify";
import i18n from "@/lib/i18n";
import { formatBeforeSave, getFormatOnSave, isFormattable } from "@/lib/formatOnSave";
import { createRestRequest } from "@/lib/restStorage";
import {
  loadAgentSessionsFile,
  saveAgentSessionsFile,
  upsertPersistedSession,
  removePersistedSession,
  buffersToEntries,
  entriesToBuffers,
} from "@/lib/agentSession";
import { DiskConflictModal } from "@/app/components/marven/DiskConflictModal";
import { isWorkspaceTrusted, setWorkspaceTrusted } from "@/lib/workspaceTrust";
import { findSiteEntry } from "@/lib/siteEntry";
import { workspacePreviewUrl } from "@/lib/previewUrl";
import { autostartDecision, type PendingAutostart } from "@/lib/companion/autostart";
import {
  attachPendingVersion,
  beginNewVersion,
  branchThread,
  settlePendingVersion,
  switchVersion,
  userIndexBefore,
  type PendingVersion,
} from "@/lib/messageVersions";
import { openSettingsPage } from "@/lib/settingsNav";
import { PushToTalkContext } from "@/hooks/useHoldToTalk";
import { parsePushToTalkKey, isPushToTalkKey, type PushToTalkKey } from "@/lib/voice/pushToTalk";

/** Options for one chat send. Edit / retry pass the thread and the original turn's files. */
interface ChatSendOptions {
  messagesOverride?: Message[];
  /** Answer this turn with another model, without changing the selected one. */
  modelOverride?: { provider: AIProvider; model: string };
  attachments?: ImageAttachment[];
  docs?: DocAttachment[];
}

// ─── Open URL (bypasses popup-blocker by simulating a real anchor click) ──────
function openUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ─── Message helpers ──────────────────────────────────────────────────────────
function createMessage(role: Message["role"], content: string, streaming = false): Message {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    role,
    content,
    timestamp: new Date(),
    isStreaming: streaming,
  };
}

// Build HistoryMessage array (last N turns) from current messages
function buildHistory(messages: Message[], maxTurns = 20): HistoryMessage[] {
  return messages
    .slice(-maxTurns)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content, attachments: m.attachments }));
}

function zeroUsage(source: TokenUsage["source"] = "actual"): TokenUsage {
  return {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    source,
  };
}

function mergeUsage(prev: TokenUsage | undefined, next: TokenUsage | undefined): TokenUsage {
  const base = prev ?? zeroUsage(next?.source ?? "actual");
  if (!next) return base;
  // Cost adds up only while every part of it is known.
  const costKnown = (base.totalTokens === 0 || base.costUsd !== undefined) && next.costUsd !== undefined;
  return {
    promptTokens: base.promptTokens + next.promptTokens,
    completionTokens: base.completionTokens + next.completionTokens,
    totalTokens: base.totalTokens + next.totalTokens,
    source: next.source ?? base.source ?? "actual",
    contextTokens: next.contextTokens ?? base.contextTokens,
    ...(costKnown ? { costUsd: (base.costUsd ?? 0) + (next.costUsd ?? 0) } : {}),
  };
}

function combineScopedMemories(memories: ScopedMemories): string[] {
  return [...memories.global, ...memories.project, ...memories.conversation, ...memories.legacy];
}

// ─── Time-of-day greeting ─────────────────────────────────────────────────────
// Read at call time, so the greeting follows the app language.
function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return i18n.t("chat.greetingMorning");
  if (hour >= 12 && hour < 18) return i18n.t("chat.greetingAfternoon");
  return i18n.t("chat.greetingEvening");
}

function greetingLine(timeOfDay: string, name: string): string {
  return i18n.t("chat.greeting", { timeOfDay, name });
}

// ─── Screen awareness regex ───────────────────────────────────────────────────
const SCREEN_RE = /^(?:what(?:'s| is) on (?:my )?(?:screen|display)|analyze (?:my )?screen|look at (?:my )?screen|describe (?:my )?screen)/i;

/** How long a Mini Me hand-off waits for its conversation to settle before falling back to filling in the input. */
const AUTOSTART_TIMEOUT_MS = 15_000;
// While a reply streams, write conversations to localStorage at most this often.
const STREAMING_LOCAL_SAVE_MS = 1_000;

// ─── Weather detection regex ──────────────────────────────────────────────────
const WEATHER_RE = /what(?:'s| is) the weather|how(?:'s| is) the weather|weather today/i;

export default function Home() {
  // Chat and agent each remember their OWN provider + per-provider model
  // independently. The user's mental model is "the agent's brain is separate
  // from my chat model" — picking llama 8B for fast chat shouldn't disturb
  // the agent, and picking Claude for the agent shouldn't bleed into chat.
  const [chatProvider, setChatProvider]   = useState<AIProvider>("groq");
  const [agentProvider, setAgentProvider] = useState<AIProvider>("groq");
  const [models, setModels] = useState<OllamaModel[]>([]);
  const emptyModelMap: Record<AIProvider, string> = {
    groq: "",
    ollama: "",
    nim: "",
    openrouter: "",
    openai: "",
    anthropic: "",
    lmstudio: "",
    llamaserver: "",
  };
  const [chatModelByProvider, setChatModelByProvider] = useState<Record<AIProvider, string>>(emptyModelMap);
  const [agentModelByProvider, setAgentModelByProvider] = useState<Record<AIProvider, string>>(emptyModelMap);

  // Hydrate the persisted per-mode provider/model picks AFTER the initial
  // render so they outlive an app restart. Without this, both modes get
  // re-seeded with the same provider default on every launch — which made
  // "chat and agent share a model" feel like an unfixed bug.
  useEffect(() => {
    const cp = loadChatProvider();
    const ap = loadAgentProvider();
    const cmm = loadChatModelMap();
    const amm = loadAgentModelMap();
    if (cp) setChatProvider(cp);
    if (ap) setAgentProvider(ap);
    if (cmm) setChatModelByProvider(cmm);
    if (amm) setAgentModelByProvider(amm);
    // Run-once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist on every change. Cheap — localStorage writes are sync but small.
  useEffect(() => { saveChatProvider(chatProvider); }, [chatProvider]);
  useEffect(() => { saveAgentProvider(agentProvider); }, [agentProvider]);
  useEffect(() => { saveChatModelMap(chatModelByProvider); }, [chatModelByProvider]);
  useEffect(() => { saveAgentModelMap(agentModelByProvider); }, [agentModelByProvider]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | null>(null);
  // Which provider `models` belongs to, and the route's ranked default for it.
  const [modelsFor, setModelsFor] = useState<{ provider: AIProvider; defaultModel: string } | null>(null);
  // selectedModel is computed per active mode — declared after activeMode below.

  const [chatTokenUsage, setChatTokenUsage] = useState<TokenUsage>(zeroUsage("actual"));
  const [agentTokenUsage, setAgentTokenUsage] = useState<TokenUsage>(zeroUsage("estimated"));

  const [input, setInput] = useState("");
  // Chat sends in flight, by conversation id — a slow reply in one
  // conversation mustn't lock the input in the others. The ref holds each
  // send's AbortController (and doubles as a synchronous double-send guard);
  // the state mirrors its keys for rendering.
  const chatSendsRef = useRef<Map<string, AbortController>>(new Map());
  const [loadingConvIds, setLoadingConvIds] = useState<ReadonlySet<string>>(() => new Set());

  // ─── Conversations ──────────────────────────────────────────────────────────
  const [conversations, setConversations] = useState<Conversation[]>([]);
  // For handlers registered once (Mini Me hand-offs) that need the current list.
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const [folders, setFolders] = useState<ConversationFolder[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const activeConversation = conversations.find((c) => c.id === activeConversationId) ?? null;
  const messages: Message[] = activeConversation?.messages ?? [];
  const activeMode: ConversationMode = activeConversation?.mode ?? "chat";
  const isLoading = activeConversationId !== null && loadingConvIds.has(activeConversationId);
  const provider = activeMode === "agent" ? agentProvider : chatProvider;
  const selectedModel =
    activeMode === "agent"
      ? agentModelByProvider[provider]
      : chatModelByProvider[provider];
  const currentTokenUsage = activeMode === "agent" ? agentTokenUsage : chatTokenUsage;

  // ─── Custom shortcuts ───────────────────────────────────────────────────────
  const [customShortcuts, setCustomShortcuts] = useState<CustomShortcut[]>([]);

  // ─── MCP servers ────────────────────────────────────────────────────────────
  const [mcpServers, setMcpServers] = useState<MCPServer[]>(() => {
    try { return JSON.parse(localStorage.getItem("marven_mcp_servers") ?? "[]"); }
    catch { return []; }
  });

  // ─── Prompt templates ───────────────────────────────────────────────────────
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>(() => {
    try { return JSON.parse(localStorage.getItem("marven_prompt_templates") ?? "[]"); }
    catch { return []; }
  });

  // ─── Chat image attachments (cleared after each send) ──────────────────────
  const [chatAttachments, setChatAttachments] = useState<ImageAttachment[]>([]);

  // ─── Chat doc attachments (cleared after each send) ────────────────────────
  const [chatDocs, setChatDocs] = useState<DocAttachment[]>([]);

  // ─── Agent image attachments (cleared after each send) ─────────────────────
  const [agentAttachments, setAgentAttachments] = useState<ImageAttachment[]>([]);

  // ─── User profile + memories (declared early for useAgentStream) ─────────
  const [userProfile, setUserProfile] = useState<UserProfile | null | undefined>(undefined);
  const [memories, setMemories] = useState<ScopedMemories>({
    global: [],
    project: [],
    conversation: [],
    legacy: [],
  });

  // ─── Agent workspace ────────────────────────────────────────────────────────
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFile[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try { return JSON.parse(localStorage.getItem("marven-recent-workspaces") ?? "[]"); }
    catch { return []; }
  });
  // ─── Codebase indexing: trigger a reindex when the workspace changes ──────
  // The indexer now lives in Next.js API routes (lib/index/* runs server-side),
  // not in the Electron main process. We honor the `codebaseIndexEnabled`
  // setting before kicking off a run.
  useEffect(() => {
    if (!workspaceRoot) return;
    const electron = (typeof window !== "undefined"
      ? (window as any).marvenElectron
      : null);
    let cancelled = false;
    (async () => {
      let enabled = true;
      if (electron?.getSettings) {
        try {
          const s = await electron.getSettings();
          if (typeof s?.codebaseIndexEnabled === "boolean") enabled = s.codebaseIndexEnabled;
        } catch {
          /* default to enabled */
        }
      }
      if (cancelled || !enabled) return;
      try {
        const runFull = () =>
          fetch("/api/index/run-full", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceRoot, stream: false }),
          });
        const res = await runFull();
        // The index routes only serve folders the server knows were opened. On
        // startup this can run before the restored folder is re-announced.
        if (res.status === 403 && !cancelled) {
          await fetch("/api/workspace/files", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ root: workspaceRoot }),
          });
          if (!cancelled) await runFull();
        }
      } catch {
        /* indexer unavailable — non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  // ─── Multi-tab editor state ─────────────────────────────────────────────────
  const [openTabs, setOpenTabs] = useState<EditorTab[]>([]);
  const [activeTabIndex, setActiveTabIndex] = useState<number>(-1);
  const [fileBuffers, setFileBuffers] = useState<Map<string, { content: string; dirty: boolean; loading: boolean; error?: string }>>(new Map());

  // Derived state — backward compat with existing handlers
  const activeTab = activeTabIndex >= 0 && activeTabIndex < openTabs.length ? openTabs[activeTabIndex] : null;
  const activeFilePath = activeTab?.kind === "file" ? activeTab.path : null;
  const activeBuffer = activeFilePath ? fileBuffers.get(activeFilePath) : null;
  const selectedAgentFilePath = activeFilePath;
  const selectedAgentFileContent = activeBuffer?.content ?? "";
  const isAgentFileLoading = activeBuffer?.loading ?? false;
  const isAgentFileDirty = activeBuffer?.dirty ?? false;
  const selectedAgentFileError = activeBuffer?.error ?? null;
  const [folderInputVisible, setFolderInputVisible] = useState(false);
  const [folderInputValue, setFolderInputValue] = useState("");

  const [agentInput, setAgentInput] = useState("");
  const [agentTerminalOutput, setAgentTerminalOutput] = useState("");
  // Per-conversation cache of agent stream messages. The useAgentStream hook
  // holds a single bucket of messages; without this, switching between agent
  // conversations would show the wrong thread.
  const agentMessagesByConvRef = useRef<Map<string, AgentMessage[]>>(new Map());
  const agentUsageByConvRef = useRef<Map<string, TokenUsage>>(new Map());
  // Per-conversation cache of editor tabs & buffers — keeps each agent
  // conversation's open files isolated. Workspace root itself is persisted on
  // the Conversation object (so it survives a reload).
  const agentEditorByConvRef = useRef<
    Map<string, { openTabs: EditorTab[]; activeTabIndex: number; fileBuffers: Map<string, { content: string; dirty: boolean; loading: boolean }> }>
  >(new Map());
  // The conversation whose state is currently loaded — used to detect when we
  // need to save/restore.
  const lastAgentConvIdRef = useRef<string | null>(null);
  const memoriesFetchSeqRef = useRef(0);

  const persistAgentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The debounced agent-session write that hasn't run yet; flushed on quit so
  // the last 450ms of edits (tabs, unsaved buffers, agent thread) aren't lost.
  const persistAgentWriteRef = useRef<(() => void) | null>(null);

  // Quit guard: the main process asks for this list before quitting or closing
  // the window, and warns when files have edits that aren't saved to disk.
  const fileBuffersRef = useRef(fileBuffers);
  fileBuffersRef.current = fileBuffers;
  useEffect(() => {
    const w = window as typeof window & { __marvenUnsavedFiles?: () => string[] };
    w.__marvenUnsavedFiles = () =>
      listUnsavedFiles([
        fileBuffersRef.current,
        ...[...agentEditorByConvRef.current.values()].map((e) => e.fileBuffers),
      ]);
    return () => {
      delete w.__marvenUnsavedFiles;
    };
  }, []);
  const watchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWatchPathsRef = useRef<Set<string>>(new Set());
  const ignoreWorkspaceEventsRef = useRef<Set<string>>(new Set());
  const [diskConflictPath, setDiskConflictPath] = useState<string | null>(null);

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

  // ─── Backup & restore (Settings → General → Your data) ──────────────────────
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
      onReady(collectBackup(localStorage));
    };

    const onRestore = (e: Event) => {
      const { backup, onDone } = (e as CustomEvent<BackupRestoreRequest>).detail;
      const d = backup.data;
      const current = backupStateRef.current;

      // Chats: dates come back as strings; turn them into Dates like a load does.
      const imported: Conversation[] = d.conversations.map((c) => ({
        ...c,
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

      const folderMerge = addMissing(current.folders, d.folders, (f) => f.id);
      if (folderMerge.added) {
        setFolders(folderMerge.items);
        saveConversationFolders(folderMerge.items);
      }

      // Agent threads' own state (messages, open files).
      const sessions = mergeAgentSessions(loadAgentSessionsFile(), d.agentSessions, fromBackup) as ReturnType<typeof loadAgentSessionsFile>;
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

  const [planMode, setPlanModeState] = useState<boolean>(() => getPlanMode());
  const [liteAgentMode, setLiteAgentModeLocal] = useState<boolean | undefined>(undefined);
  const [agentSafetyProfile, setAgentSafetyProfile] = useState<AgentSafetyProfile>("ask-before-write");
  // The user's agent settings (safety profile, lite mode) have been read once.
  const [agentSettingsLoaded, setAgentSettingsLoaded] = useState(false);
  const [workspaceTrusted, setWorkspaceTrustedState] = useState(false);

  useEffect(() => {
    setWorkspaceTrustedState(isWorkspaceTrusted(workspaceRoot));
  }, [workspaceRoot]);
  const [agentAutoVerifyEnabled, setAgentAutoVerifyEnabled] = useState<boolean>(false);
  const [agentAutoVerifyCommands, setAgentAutoVerifyCommands] = useState<string>("");
  const [agentAutoFixEnabled, setAgentAutoFixEnabled] = useState<boolean>(true);
  const [inlineCompletionSettings, setInlineCompletionSettings] = useState<
    import("@/lib/completion/settingsClient").InlineCompletionSettings | null
  >(null);

  const {
    messages: agentStreamMessages,
    isRunning: agentStreamIsRunning,
    error: agentStreamError,
    send: agentStreamSend,
    stop: agentStreamStop,
    clearMessages: agentStreamClearMessages,
    loadMessages: agentStreamLoadMessages,
    injectAssistantMessage: agentStreamInjectAssistantMessage,
    liveTerminalOutput,
    checkpoints,
    approve,
  } = useAgentStream({
    provider,
    model: selectedModel,
    workspaceRoot,
    conversationId: activeConversationId,
    memory: buildMemoryContext(memories) || undefined,
    mcpServers,
    requireWriteApproval: getRequireWriteApproval(),
    planMode,
    liteAgentMode,
    safetyProfile: workspaceTrusted ? agentSafetyProfile : "read-only",
    autoVerifyEnabled: agentAutoVerifyEnabled,
    autoVerifyCommands: agentAutoVerifyCommands,
    autoFixEnabled: agentAutoFixEnabled,
    onUsage: (usage) => addAgentTokens(activeConversationId, usage),
  });
  // For handlers registered once (Mini Me hand-offs) that need the current function.
  const agentStreamLoadMessagesRef = useRef(agentStreamLoadMessages);
  agentStreamLoadMessagesRef.current = agentStreamLoadMessages;
  // For the Mini Me hand-off listener, which is registered once.
  const agentRunningRef = useRef(false);
  agentRunningRef.current = agentStreamIsRunning;

  // ─── Speech ─────────────────────────────────────────────────────────────────
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [isSpeakingNow, setIsSpeakingNow] = useState(false);
  const [ttsProvider, setTtsProvider] = useState<"system" | "elevenlabs">("system");
  const speechEnabledRef = useRef(false);
  const speechRunRef = useRef(0);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = typeof window !== "undefined" ? (window as any).marvenElectron : null;
    if (!electron?.getSettings) return;
    const refresh = () => {
      electron.getSettings()
        .then((s: { voiceTtsProvider?: string }) => {
          setTtsProvider(s.voiceTtsProvider === "elevenlabs" ? "elevenlabs" : "system");
        })
        .catch(() => setTtsProvider("system"));
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);

  // ─── Weather + battery ──────────────────────────────────────────────────────
  const [weather, setWeather] = useState<{ city: string; temp: number; description: string; unit?: "C" | "F" } | null>(null);
  const [battery, setBattery] = useState<number | null>(null);

  // ─── Greeting guard ─────────────────────────────────────────────────────────
  const hasGreetedRef = useRef(false);
  // Skips the first persist effect run so the initial/loaded state isn't
  // re-written, but still lets an emptied list (last conversation deleted) save.
  const conversationsHydratedRef = useRef(false);

  // ─── Load from localStorage on mount ───────────────────────────────────────
  useEffect(() => {
    const convs = loadConversations();
    setConversations(convs);
    if (convs.length > 0) {
      setActiveConversationId(convs[convs.length - 1].id);
    }
    // SQLite hydration: merge the durable server copy into the CURRENT list
    // (not the snapshot loaded above), so chats created, messages sent or the
    // greeting added while the request was in flight survive. Per-conversation
    // updatedAt comparison means newer edits on either side win.
    hydrateConversationsFromServer(convs)
      .then((apply) => {
        if (!apply) return;
        setConversations(apply);
        setActiveConversationId((cur) => {
          const merged = apply(conversationsRef.current);
          if (cur && merged.some((c) => c.id === cur)) return cur;
          return merged.length > 0 ? merged[merged.length - 1].id : cur;
        });
      })
      .catch(() => {});
    setFolders(loadConversationFolders());
    setCustomShortcuts(loadCustomShortcuts());

    const profile = loadProfile();
    setUserProfile(profile);
    setMemories((prev) => ({ ...prev, legacy: loadMemories() }));

    // Fetch weather
    fetch("/api/weather")
      .then((r) => r.json())
      .then((data) => {
        if (data.temp !== undefined) setWeather(data);
      })
      .catch(() => {});

    // Fetch battery
    fetch("/api/system?action=battery")
      .then((r) => r.json())
      .then((data) => {
        if (data.battery !== undefined) setBattery(data.battery);
      })
      .catch(() => {});

    // Startup greeting (once per session, not per remount)
    if (profile?.name && !sessionStorage.getItem('marven_greeted')) {
      sessionStorage.setItem('marven_greeted', '1');
      hasGreetedRef.current = true;
      const tod = getGreeting();
      const greetingText = greetingLine(tod, profile.name);
      setTimeout(() => {
        setConversations((prev) => {
          const convs2 = prev.length > 0 ? prev : [createConversation("greeting")];
          const targetId = prev.length > 0 ? prev[prev.length - 1].id : convs2[0].id;
          if (prev.length === 0) setActiveConversationId(convs2[0].id);
          const target = convs2.find((c) => c.id === targetId);
          if (target?.messages.some((message) => message.role === "assistant" && message.content === greetingText)) {
            return prev;
          }
          const greeting = createMessage("assistant", greetingText);
          return convs2.map((c) =>
            c.id === targetId ? { ...c, messages: [...c.messages, greeting], updatedAt: new Date().toISOString() } : c
          );
        });
      }, 300);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Settings → Profile saves your name and picture; show them everywhere at once.
  useEffect(() => {
    const onProfileChanged = () => setUserProfile(loadProfile());
    window.addEventListener(PROFILE_CHANGED_EVENT, onProfileChanged);
    return () => window.removeEventListener(PROFILE_CHANGED_EVENT, onProfileChanged);
  }, []);

  // Settings → Memory, the toast's Undo and the agent's remember tool change
  // memory outside this component; bump a tick so the effect below refetches.
  const [memoryRefreshTick, setMemoryRefreshTick] = useState(0);
  useEffect(() => {
    const bump = () => setMemoryRefreshTick((n) => n + 1);
    window.addEventListener(MEMORY_CHANGED_EVENT, bump);
    window.addEventListener(MEMORY_SAVED_EVENT, bump);
    return () => {
      window.removeEventListener(MEMORY_CHANGED_EVENT, bump);
      window.removeEventListener(MEMORY_SAVED_EVENT, bump);
    };
  }, []);

  useEffect(() => {
    // Sequence guard: if the deps change again before the fetch resolves, the
    // stale response must not overwrite the newer conversation's memories.
    const requestId = ++memoriesFetchSeqRef.current;
    const params = new URLSearchParams();
    if (workspaceRoot) params.set("workspaceRoot", workspaceRoot);
    if (activeConversationId) params.set("conversationId", activeConversationId);
    const qs = params.toString();
    fetch(`/api/memory${qs ? `?${qs}` : ""}`)
      .then((r) => r.json())
      .then((data) => {
        if (requestId !== memoriesFetchSeqRef.current) return;
        const scopes = data?.scopes ?? {};
        setMemories((prev) => ({
          ...prev,
          global: Array.isArray(scopes.global) ? scopes.global : [],
          project: Array.isArray(scopes.project) ? scopes.project : [],
          conversation: Array.isArray(scopes.conversation) ? scopes.conversation : [],
        }));
      })
      .catch(() => {});
  }, [workspaceRoot, activeConversationId, memoryRefreshTick]);

  // ─── Persist conversations on change ───────────────────────────────────────
  // localStorage writes are synchronous and serialize every conversation, so
  // while a reply streams they're throttled to one per second (trailing, latest
  // state wins) instead of one per token. Anything still pending is written on
  // the way out (pagehide / beforeunload) so a quit mid-reply loses nothing.
  const pendingLocalSaveRef = useRef<Conversation[] | null>(null);
  const localSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writeConversationsLocally = useCallback((list: Conversation[]) => {
    const result = saveConversations(list);
    if (result.trimmed) {
      setStorageWarning(
        "Storage is nearly full — image and document attachments won't be saved across restarts. Older conversations still persist as text.",
      );
    }
  }, []);
  const flushLocalConversationSave = useCallback(() => {
    if (localSaveTimerRef.current) {
      clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = null;
    }
    const pending = pendingLocalSaveRef.current;
    pendingLocalSaveRef.current = null;
    if (pending) writeConversationsLocally(pending);
  }, [writeConversationsLocally]);
  useEffect(() => {
    window.addEventListener("pagehide", flushLocalConversationSave);
    window.addEventListener("beforeunload", flushLocalConversationSave);
    return () => {
      window.removeEventListener("pagehide", flushLocalConversationSave);
      window.removeEventListener("beforeunload", flushLocalConversationSave);
      flushLocalConversationSave();
    };
  }, [flushLocalConversationSave]);

  useEffect(() => {
    // Skip the first run (mount): it corresponds to the initial empty state and
    // the value just loaded from storage — persisting either is pointless, and
    // persisting the initial [] would wipe stored conversations before the load
    // effect applies them. After that, always persist — including an emptied
    // list, so deleting the last conversation actually sticks.
    if (!conversationsHydratedRef.current) {
      conversationsHydratedRef.current = true;
      return;
    }
    // Durable copy → SQLite (debounced, changed conversations only).
    // localStorage stays as the fast local snapshot; the server database
    // removes the ~5MB quota ceiling.
    scheduleServerPush(conversations);

    const streaming = conversations.some((c) => c.messages[c.messages.length - 1]?.isStreaming);
    if (streaming) {
      pendingLocalSaveRef.current = conversations;
      if (!localSaveTimerRef.current) {
        localSaveTimerRef.current = setTimeout(() => {
          localSaveTimerRef.current = null;
          const pending = pendingLocalSaveRef.current;
          pendingLocalSaveRef.current = null;
          if (pending) writeConversationsLocally(pending);
        }, STREAMING_LOCAL_SAVE_MS);
      }
      return;
    }
    pendingLocalSaveRef.current = conversations;
    flushLocalConversationSave();
  }, [conversations, writeConversationsLocally, flushLocalConversationSave]);

  useEffect(() => {
    if (!activeConversationId) {
      setChatTokenUsage(zeroUsage("actual"));
      setAgentTokenUsage(zeroUsage("estimated"));
      return;
    }
    const conv = conversations.find((c) => c.id === activeConversationId) ?? null;
    if (activeMode === "chat") {
      setChatTokenUsage(conv?.tokenUsage ?? zeroUsage("actual"));
      return;
    }
    setAgentTokenUsage(agentUsageByConvRef.current.get(activeConversationId) ?? zeroUsage("estimated"));
  }, [activeConversationId, activeMode, conversations]);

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

  // ── Background task notifications ─────────────────────────────────────────
  // When a long agent run finishes AND the window isn't focused, fire a
  // native system notification. Opt-in via Settings (voiceTaskNotifications).
  const agentStartedAtRef = useRef<number | null>(null);
  const notifyTaskCompleteRef = useRef<boolean>(false);
  useEffect(() => {
    const electron = typeof window !== "undefined"
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (window as any).marvenElectron
      : null;
    if (!electron?.getSettings) return;
    electron.getSettings().then((s: { notifyTaskComplete?: boolean }) => {
      notifyTaskCompleteRef.current = s?.notifyTaskComplete === true;
    }).catch(() => {});
    const onChange = () => {
      electron.getSettings().then((s: { notifyTaskComplete?: boolean }) => {
        notifyTaskCompleteRef.current = s?.notifyTaskComplete === true;
      }).catch(() => {});
    };
    window.addEventListener("marven:settings-changed", onChange);
    return () => window.removeEventListener("marven:settings-changed", onChange);
  }, []);

  // Read liteAgentMode from electron settings and keep in sync with changes.
  useEffect(() => {
    const el = typeof window !== "undefined"
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (window as any).marvenElectron
      : null;
    if (!el?.getSettings) return;
    const refresh = () => {
      el.getSettings()
        .then((s: { liteAgentMode?: boolean; agentSafetyProfile?: AgentSafetyProfile }) => {
          if (typeof s.liteAgentMode === "boolean") {
            setLiteAgentModeLocal(s.liteAgentMode);
          }
          if (typeof s.agentSafetyProfile === "string") {
            setAgentSafetyProfile(normalizeAgentSafetyProfile(s.agentSafetyProfile));
          }
          setAgentSettingsLoaded(true);
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);

  useEffect(() => {
    const el = typeof window !== "undefined"
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (window as any).marvenElectron
      : null;
    if (!el?.getSettings) return;
    const refresh = () => {
      el.getSettings()
        .then((s: { agentAutoVerifyEnabled?: boolean; agentAutoVerifyCommands?: string; agentAutoFixEnabled?: boolean }) => {
          setAgentAutoVerifyEnabled(s.agentAutoVerifyEnabled === true);
          setAgentAutoFixEnabled(s.agentAutoFixEnabled !== false);
          setAgentAutoVerifyCommands(typeof s.agentAutoVerifyCommands === "string" ? s.agentAutoVerifyCommands : "");
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);

  // Inline-completion settings — load on mount + subscribe to changes.
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      import("@/lib/completion/settingsClient").then(({ readInlineCompletionSettings }) =>
        readInlineCompletionSettings(),
      ).then((s) => {
        if (!cancelled) setInlineCompletionSettings(s);
      }).catch(() => {});
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("marven:settings-changed", refresh);
    };
  }, []);

  useEffect(() => {
    if (agentStreamIsRunning) {
      agentStartedAtRef.current = Date.now();
      return;
    }
    const startedAt = agentStartedAtRef.current;
    agentStartedAtRef.current = null;
    if (!startedAt) return;
    if (!notifyTaskCompleteRef.current) return;
    const elapsedMs = Date.now() - startedAt;
    // Only notify for runs longer than 8 seconds — short tasks aren't worth
    // an interruption.
    if (elapsedMs < 8_000) return;
    if (typeof window === "undefined") return;
    // Don't fire if the window already has focus — the user can already see
    // the result.
    if (document.hasFocus()) return;
    try {
      notifyUser("Marven Agent finished", `Task complete after ${Math.round(elapsedMs / 1000)}s`);
    } catch {
      // Notifications can throw in some Electron sandboxes — swallow.
    }
  }, [agentStreamIsRunning]);

  function toRelativePath(p: string, root: string | null): string {
    if (!root) return p;
    if (p.startsWith(root)) {
      return p.slice(root.length).replace(/^\/+/, "");
    }
    return p;
  }

  function refreshFileBuffer(rawPath: string, root: string | null = workspaceRoot) {
    const rel = toRelativePath(rawPath, root);
    const basename = rawPath.split("/").filter(Boolean).pop() ?? rawPath;
    readWorkspaceFile(rel, root)
      .then(({ ok, data }) => {
        if (!ok || typeof data?.content !== "string") return;
        setFileBuffers((prev) => {
          const existing =
            prev.get(rel) ?? prev.get(rawPath) ?? prev.get(basename) ?? null;
          if (!existing) return prev;
          if (existing.dirty) return prev;
          const next = new Map(prev);
          const fresh = { content: data.content, dirty: false, loading: false };
          next.set(rel, fresh);
          if (rawPath !== rel) next.set(rawPath, fresh);
          if (basename !== rel && basename !== rawPath) next.set(basename, fresh);
          return next;
        });
      })
      .catch(() => {});
  }

  const updateActiveTabScroll = useCallback((scrollTop: number) => {
    setOpenTabs((prevTabs) => {
      const idx = activeTabIndex;
      if (idx < 0 || idx >= prevTabs.length) return prevTabs;
      const tab = prevTabs[idx];
      if (tab.kind !== "file") return prevTabs;
      const prevTop = tab.scrollTop ?? 0;
      if (Math.abs(prevTop - scrollTop) < 8) return prevTabs;
      return prevTabs.map((t, i) =>
        i === idx && t.kind === "file" ? { ...t, scrollTop } : t,
      );
    });
  }, [activeTabIndex]);

  // Latest file list and loader, for the watcher callback below (which is
  // created once per workspace and would otherwise see stale values).
  const workspaceFilesRef = useRef(workspaceFiles);
  workspaceFilesRef.current = workspaceFiles;
  const loadWorkspaceFilesRef = useRef(loadWorkspaceFiles);
  loadWorkspaceFilesRef.current = loadWorkspaceFiles;

  const flushPendingWatchPaths = useCallback(() => {
    const root = workspaceRoot;
    if (!root) return;
    const paths = [...pendingWatchPathsRef.current];
    pendingWatchPathsRef.current.clear();
    // A path the tree doesn't know yet means something was created outside
    // the editor (Mini Me's builds, a terminal, another app): refresh the tree.
    const known = new Set(workspaceFilesRef.current.map((f) => f.path));
    if (paths.some((p) => !known.has(p.replace(/\\/g, "/")) && !ignoreWorkspaceEventsRef.current.has(p.replace(/\\/g, "/")))) {
      loadWorkspaceFilesRef.current(root).catch(() => {});
    }
    for (const relRaw of paths) {
      const norm = relRaw.replace(/\\/g, "/");
      if (ignoreWorkspaceEventsRef.current.has(norm)) continue;
      setFileBuffers((prev) => {
        const keys = [...prev.keys()];
        const matchKey =
          keys.find((k) => k === norm || k.endsWith("/" + norm)) ??
          keys.find((k) => toRelativePath(k, root) === norm);
        if (!matchKey) return prev;
        const buf = prev.get(matchKey);
        if (buf?.dirty) {
          Promise.resolve().then(() => setDiskConflictPath(matchKey));
        } else {
          Promise.resolve().then(() => refreshFileBuffer(matchKey, root));
        }
        return prev;
      });
    }
  }, [workspaceRoot]);

  useEffect(() => {
    type Bridge = {
      workspaceWatchStart?: (r: string) => Promise<{ ok?: boolean }>;
      workspaceWatchStop?: () => Promise<void>;
      onWorkspaceFileEvent?: (cb: (data: { relPath?: string }) => void) => () => void;
    };
    const el =
      typeof window !== "undefined"
        ? (window as unknown as { marvenElectron?: Bridge }).marvenElectron
        : null;
    if (!workspaceRoot) {
      void el?.workspaceWatchStop?.();
      return;
    }
    if (!el?.workspaceWatchStart || !el.onWorkspaceFileEvent) return;
    void el.workspaceWatchStart(workspaceRoot);
    const unsub = el.onWorkspaceFileEvent((data) => {
      const rel = (data?.relPath ?? "").replace(/\\/g, "/");
      if (!rel) return;
      pendingWatchPathsRef.current.add(rel);
      if (watchDebounceRef.current) clearTimeout(watchDebounceRef.current);
      watchDebounceRef.current = setTimeout(() => {
        watchDebounceRef.current = null;
        flushPendingWatchPaths();
      }, 220);
    });
    return () => {
      if (watchDebounceRef.current) clearTimeout(watchDebounceRef.current);
      pendingWatchPathsRef.current.clear();
      unsub();
      void el.workspaceWatchStop?.();
    };
  }, [workspaceRoot, flushPendingWatchPaths]);

  // ─── Helpers to mutate conversation messages ────────────────────────────────
  const upsertConversation = useCallback(
    (convId: string, updater: (conv: Conversation) => Conversation) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? updater(c) : c))
      );
    },
    []
  );

  // Edit / retry in progress, by conversation: the next user message added to
  // that conversation becomes a new version of the message being replaced.
  const pendingVersionsRef = useRef<Map<string, PendingVersion>>(new Map());

  function addMessageToConversation(convId: string, message: Message, stamped?: { provider: AIProvider; model: string }) {
    // Read now, not inside the updater: the updater may run after the edit
    // handler has already settled and cleared the pending version.
    const pending = message.role === "user" ? pendingVersionsRef.current.get(convId) : undefined;
    if (pending) pendingVersionsRef.current.delete(convId);
    upsertConversation(convId, (conv) => ({
      ...conv,
      messages: [
        ...conv.messages,
        pending && conv.messages.length === pending.index ? attachPendingVersion(message, pending) : message,
      ],
      updatedAt: new Date().toISOString(),
      ...(stamped ?? {}),
    }));
  }

  function updateLastAssistantMessage(convId: string, updater: (msg: Message) => Message) {
    upsertConversation(convId, (conv) => {
      const msgs = [...conv.messages];
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === "assistant") {
          msgs[i] = updater(msgs[i]);
          break;
        }
      }
      return { ...conv, messages: msgs, updatedAt: new Date().toISOString() };
    });
  }

  function updateMessageContent(convId: string, messageId: string, content: string) {
    upsertConversation(convId, (conv) => ({
      ...conv,
      messages: conv.messages.map((m) => (m.id === messageId ? { ...m, content } : m)),
      updatedAt: new Date().toISOString(),
    }));
  }

  // Stop a streaming message for good: keep it (no spinner) if it has text,
  // drop it if it's still empty so no blank bubble gets saved.
  function finalizeStreamingMessage(convId: string, messageId: string, content?: string) {
    upsertConversation(convId, (conv) => {
      const target = conv.messages.find((m) => m.id === messageId);
      if (!target) return conv;
      const text = content ?? target.content;
      const messages = text.trim()
        ? conv.messages.map((m) => (m.id === messageId ? { ...m, content: text, isStreaming: false } : m))
        : conv.messages.filter((m) => m.id !== messageId);
      return { ...conv, messages, updatedAt: new Date().toISOString() };
    });
  }

  // ─── Ensure active conversation exists ────────────────────────────────────
  function ensureActiveConversation(firstMessage: string, mode: ConversationMode = "chat"): string {
    if (activeConversationId) return activeConversationId;
    const conv = mode === "agent"
      ? createConversationWithMode(firstMessage, "agent")
      : createConversation(firstMessage);
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
    return conv.id;
  }

  function autoRenameConversation(convId: string, firstMessage: string) {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== convId) return c;
        if (c.name !== "New chat" && c.name !== "New agent") return c;
        return { ...c, name: firstMessage.slice(0, 35).trim() };
      })
    );
  }

  // POST /api/workspace/files (file read) with auto-recovery if the server has
  // forgotten the workspace root. Re-PATCHes the known client root once and
  // retries. Returns { ok, status, data } from the (possibly second) attempt.
  async function readWorkspaceFile(relPath: string, root: string | null) {
    const doRead = async () => {
      const r = await fetch("/api/workspace/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: relPath, ...(root ? { root } : {}) }),
      });
      const d = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, data: d };
    };
    const first = await doRead();
    if (first.ok) return first;
    const recoverableRoot = root ?? workspaceRoot;
    if (recoverableRoot && first.data?.error && /workspace/i.test(first.data.error)) {
      await fetch("/api/workspace/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: recoverableRoot }),
      });
      return doRead();
    }
    return first;
  }

  // `rootHint` is the folder the caller just opened: right after
  // setWorkspaceRoot() this closure still sees the previous root, so the
  // recovery below would otherwise have nothing to re-announce.
  async function loadWorkspaceFiles(rootHint?: string) {
    const knownRoot = rootHint ?? workspaceRoot;
    let res = await fetch("/api/workspace/files");
    let data = await res.json();

    // If the server forgot the workspace root (e.g. dev-mode hot reload) but the
    // client still knows it, re-set it server-side and refetch. Keeps the agent
    // workspace from collapsing back to the landing page after agent writes.
    if (!data.root && knownRoot) {
      await fetch("/api/workspace/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: knownRoot }),
      });
      res = await fetch("/api/workspace/files");
      data = await res.json();
    }

    const files: WorkspaceFile[] = data.files ?? [];
    setWorkspaceFiles(files);
    // Only adopt the server's root if it provided one — never wipe a known client root
    if (data.root) setWorkspaceRoot(data.root);
  }

  function openFileTab(rawPath: string) {
    const path = workspaceRoot && rawPath.startsWith(workspaceRoot)
      ? rawPath.slice(workspaceRoot.length).replace(/^\/+/, "")
      : rawPath;
    // If already open, just activate
    const existingIdx = openTabs.findIndex((t) => t.kind === "file" && t.path === path);
    if (existingIdx >= 0) {
      setActiveTabIndex(existingIdx);
      return;
    }
    // Append + activate. Avoid calling another setter inside an updater (anti-pattern
    // that breaks under strict-mode double-render). Compute the new length from the
    // current snapshot before queuing the updates.
    const newIndex = openTabs.length;
    console.log("[openFileTab] opening", path, "as tab", newIndex);
    setOpenTabs((prev) => [...prev, { kind: "file" as const, path }]);
    setActiveTabIndex(newIndex);
    // Mark loading and fetch
    setFileBuffers((prev) => {
      const next = new Map(prev);
      next.set(path, { content: "", dirty: false, loading: true });
      return next;
    });
    readWorkspaceFile(path, workspaceRoot)
      .then(({ ok, status, data }) => {
        const errorMsg = !ok
          ? `${status}: ${data?.error ?? "request failed"}`
          : (typeof data?.content !== "string" ? (data?.error ?? "no content in response") : null);
        setFileBuffers((prev) => {
          const next = new Map(prev);
          const existing = next.get(path);
          // Apply the load result when:
          //   - no buffer exists yet
          //   - the buffer is still in loading state (any "dirty" was spurious,
          //     set by the editor reflecting our own placeholder content)
          //   - the user hasn't actually started editing (dirty=false)
          if (!existing || existing.loading || !existing.dirty) {
            next.set(path, {
              content: typeof data?.content === "string" ? data.content : "",
              dirty: false,
              loading: false,
              error: errorMsg ?? undefined,
            });
          }
          return next;
        });
      })
      .catch((err) => {
        setFileBuffers((prev) => {
          const next = new Map(prev);
          next.set(path, { content: "", dirty: false, loading: false, error: err instanceof Error ? err.message : String(err) });
          return next;
        });
      });
  }

  // ── LSP cross-file rename / refactor support ───────────────────────────────
  // When a language server returns a WorkspaceEdit spanning multiple files
  // (e.g. F2 rename), apply each file's edits to its buffer (loading from
  // disk first if the file isn't already open) and open the affected files
  // as tabs so the user sees the changes.
  function positionToOffset(text: string, pos: LspPosition): number {
    // Walk lines until reaching pos.line. Each newline (\n) counts as 1 char.
    // LSP uses UTF-16 code units for `character`; JS strings are UTF-16, so a
    // direct slice is correct for the common case (no astral-plane fixups).
    let line = 0;
    let i = 0;
    while (line < pos.line && i < text.length) {
      const nl = text.indexOf("\n", i);
      if (nl < 0) return text.length;
      i = nl + 1;
      line++;
    }
    return Math.min(i + pos.character, text.length);
  }

  function applyEditsToText(text: string, edits: LspTextEdit[]): string {
    // Sort by start position DESCENDING so earlier offsets remain valid as we
    // splice later ranges first.
    const sorted = [...edits].sort((a, b) => {
      if (a.range.start.line !== b.range.start.line) return b.range.start.line - a.range.start.line;
      return b.range.start.character - a.range.start.character;
    });
    let next = text;
    for (const e of sorted) {
      const start = positionToOffset(next, e.range.start);
      const end = positionToOffset(next, e.range.end);
      next = next.slice(0, start) + e.newText + next.slice(end);
    }
    return next;
  }

  async function handleApplyWorkspaceEdit(edit: LspWorkspaceEdit): Promise<void> {
    if (!workspaceRoot) return;
    // Flatten both LspWorkspaceEdit shapes into (uri, edits) tuples.
    const groups: Array<{ uri: string; edits: LspTextEdit[] }> = [];
    if (edit.changes) {
      for (const [uri, edits] of Object.entries(edit.changes)) {
        groups.push({ uri, edits });
      }
    }
    if (edit.documentChanges) {
      for (const dc of edit.documentChanges) {
        groups.push({ uri: dc.textDocument.uri, edits: dc.edits });
      }
    }
    if (groups.length === 0) return;

    const newlyOpened: string[] = [];

    for (const { uri, edits } of groups) {
      // LSP URIs are file://… ; convert to absolute path, then to workspace-relative.
      const absPath = decodeURIComponent(uri.replace(/^file:\/\//, ""));
      const relPath = absPath.startsWith(workspaceRoot)
        ? absPath.slice(workspaceRoot.length).replace(/^\/+/, "")
        : absPath;

      // Pull current content from the open buffer; otherwise read from disk.
      let current: string;
      const buffered = fileBuffers.get(relPath)?.content;
      if (buffered !== undefined) {
        current = buffered;
      } else {
        const res = await readWorkspaceFile(relPath, workspaceRoot);
        if (!res.ok || typeof res.data?.content !== "string") {
          console.error("[applyWorkspaceEdit] failed to read", relPath, res.status);
          continue;
        }
        current = res.data.content;
      }

      const next = applyEditsToText(current, edits);
      if (next === current) continue;

      setFileBuffers((prev) => {
        const map = new Map(prev);
        map.set(relPath, { content: next, dirty: true, loading: false });
        return map;
      });

      // Track files we need to open as tabs so the user sees the edits.
      if (!openTabs.some((t) => t.kind === "file" && t.path === relPath) && !newlyOpened.includes(relPath)) {
        newlyOpened.push(relPath);
      }
    }

    // Open any newly affected files as tabs (in batch — avoid one re-render per file).
    if (newlyOpened.length > 0) {
      setOpenTabs((prev) => [...prev, ...newlyOpened.map((path) => ({ kind: "file" as const, path }))]);
    }
  }

  function openSettingsTab() {
    const existingIdx = openTabs.findIndex((t) => t.kind === "settings");
    if (existingIdx >= 0) {
      setActiveTabIndex(existingIdx);
      return;
    }
    const newIndex = openTabs.length;
    setOpenTabs((prev) => [...prev, { kind: "settings" as const }]);
    setActiveTabIndex(newIndex);
  }

  function openRestTab() {
    const request = createRestRequest();
    const newIndex = openTabs.length;
    setOpenTabs((prev) => [...prev, { kind: "rest" as const, requestId: request.id }]);
    setActiveTabIndex(newIndex);
  }

  function openPreviewTab(url: string) {
    const existingIdx = openTabs.findIndex((t) => t.kind === "preview");
    if (existingIdx >= 0) {
      // Update URL of the existing preview tab and activate it
      setOpenTabs((prev) => prev.map((t, i) => i === existingIdx ? { kind: "preview" as const, url } : t));
      setActiveTabIndex(existingIdx);
      return;
    }
    const newIndex = openTabs.length;
    setOpenTabs((prev) => [...prev, { kind: "preview" as const, url }]);
    setActiveTabIndex(newIndex);
  }

  function closeTab(index: number) {
    const closedTab = openTabs[index];
    setOpenTabs((prev) => prev.filter((_, i) => i !== index));
    const newLength = openTabs.length - 1;
    setActiveTabIndex((curIdx) => {
      if (newLength <= 0) return -1;
      if (index < curIdx) return curIdx - 1;
      if (index === curIdx) return Math.min(curIdx, newLength - 1);
      return curIdx;
    });
    // Free the in-memory buffer (all key aliases written by refreshFileBuffer)
    // unless it holds unsaved edits — otherwise long editing sessions
    // accumulate every opened file's full text.
    if (closedTab?.kind === "file") {
      const rel = toRelativePath(closedTab.path, workspaceRoot);
      const basename = closedTab.path.split("/").filter(Boolean).pop() ?? closedTab.path;
      setFileBuffers((prev) => {
        const buf =
          prev.get(rel) ?? prev.get(closedTab.path) ?? prev.get(basename) ?? null;
        if (!buf || buf.dirty) return prev;
        const next = new Map(prev);
        next.delete(rel);
        next.delete(closedTab.path);
        next.delete(basename);
        return next;
      });
    }
  }

  function reorderTabs(fromIndex: number, toIndex: number) {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= openTabs.length ||
      toIndex >= openTabs.length
    ) {
      return;
    }
    setOpenTabs((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setActiveTabIndex((curIdx) => {
      if (curIdx === fromIndex) return toIndex;
      if (fromIndex < curIdx && toIndex >= curIdx) return curIdx - 1;
      if (fromIndex > curIdx && toIndex <= curIdx) return curIdx + 1;
      return curIdx;
    });
  }

  async function saveAgentFile() {
    if (!activeFilePath || !activeBuffer) return;

    // Format-on-save — only for known languages, and only if the user hasn't
    // disabled it via Settings → General. Falls back to the original content
    // if Prettier throws (syntax error, etc.).
    let content = activeBuffer.content;
    const ext = activeFilePath.split(".").pop()?.toLowerCase() ?? "";
    if (getFormatOnSave() && isFormattable(ext)) {
      content = await formatBeforeSave(content, ext);
    }

    await fetch("/api/workspace/files", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: activeFilePath,
        content,
        ...(workspaceRoot ? { root: workspaceRoot } : {}),
      }),
    });

    setFileBuffers((prev) => {
      const next = new Map(prev);
      const existing = next.get(activeFilePath!);
      if (existing) next.set(activeFilePath!, { ...existing, content, dirty: false });
      return next;
    });
    await loadWorkspaceFiles();

    // Fire-and-forget incremental index update — the route is a no-op if
    // indexing is disabled, and we don't want save latency to depend on it.
    if (workspaceRoot && activeFilePath) {
      fetch("/api/index/update-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceRoot, path: activeFilePath }),
      }).catch(() => {});
    }
  }

  async function openWorkspaceFolder(folderPath: string) {
    const res = await fetch("/api/workspace/files", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root: folderPath }),
    });
    if (res.ok) {
      setWorkspaceRoot(folderPath);
      await loadWorkspaceFiles(folderPath);
      setRecentWorkspaces((prev) => {
        const next = [folderPath, ...prev.filter((p) => p !== folderPath)].slice(0, 25);
        try { localStorage.setItem("marven-recent-workspaces", JSON.stringify(next)); } catch {}
        return next;
      });
      // Persist the folder choice to the active agent conversation so it
      // re-opens automatically next time the user switches back.
      if (activeConversationId && activeMode === "agent") {
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConversationId ? { ...c, workspaceRoot: folderPath } : c))
        );
      }
    }
  }

  function handleOpenFolder() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (electron?.openFolderDialog) {
      electron.openFolderDialog().then((folderPath: string | null) => {
        if (folderPath) openWorkspaceFolder(folderPath);
      });
    } else {
      setFolderInputValue("");
      setFolderInputVisible(true);
    }
  }

  function handleFolderInputSubmit() {
    const p = folderInputValue.trim();
    if (p) openWorkspaceFolder(p);
    setFolderInputVisible(false);
  }

  // ─── Token accounting ──────────────────────────────────────────────────────
  function addChatTokens(convId: string, usage: TokenUsage | undefined) {
    if (!usage) return;
    let nextUsage = zeroUsage(usage.source ?? "actual");
    upsertConversation(convId, (conv) => {
      nextUsage = mergeUsage(conv.tokenUsage, { ...usage, source: usage.source ?? "actual" });
      return {
        ...conv,
        tokenUsage: nextUsage,
      };
    });
    if (activeConversationId === convId && activeMode === "chat") {
      setChatTokenUsage(nextUsage);
    }
  }

  function addAgentTokens(convId: string | null, usage: TokenUsage | undefined) {
    if (!convId || !usage) return;
    const nextUsage = mergeUsage(agentUsageByConvRef.current.get(convId), {
      ...usage,
      source: usage.source ?? "estimated",
    });
    agentUsageByConvRef.current.set(convId, nextUsage);
    if (activeConversationId === convId && activeMode === "agent") {
      setAgentTokenUsage(nextUsage);
    }
  }

  // ─── Load models ───────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    async function loadModels() {
      setModelsLoading(true);
      setModelsError(null);
      try {
        const res = await fetch(`/api/models?provider=${provider}`);
        const data = await res.json();
        if (cancelled) return;
        const nextModels: OllamaModel[] = data.models ?? [];
        setModels(nextModels);
        setModelsFor({ provider, defaultModel: typeof data.defaultModel === "string" ? data.defaultModel : "" });
        if (data.error) setModelsError(data.error as string);
      } catch {
        if (!cancelled) {
          setModels([]);
          setModelsFor(null);
          setModelsError(`Could not load ${provider} models`);
        }
      } finally {
        if (!cancelled) setModelsLoading(false);
      }
    }
    loadModels();
    return () => { cancelled = true; };
  }, [provider]);

  // Keep the ACTIVE mode's pick on a model the provider actually offers. This
  // re-checks whenever the list, the mode or the pick changes — not only when
  // the provider changes — so a stale pick (a retired model, one saved from the
  // offline fallback list, or one restored from an old conversation) gets
  // replaced by the route's ranked default instead of failing every send. The
  // other mode keeps its own pick until it's active.
  useEffect(() => {
    if (modelsLoading || !modelsFor || modelsFor.provider !== provider) return;
    if (models.length === 0) {
      if (!selectedModel && modelsFor.defaultModel) {
        const setter = activeMode === "agent" ? setAgentModelByProvider : setChatModelByProvider;
        setter((prev) => ({ ...prev, [provider]: modelsFor.defaultModel }));
      }
      return;
    }
    if (models.some((m) => m.name === selectedModel)) return;
    const fallback = models.some((m) => m.name === modelsFor.defaultModel) ? modelsFor.defaultModel : models[0].name;
    const setter = activeMode === "agent" ? setAgentModelByProvider : setChatModelByProvider;
    setter((prev) => ({ ...prev, [provider]: fallback }));
  }, [models, modelsFor, modelsLoading, provider, activeMode, selectedModel]);

  // ─── Voice ────────────────────────────────────────────────────────────────
  const sendVoiceCommandRef = useRef<(text: string) => void>(() => {});

  const {
    voiceState,
    isSupported,
    wakeEnabled,
    voiceError,
    lastHeard,
    transcribing,
    sttProvider,
    toggleWakeWord,
    startManualListen,
    pressVoice,
    releaseVoice,
    pauseVoiceCapture,
    resumeWakeWord,
  } = useVoice(
    (text) => sendVoiceCommandRef.current(text),
    () => {
      speechRunRef.current += 1;
      stopSpeaking();
      setIsSpeakingNow(false);
    },
    (text) => {
      if (activeMode === "agent") {
        setAgentInput(text);
      } else {
        setInput(text);
      }
    },
  );

  // ── Notch: voice progress while Marven's window is out of sight ──────────
  // Main shows it in the notch (electron/notch.js) only while this window
  // isn't focused; here we just report what's happening.
  const lastAssistant = (() => {
    const list: ReadonlyArray<{ id: string; role: string; content: string }> =
      activeMode === "agent" ? agentStreamMessages : activeConversation?.messages ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === "assistant") return { id: list[i].id, content: list[i].content };
    }
    return null;
  })();
  const { markVoiceCommand } = useNotchStatus(
    {
      listening: voiceState === "command-listening",
      transcribing,
      busy: activeMode === "agent" ? agentStreamIsRunning : isLoading,
      speaking: isSpeakingNow,
      lastAssistant,
    },
    {
      voiceError,
      onStop: () => {
        speechRunRef.current += 1;
        stopSpeaking();
        setIsSpeakingNow(false);
        resumeWakeWord();
      },
    },
  );

  // While "Hey Marven" is on, keep this window's timers running when it's
  // minimized or hidden, so the wake listener keeps hearing.
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).marvenElectron?.setBackgroundListening?.(wakeEnabled);
  }, [wakeEnabled]);

  // ── Menubar helper: auto-trigger listening when opened via ?listen=1 ────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("listen") === "1") {
      window.history.replaceState({}, "", window.location.pathname);
      setTimeout(() => startManualListen(), 500);
    }
  }, [startManualListen]);

  // ── Electron global shortcut → trigger voice ─────────────────────────────
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (!electron) return;
    const cleanup = electron.onTriggerVoice(() => {
      startManualListen();
    });
    return () => { cleanup?.(); };
  }, [startManualListen]);

  // ── Push-to-talk ───────────────────────────────────────────────────────────
  // Hold the mic button, or the key chosen in Settings, to talk; let go to send.
  const pressVoiceRef = useRef(pressVoice);     pressVoiceRef.current = pressVoice;
  const releaseVoiceRef = useRef(releaseVoice); releaseVoiceRef.current = releaseVoice;
  const pushToTalk = useMemo(() => ({
    press: () => pressVoiceRef.current(),
    release: () => releaseVoiceRef.current(),
  }), []);
  const [pushToTalkKey, setPushToTalkKey] = useState<PushToTalkKey>("off");
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (!electron?.getSettings) return;
    const load = () => {
      electron.getSettings()
        .then((s: { pushToTalkKey?: string }) => setPushToTalkKey(parsePushToTalkKey(s?.pushToTalkKey)))
        .catch(() => {});
    };
    load();
    window.addEventListener("marven:settings-changed", load);
    return () => window.removeEventListener("marven:settings-changed", load);
  }, []);
  useEffect(() => {
    if (pushToTalkKey === "off" || !isSupported) return;
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (!isPushToTalkKey(e, pushToTalkKey)) return;
      e.preventDefault();
      if (e.repeat || held) return;
      held = true;
      pushToTalk.press();
    };
    const up = (e: KeyboardEvent) => {
      if (!isPushToTalkKey(e, pushToTalkKey)) return;
      e.preventDefault();
      if (!held) return;
      held = false;
      pushToTalk.release();
    };
    const blur = () => { if (held) { held = false; pushToTalk.release(); } };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
  }, [pushToTalkKey, isSupported, pushToTalk]);

  // ── Mini Me ────────────────────────────────────────────────────────────────
  // While Mini Me is on screen and listening for "Hey Marven", the main
  // window's wake listener stands down so the mic isn't used twice. It comes
  // back when Mini Me goes away.
  const wakeEnabledNowRef = useRef(wakeEnabled);
  wakeEnabledNowRef.current = wakeEnabled;
  const toggleWakeWordRef = useRef(toggleWakeWord);
  toggleWakeWordRef.current = toggleWakeWord;
  const restoreWakeRef = useRef(false);
  const companionListensRef = useRef(false);
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (!electron?.onCompanionVisibility) return;
    void electron.companionStatus?.().then((st: { visible: boolean; wakeWord: boolean }) => {
      companionListensRef.current = !!st?.visible && !!st?.wakeWord;
    });
    return electron.onCompanionVisibility(({ visible, wakeWord }: { visible: boolean; wakeWord: boolean }) => {
      const companionListens = visible && wakeWord;
      companionListensRef.current = companionListens;
      if (companionListens && wakeEnabledNowRef.current) {
        restoreWakeRef.current = true;
        toggleWakeWordRef.current();
      } else if (!companionListens && restoreWakeRef.current) {
        restoreWakeRef.current = false;
        if (!wakeEnabledNowRef.current) toggleWakeWordRef.current();
      }
    });
  }, []);

  // Turn "Hey Marven" back on at launch if it was left on, unless Mini Me
  // is listening (then the main window takes over once Mini Me goes away).
  useEffect(() => {
    if (!getWakeWordOn()) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    const companionListens: Promise<boolean> = electron?.companionStatus
      ? electron.companionStatus().then(
          (st: { visible?: boolean; wakeWord?: boolean }) => !!st?.visible && !!st?.wakeWord,
          () => false,
        )
      : Promise.resolve(false);
    let cancelled = false;
    void companionListens.then((miniMeListens) => {
      if (cancelled) return;
      if (miniMeListens) restoreWakeRef.current = true;
      else if (!wakeEnabledNowRef.current) toggleWakeWordRef.current();
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (!electron?.onCompanionOpenThread) return;
    type HandOff = { id?: unknown; messages?: unknown; mode?: unknown; workspaceRoot?: unknown; autostart?: unknown };
    type HandOffAck = { ok: true } | { ok: false; reason: "busy" | "invalid" };
    const openThread = (payload: HandOff | null): HandOffAck => {
      const raw = payload?.messages;
      if (!Array.isArray(raw)) return { ok: false, reason: "invalid" };
      const messages = raw.filter(
        (m): m is { role: "user" | "assistant"; content: string; id?: string } =>
          !!m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          (m.id === undefined || typeof m.id === "string"),
      );
      if (messages.length === 0) return { ok: false, reason: "invalid" };
      if (payload?.mode === "agent" && typeof payload.workspaceRoot === "string" && payload.workspaceRoot) {
        // A project Mini Me built (main checked the folder is in the projects
        // folder): continue it here, on that folder, with the thread so far.
        // Nothing is sent; the user carries on from the input. With
        // `autostart` (main allows it only on a fresh such folder) the request
        // is sent for them instead.
        const root = payload.workspaceRoot;
        const request = messages.find((m) => m.role === "user")?.content ?? "Mini Me";
        if (payload.autostart === true) {
          // Never interrupt a running Agent (switching conversations would
          // abort it), and one auto-started hand-off at a time: Mini Me offers
          // to build it himself instead.
          if (agentRunningRef.current || pendingAutostartRef.current) return { ok: false, reason: "busy" };
          // "Open in Marven" on a build request: a fresh Agent conversation on
          // the new folder, and the request sent as if the user pressed Send
          // once the switch has settled (see the autostart effect below).
          setWorkspaceTrusted(root, true);
          const agentConv: Conversation = { ...createConversationWithMode("New agent", "agent"), workspaceRoot: root };
          agentMessagesByConvRef.current.set(agentConv.id, []);
          queueAutostart({ convId: agentConv.id, root, prompt: request });
          // ...and once that run has finished and left an index.html, show it.
          queueSiteOpen({ convId: agentConv.id, root, gate: "run" });
          setConversations((prev) => [...prev, agentConv]);
          setActiveConversationId(agentConv.id);
          setAgentInput("");
          setAgentAttachments([]);
          return { ok: true };
        }
        // Back to the Agent conversation already on that folder (one per
        // project), adding the thread messages it doesn't have yet (by id); a
        // new conversation only if there's none. Never while the Agent runs:
        // switching conversations would abort it.
        if (agentRunningRef.current || pendingAutostartRef.current) return { ok: false, reason: "busy" };
        setWorkspaceTrusted(root, true);
        const incoming = messages.map(
          (m, i): AgentMessage => ({ id: m.id || `minime-${Date.now()}-${i}`, role: m.role, content: m.content }),
        );
        const existing = [...conversationsRef.current].reverse().find((c) => c.mode === "agent" && c.workspaceRoot === root);
        if (existing) {
          const have = agentMessagesByConvRef.current.get(existing.id) ?? [];
          const ids = new Set(have.map((m) => m.id));
          const merged = [...have, ...incoming.filter((m) => !ids.has(m.id))];
          agentMessagesByConvRef.current.set(existing.id, merged);
          if (lastAgentConvIdRef.current === existing.id) {
            // Already loaded (shown now, or the last Agent thread): update it in place.
            agentStreamLoadMessagesRef.current(merged);
          } else {
            // Show the site once the folder has loaded after the switch.
            queueSiteOpen({ convId: existing.id, root, gate: "files" });
          }
          setActiveConversationId(existing.id);
        } else {
          const agentConv: Conversation = { ...createConversationWithMode(request, "agent"), workspaceRoot: root };
          agentMessagesByConvRef.current.set(agentConv.id, incoming);
          // Show the finished site: once the folder has loaded, open its
          // index.html and the preview.
          queueSiteOpen({ convId: agentConv.id, root, gate: "files" });
          setConversations((prev) => [...prev, agentConv]);
          setActiveConversationId(agentConv.id);
        }
        setAgentInput("");
        setAgentAttachments([]);
        return { ok: true };
      }
      if (payload?.mode === "agent") {
        // An Agent hand-off: a fresh Agent conversation with the request in the input.
        // Not sent: the user reviews it and presses send, so the Agent's approvals still apply.
        const request = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
        const agentConv = createConversationWithMode("New agent", "agent");
        setConversations((prev) => [...prev, agentConv]);
        setActiveConversationId(agentConv.id);
        setAgentInput(request);
        setAgentAttachments([]);
        return { ok: true };
      }
      const firstUser = messages.find((m) => m.role === "user")?.content ?? "Mini Me";
      const conv: Conversation = {
        ...createConversation(firstUser),
        messages: messages.map((m) => createMessage(m.role, m.content)),
      };
      setConversations((prev) => [...prev, conv]);
      setActiveConversationId(conv.id);
      return { ok: true };
    };
    const offThread = electron.onCompanionOpenThread((payload: HandOff | null) => {
      const ack = openThread(payload);
      // Main waits for this before telling Mini Me the hand-off worked.
      if (typeof payload?.id === "string") electron.ackCompanionOpenThread?.({ id: payload.id, ...ack });
    });
    const offSettings = electron.onCompanionOpenSettings((payload: { page?: unknown } | null) => {
      const page = payload?.page;
      openSettingsPage({ page: page === "general" || page === "mini-me" ? page : "keys-ai" });
    });
    return () => {
      offThread?.();
      offSettings?.();
    };
  }, []);

  // ─── Open a built website (index.html + its preview) ──
  // "files": after the freshly switched-to folder has loaded (Mini Me hand-off
  // of a finished project). "run": after the Agent run on it has finished
  // (auto-started hand-off, the folder was empty). "now": immediately (the
  // "Preview site" button). One shot each: the ref is cleared as it fires.
  // Two phases because openFileTab / openPreviewTab both append to the tab
  // list they closed over: the preview is opened on the render after the file.
  type SiteOpen = {
    convId: string | null;
    root: string | null;
    gate: "files" | "run" | "now";
    filesAtQueue: WorkspaceFile[];
    ran: boolean;
    phase: "file" | "preview";
  };
  const pendingSiteRef = useRef<SiteOpen | null>(null);
  const [siteOpenTick, setSiteOpenTick] = useState(0);

  function queueSiteOpen(next: { convId: string | null; root: string | null; gate: SiteOpen["gate"] }) {
    pendingSiteRef.current = { ...next, filesAtQueue: workspaceFilesRef.current, ran: false, phase: "file" };
    setSiteOpenTick((n) => n + 1);
  }

  useEffect(() => {
    const p = pendingSiteRef.current;
    if (!p || !workspaceRoot || workspaceRoot !== p.root) return;
    if (activeMode !== "agent" || activeConversationId !== p.convId) return;
    if (p.phase === "preview") {
      pendingSiteRef.current = null;
      const entry = findSiteEntry(workspaceFiles);
      if (entry) openPreviewTab(workspacePreviewUrl(workspaceRoot, entry));
      return;
    }
    if (p.gate !== "now") {
      // Wait for the conversation switch to settle (it resets the tabs) and
      // for the folder's file list to be the freshly loaded one.
      if (lastAgentConvIdRef.current !== p.convId || workspaceFiles === p.filesAtQueue) return;
    }
    if (p.gate === "run") {
      if (agentStreamIsRunning) p.ran = true;
      if (!p.ran || agentStreamIsRunning) return;
    }
    if (!findSiteEntry(workspaceFiles)) {
      // A loaded folder without an index.html has nothing to show; only a
      // finished run may still produce one.
      if (p.gate !== "run") pendingSiteRef.current = null;
      return;
    }
    p.phase = "preview";
    openFileTab(findSiteEntry(workspaceFiles)!);
    setSiteOpenTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteOpenTick, workspaceFiles, workspaceRoot, agentStreamIsRunning, activeConversationId, activeMode]);

  // ─── Mini Me hand-off that starts by itself ("Open in Marven" on a build) ──
  // The request waits here until the new conversation has fully settled, then
  // goes out through the same send the Send button uses. useAgentStream's send
  // closes over the render's provider / workspace / conversation / safety
  // profile, and the conversation-switch effect re-opens the workspace
  // asynchronously (aborting any run), so sending from the IPC handler would
  // use the previous conversation's values.
  const pendingAutostartRef = useRef<(PendingAutostart & { prompt: string }) | null>(null);
  const [autostartCheck, setAutostartCheck] = useState(0);

  function queueAutostart(next: { convId: string; root: string; prompt: string }) {
    const pending = { ...next, activated: false, expiresAt: Date.now() + AUTOSTART_TIMEOUT_MS };
    pendingAutostartRef.current = pending;
    // If the folder never opens (or something keeps running), stop waiting and
    // leave the request in the input instead, like the plain Agent hand-off.
    // (The timer only re-runs the effect; autostartDecision sees the expiry.)
    setTimeout(() => {
      if (pendingAutostartRef.current === pending) setAutostartCheck((n) => n + 1);
    }, AUTOSTART_TIMEOUT_MS + 50);
  }

  useEffect(() => {
    const pending = pendingAutostartRef.current;
    if (!pending) return;
    const decision = autostartDecision({
      pending,
      now: Date.now(),
      activeConversationId,
      lastAgentConvId: lastAgentConvIdRef.current,
      mode: activeMode,
      workspaceRoot,
      workspaceTrusted: workspaceTrusted && isWorkspaceTrusted(pending.root),
      settingsLoaded: agentSettingsLoaded,
      running: agentStreamIsRunning,
      messageCount: agentStreamMessages.length,
    });
    if (activeConversationId === pending.convId) pending.activated = true;
    if (decision === "wait") return;
    // Cleared before anything else, so a re-run of this effect (StrictMode,
    // the re-renders the send itself causes) can never send it twice.
    pendingAutostartRef.current = null;
    if (decision === "fallback") {
      // Never over what the user has typed meanwhile.
      setAgentInput((current) => current || pending.prompt);
    } else if (decision === "send") {
      autoRenameConversation(pending.convId, pending.prompt);
      void agentStreamSend(pending.prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, activeMode, workspaceRoot, workspaceTrusted, agentSettingsLoaded, agentStreamIsRunning, agentStreamMessages.length, agentStreamSend, autostartCheck]);

  // Turning "Hey Marven" on while Mini Me is on screen and already listening for it
  // would open the mic twice, so say so instead. Turning it off always works.
  function requestToggleWakeWord() {
    if (!wakeEnabledNowRef.current && companionListensRef.current) {
      const convId = ensureActiveConversation("voice");
      addMessageToConversation(convId, createMessage("assistant", i18n.t("companion.wakeInMiniMe")));
      return;
    }
    // Remembered, so "Hey Marven" is still on after Marven restarts.
    setWakeWordOn(!wakeEnabledNowRef.current);
    toggleWakeWord();
  }

  function toggleSpeech() {
    const next = !speechEnabledRef.current;
    speechEnabledRef.current = next;
    setSpeechEnabled(next);
    if (!next) {
      speechRunRef.current += 1;
      stopSpeaking();
      setIsSpeakingNow(false);
      resumeWakeWord();
    }
  }

  function speakReply(text: string) {
    if (!speechEnabledRef.current) return;
    const speechRun = ++speechRunRef.current;
    // Pause the wake listener while we speak — otherwise the mic picks up our
    // own TTS audio, transcribes it, and re-triggers wake every few seconds.
    // We resume in the onEnd callback below.
    pauseVoiceCapture();
    setIsSpeakingNow(true);
    // If the system prompt is in Arabic OR mentions "arabic", force Arabic
    // voice even when the response text itself looks English.
    const sp = getSystemPrompt().trim();
    const forceLang: "ar" | undefined =
      sp && (/[؀-ۿ]/.test(sp) || /\barab(ic)?\b/i.test(sp)) ? "ar" : undefined;
    void speak(text, () => {
      if (speechRun !== speechRunRef.current) return;
      setIsSpeakingNow(false);
      resumeWakeWord();
    }, forceLang ? { forceLang } : undefined);
  }

  // ─── Profile save handler ──────────────────────────────────────────────────
  function handleProfileSave(name: string) {
    const profile: UserProfile = { name };
    saveProfile(profile);
    setUserProfile(profile);
    try { sessionStorage.setItem("marven_greeted", "1"); } catch { /* best effort */ }
    hasGreetedRef.current = true;
    const tod = getGreeting();
    const convId = ensureActiveConversation("greeting");
    addMessageToConversation(convId, createMessage("assistant", greetingLine(tod, name)));
    speakReply(`${tod}, ${name}.`);
  }

  // ─── Core send logic ───────────────────────────────────────────────────────
  async function sendMessage(text: string, opts?: ChatSendOptions) {
    if (!text || isLoading) return;
    setInput("");

    if (activeMode === "agent") {
      if (!agentStreamIsRunning) {
        await agentStreamSend(text);
      }
      return;
    }

    const convId = ensureActiveConversation(text);
    if (chatSendsRef.current.has(convId)) return;

    // Every chat path runs inside this try/finally so an unexpected throw can
    // never leave the input disabled.
    const controller = new AbortController();
    chatSendsRef.current.set(convId, controller);
    setLoadingConvIds((prev) => new Set(prev).add(convId));
    try {
      await sendChatMessage(convId, text, controller.signal, opts);
    } finally {
      if (chatSendsRef.current.get(convId) === controller) chatSendsRef.current.delete(convId);
      setLoadingConvIds((prev) => {
        const next = new Set(prev);
        next.delete(convId);
        return next;
      });
    }
  }

  /** Stop the reply streaming into the active conversation, keeping what arrived. */
  function handleStopChat() {
    if (!activeConversationId) return;
    chatSendsRef.current.get(activeConversationId)?.abort();
  }

  async function sendChatMessage(
    convId: string,
    text: string,
    signal: AbortSignal,
    opts?: ChatSendOptions,
  ) {
    // When the user has set a custom system prompt, ALL of the hardcoded
    // shortcut replies (weather/time/date/open-app/search/memory) are
    // disabled. Those paths return English literals that bypass the LLM and
    // therefore ignore the system prompt — which makes "answer only in
    // Arabic" silently break for voice queries like "what time is it".
    // Routing through the LLM is slightly slower but preserves the user's
    // language/persona preference.
    const customSystemPrompt = getSystemPrompt().trim();
    const useShortcuts = !customSystemPrompt;

    // History source for API calls. Callers that truncate the thread first
    // (edit / retry) pass the already-truncated messages explicitly — the
    // upsertConversation state update hasn't re-rendered into `messages` yet.
    const threadSource = opts?.messagesOverride ?? messages;

    // 0. Memory detection (before everything else)
    const memoryStr = useShortcuts ? parseRememberCommand(text) : null;
    if (memoryStr) {
      const memoryScope = "global";
      try {
        const res = await fetch("/api/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: memoryStr,
            scope: memoryScope,
            workspaceRoot,
            conversationId: activeConversationId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.scopes) {
          setMemories((prev) => ({
            ...prev,
            global: Array.isArray(data.scopes.global) ? data.scopes.global : prev.global,
            project: Array.isArray(data.scopes.project) ? data.scopes.project : prev.project,
            conversation: Array.isArray(data.scopes.conversation) ? data.scopes.conversation : prev.conversation,
          }));
        }
        // "Remembered: …" toast with Undo / Manage (MemoryToast).
        if (res.ok && typeof data?.entry?.id === "string") {
          dispatchMemorySaved({
            scope: memoryScope,
            text: typeof data.entry.text === "string" ? data.entry.text : memoryStr,
            id: data.entry.id,
            workspaceRoot,
            conversationId: activeConversationId,
          });
        }
      } catch {
        // non-fatal; still continue with the acknowledgement
      }
      addMessageToConversation(convId, createMessage("user", text), { provider, model: selectedModel });
      const reply = `Got it. I'll remember that ${memoryStr} in ${memoryScope} memory.`;
      addMessageToConversation(convId, createMessage("assistant", reply));
      speakReply(reply);
      return;
    }

    // 0b. Weather detection
    if (useShortcuts && WEATHER_RE.test(text)) {
      addMessageToConversation(convId, createMessage("user", text), { provider, model: selectedModel });
      if (weather) {
        const reply = `It's currently ${weather.temp}°${weather.unit ?? "C"} and ${weather.description.toLowerCase()} in ${weather.city}.`;
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
      } else {
        const reply = "I don't have weather data available right now.";
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
      }
      return;
    }

    // 0c. Screen awareness detection
    if (useShortcuts && SCREEN_RE.test(text)) {
      addMessageToConversation(convId, createMessage("user", text), { provider, model: selectedModel });
      const streamingMsg = createMessage("assistant", "Analyzing your screen...", false);
      addMessageToConversation(convId, streamingMsg);
      try {
        const res = await fetch("/api/vision", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: text }),
        });
        const data = await res.json();
        const reply = data.reply ?? data.error ?? "Could not analyze screen.";
        updateLastAssistantMessage(convId, (msg) => ({ ...msg, content: reply, isStreaming: false }));
        speakReply(reply);
      } catch {
        updateLastAssistantMessage(convId, (msg) => ({ ...msg, content: "Could not analyze screen.", isStreaming: false }));
      }
      return;
    }

    // 1. Clipboard actions (client-side, before API)
    const clipAction = detectClipboardAction(text);
    if (clipAction) {
      try {
        const clipContent = await navigator.clipboard.readText();
        text = clipboardPrompt(clipAction, clipContent);
      } catch {
        // Clipboard read failed — proceed with original text
      }
    }

    // 2. Timer detection (client-side)
    const timerParsed = parseTimer(text);
    if (timerParsed) {
      const userMsg = createMessage("user", text);
      addMessageToConversation(convId, userMsg, { provider, model: selectedModel });

      const confirmMsg = createMessage("assistant", `Timer set for ${timerParsed.label}.`);
      addMessageToConversation(convId, confirmMsg);
      speakReply(confirmMsg.content);

      // Request notification permission if needed. Not awaited: the prompt can
      // sit open indefinitely and the send shouldn't stay "loading" meanwhile.
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission().catch(() => {});
      }

      setTimeout(() => {
        notifyUser("Marven", `Timer complete! (${timerParsed.label})`);
        const doneMsg = createMessage("assistant", `Timer complete! (${timerParsed.label})`);
        addMessageToConversation(convId, doneMsg);
        speakReply(doneMsg.content);
      }, timerParsed.ms);

      return;
    }

    // 3. Command detection (client-side shortcuts checked first). Skipped
    // entirely when a custom system prompt is set so the model can respond
    // in the user's preferred language / persona.
    const command = useShortcuts
      ? parseCommand(text, customShortcuts)
      : ({ type: null, payload: "" } as const);

    autoRenameConversation(convId, text);

    // The model that answers this turn. "Retry with…" overrides it for one
    // reply only; the selected chat model (and the conversation's) stay put.
    const replyProvider = opts?.modelOverride?.provider ?? provider;
    const replyModel = opts?.modelOverride?.model ?? selectedModel;
    // Edit / retry resend the original turn's files, not whatever is staged.
    const turnDocs = opts?.docs ?? chatDocs;
    const turnAttachments = opts?.attachments ?? chatAttachments;

    // Build prompt with doc text appended (for API), but display original input
    const promptWithDocs =
      turnDocs.length > 0
        ? `${text}\n\n${turnDocs
            .map((d) => `---\n[Document: ${d.name}]\n${d.text}\n---`)
            .join("\n\n")}`
        : text;

    const userMsg = createMessage("user", text);
    if (turnAttachments.length > 0) {
      userMsg.attachments = [...turnAttachments];
      if (!opts?.attachments) setChatAttachments([]);
    }
    if (turnDocs.length > 0) {
      userMsg.docs = [...turnDocs];
      if (!opts?.docs) setChatDocs([]);
    }
    addMessageToConversation(convId, userMsg, { provider, model: selectedModel });

    if (command.type !== null) {
      // ── Client-side commands (no server needed) ──────────────────────────
      if (command.type === "open-website") {
        openUrl(command.payload);
        const name = (() => {
          try { return new URL(command.payload).hostname.replace(/^www\./, ""); }
          catch { return command.payload; }
        })();
        const reply = `Opening ${name}.`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "google-search") {
        const encoded = encodeURIComponent(command.payload);
        openUrl(`https://www.google.com/search?q=${encoded}`);
        const reply = `Searching Google for "${command.payload}".`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "get-time") {
        const reply = `The current time is ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "get-date") {
        const reply = `Today is ${new Date().toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" })}.`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "open-app") {
        const appName = command.payload;
        try {
          await fetch("/api/system", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "open-app", payload: appName }),
          });
        } catch { /* ignore — app may still open */ }
        const reply = `Opening ${appName}.`;
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
        return;
      }

      // ── Server-side commands (macOS system calls) ────────────────────────
      try {
        const historyMsgs = [...threadSource, { ...userMsg, content: promptWithDocs }];
        const history = buildHistory(historyMsgs);
        const body: ChatRequest = {
          messages: history,
          model: replyModel,
          provider: replyProvider,
          systemPrompt: (() => {
            const base = buildSystemPrompt(userProfile?.name ?? null, memories);
            const extra = getSystemPrompt().trim();
            return extra ? `${base}\n\n---\n\nAdditional instructions:\n${extra}` : base;
          })(),
          allowCommands: useShortcuts,
          commandText: text,
        };
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        });
        const data = await readChatReply(res);
        const assistantMsg = { ...createMessage("assistant", data.reply), provider: replyProvider, model: replyModel };
        addMessageToConversation(convId, assistantMsg);
        speakReply(data.reply);

        // Auto-copy fixed grammar result
        if (clipAction === "fix-grammar") {
          await navigator.clipboard.writeText(data.reply).catch(() => {});
        }
      } catch (error) {
        if (signal.aborted) return; // stopped by the user
        console.error("[Marven] chat request failed:", error);
        const err = createMessage("assistant", chatErrorMessage(error));
        addMessageToConversation(convId, err);
      }
      return;
    }

    // 4. AI response (streamed for every provider; JSON for errors the route
    // catches before streaming starts, e.g. a missing API key)
    let streamingMsgId: string | null = null;
    try {
      const history = buildHistory([...threadSource, { ...userMsg, content: promptWithDocs }]);
      const body: ChatRequest = {
        messages: history,
        model: replyModel,
        provider: replyProvider,
        systemPrompt: (() => {
          const base = buildSystemPrompt(userProfile?.name ?? null, memories);
          const extra = getSystemPrompt().trim();
          // User-supplied instructions go FIRST and are repeated at the END for
          // weaker models — small LLMs anchor on the start and end of context.
          return extra
            ? `### PRIORITY INSTRUCTIONS (always follow these):\n${extra}\n\n---\n\n${base}\n\n---\n\nREMINDER: ${extra}`
            : base;
        })(),
        allowCommands: useShortcuts,
        commandText: text,
      };

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });

      const contentType = res.headers.get("content-type") ?? "";

      if (contentType.includes("text/plain")) {
        // ── Streaming response ──
        const streamingMsg = { ...createMessage("assistant", "", true), provider: replyProvider, model: replyModel };
        addMessageToConversation(convId, streamingMsg);
        streamingMsgId = streamingMsg.id;

        const reader = res.body?.getReader();
        if (!reader) throw new ChatStreamInterruptedError();

        const dec = new TextDecoder();
        let raw = "";
        let shownText = "";
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            raw += dec.decode(value, { stream: true });
            const { text: partial } = parseChatStream(raw);
            if (partial !== shownText) {
              shownText = partial;
              updateMessageContent(convId, streamingMsg.id, partial);
            }
          }
        } catch (readErr) {
          if (signal.aborted) throw readErr; // Stop — handled below
          // The 200 had already arrived, so this is a dropped connection
          // mid-reply, not "couldn't reach the server".
          throw new ChatStreamInterruptedError(readErr);
        }
        raw += dec.decode();

        const { text: fullText, usage, error: streamError } = parseChatStream(raw, true);
        finalizeStreamingMessage(convId, streamingMsg.id, fullText);
        streamingMsgId = null;

        if (usage) {
          addChatTokens(convId, {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens,
            source: "actual",
          });
        }

        if (streamError) {
          // The provider failed after the response started; any partial reply
          // stays above, the explanation goes in its own message.
          const errMsg = providerErrorMessage(streamError);
          addMessageToConversation(convId, createMessage("assistant", errMsg));
          speakReply(errMsg);
          return;
        }

        // Auto-copy fixed grammar
        if (clipAction === "fix-grammar" && fullText) {
          await navigator.clipboard.writeText(fullText).catch(() => {});
        }

        speakReply(fullText);
      } else {
        // ── JSON response (route errors before streaming, e.g. missing key) ──
        const data = await readChatReply(res);
        const assistantMsg = { ...createMessage("assistant", data.reply), provider: replyProvider, model: replyModel };
        addMessageToConversation(convId, assistantMsg);
        addChatTokens(convId, data.usage ? { ...data.usage, source: "actual" } : undefined);

        if (clipAction === "fix-grammar") {
          await navigator.clipboard.writeText(data.reply).catch(() => {});
        }
        speakReply(data.reply);
      }
    } catch (error) {
      // Keep whatever had streamed in (or drop the empty bubble), no spinner.
      if (streamingMsgId) finalizeStreamingMessage(convId, streamingMsgId);
      if (signal.aborted) return; // stopped by the user — not an error
      console.error("[Marven] chat request failed:", error);
      const errMsg = chatErrorMessage(error);
      const err = createMessage("assistant", errMsg);
      addMessageToConversation(convId, err);
      speakReply(errMsg);
    }
  }

  // ── Voice command ref ──────────────────────────────────────────────────────
  sendVoiceCommandRef.current = (text: string) => {
    if (!text) return;
    // "Hey Marven, stop" while busy stops the run (it used to be dropped).
    const busy = activeMode === "agent" ? agentStreamIsRunning : isLoading;
    if (busy && isStopCommand(text)) {
      markVoiceCommand(text);
      if (activeMode === "agent") agentStreamStop();
      else handleStopChat();
      return;
    }
    if (activeMode === "agent" && !agentStreamIsRunning) {
      markVoiceCommand(text);
      agentStreamSend(text);
    } else if (activeMode === "chat" && !isLoading) {
      markVoiceCommand(text);
      sendMessage(text);
    }
  };

  // ─── Conversation management ───────────────────────────────────────────────
  function handleNewChat() {
    const conv = createConversation("New chat");
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
  }

  function handleNewAgent() {
    const conv = createConversationWithMode("New agent", "agent");
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
  }

  function handleSelectConversation(id: string) {
    setActiveConversationId(id);
    const conv = conversations.find((c) => c.id === id);
    if (conv?.provider) {
      // Restore provider + model into the bucket matching the conv's mode
      // so the other mode's picks stay untouched.
      const providerSetter = conv.mode === "agent" ? setAgentProvider : setChatProvider;
      providerSetter(conv.provider);
      if (conv.model) {
        const modelSetter = conv.mode === "agent" ? setAgentModelByProvider : setChatModelByProvider;
        modelSetter((prev) => ({ ...prev, [conv.provider!]: conv.model! }));
      }
    }
  }

  function handleDeleteConversation(id: string) {
    chatSendsRef.current.get(id)?.abort();
    // If the agent stream's thread belongs to this conversation, stop it and
    // drop ownership so the owner-keyed save/persist effects can't write the
    // deleted conversation back.
    if (lastAgentConvIdRef.current === id) {
      agentStreamStop();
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
    if (activeConversationId === id) {
      setActiveConversationId(nextConversationAfterDelete(conversations, id));
    }
  }

  function handlePinConversation(id: string, pinned: boolean) {
    upsertConversation(id, (conv) => ({ ...conv, pinned }));
  }

  function handleRenameConversation(id: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return; // an empty name keeps the old one
    upsertConversation(id, (conv) => ({ ...conv, name: trimmed }));
  }

  const handleCreateFolder = useCallback(() => {
    const folder = createConversationFolder("New folder");
    setFolders((prev) => {
      const next = [...prev, folder];
      saveConversationFolders(next);
      return next;
    });
  }, []);

  const handleRenameFolder = useCallback((id: string, name: string) => {
    setFolders((prev) => {
      const next = prev.map((f) => (f.id === id ? { ...f, name: name.trim() || f.name } : f));
      saveConversationFolders(next);
      return next;
    });
  }, []);

  const handleDeleteFolder = useCallback((id: string) => {
    // Remove folderId from conversations belonging to this folder
    setConversations((prev) => {
      const next = prev.map((c) => (c.folderId === id ? { ...c, folderId: null } : c));
      saveConversations(next);
      return next;
    });
    setFolders((prev) => {
      const next = prev.filter((f) => f.id !== id);
      saveConversationFolders(next);
      return next;
    });
  }, []);

  const handleMoveConversation = useCallback((convId: string, folderId: string | null) => {
    setConversations((prev) => {
      const next = prev.map((c) => (c.id === convId ? { ...c, folderId } : c));
      saveConversations(next);
      return next;
    });
  }, []);

  const handlePlanModeChange = useCallback((v: boolean) => {
    setPlanMode(v);
    setPlanModeState(v);
  }, []);

  function handleSaveShortcuts(shortcuts: CustomShortcut[]) {
    setCustomShortcuts(shortcuts);
    saveCustomShortcuts(shortcuts);
  }

  function handleSaveMCPServers(servers: MCPServer[]) {
    setMcpServers(servers);
    localStorage.setItem("marven_mcp_servers", JSON.stringify(servers));
  }

  function handleSavePromptTemplates(templates: PromptTemplate[]) {
    setPromptTemplates(templates);
    localStorage.setItem("marven_prompt_templates", JSON.stringify(templates));
  }

  function handleClearChat() {
    if (!activeConversationId) return;
    upsertConversation(activeConversationId, (conv) => ({
      ...conv,
      messages: [],
      tokenUsage: zeroUsage("actual"),
      updatedAt: new Date().toISOString(),
    }));
    setChatTokenUsage(zeroUsage("actual"));
  }

  /**
   * Resend the user message at `userIndex` (edited text for an edit, the same
   * text for a retry) as a new version: the old branch is kept on the message
   * and can be switched back to.
   */
  async function resendAsNewVersion(userIndex: number, text: string, opts?: Pick<ChatSendOptions, "modelOverride">) {
    if (!activeConversationId || !activeConversation) return;
    const convId = activeConversationId;
    const original = activeConversation.messages[userIndex];
    if (!original || original.role !== "user") return;
    const pending = beginNewVersion(activeConversation.messages, userIndex);
    // Snapshot the truncated thread BEFORE the upsert — sendMessage below
    // would otherwise still see the pre-truncation render's `messages`.
    const truncated = activeConversation.messages.slice(0, userIndex);
    if (pending) pendingVersionsRef.current.set(convId, pending);
    upsertConversation(convId, (c) => {
      const curIdx = c.messages.findIndex((m) => m.id === original.id);
      if (curIdx === -1) return c;
      // Cut back to before the message; its branch lives on in `pending`.
      return {
        ...c,
        messages: c.messages.slice(0, curIdx),
        tokenUsage: zeroUsage("actual"),
        updatedAt: new Date().toISOString(),
      };
    });
    try {
      // sendMessage adds the user message fresh (as the new version) and gets the reply
      await sendMessage(text, {
        messagesOverride: truncated,
        attachments: original.attachments ?? [],
        docs: original.docs ?? [],
        ...opts,
      });
    } finally {
      if (pending) {
        pendingVersionsRef.current.delete(convId);
        // If the send bailed before adding the message, restore the old branch.
        upsertConversation(convId, (c) => {
          const messages = settlePendingVersion(c.messages, pending);
          return messages === c.messages ? c : { ...c, messages, updatedAt: new Date().toISOString() };
        });
      }
    }
  }

  async function handleEditMessage(messageId: string, newContent: string) {
    if (!activeConversationId || isLoading || !activeConversation) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    await resendAsNewVersion(idx, newContent);
  }

  async function handleEditAgentUserMessage(messageId: string, newContent: string) {
    if (!activeConversationId || agentStreamIsRunning) return;
    const idx = agentStreamMessages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    const msg = agentStreamMessages[idx];
    if (msg.role !== "user") return;
    const trimmed = newContent.trim();
    if (!trimmed) return;
    const attachments = msg.attachments ?? [];
    const nextMessages = agentStreamMessages.slice(0, idx);
    agentMessagesByConvRef.current.set(activeConversationId, nextMessages);
    agentUsageByConvRef.current.set(activeConversationId, zeroUsage("estimated"));
    agentStreamLoadMessages(nextMessages);
    setAgentTokenUsage(zeroUsage("estimated"));
    // Pass the truncated thread explicitly — the load above hasn't rendered
    // yet, so send must not build (or condense) the turn from the old thread.
    await agentStreamSend(trimmed, { attachments, baseMessages: nextMessages });
  }

  /** Regenerate a reply — with the selected model, or another one for this reply only. */
  async function handleRetryMessage(messageId: string, override?: { provider: AIProvider; model: string }) {
    if (!activeConversationId || isLoading || !activeConversation) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    // The user message this reply answers
    const userIdx = userIndexBefore(activeConversation.messages, idx);
    if (userIdx === -1) return;
    const userContent = activeConversation.messages[userIdx].content;
    if (!userContent) return;
    await resendAsNewVersion(userIdx, userContent, override ? { modelOverride: override } : undefined);
  }

  /** Show another version of an edited / retried message. */
  function handleSwitchVersion(userMessageId: string, target: number) {
    if (!activeConversationId || isLoading) return;
    upsertConversation(activeConversationId, (c) => {
      const messages = switchVersion(c.messages, userMessageId, target);
      return messages === c.messages ? c : { ...c, messages, updatedAt: new Date().toISOString() };
    });
  }

  /** Start a new chat holding the visible thread up to and including `messageId`. */
  function handleBranchFromMessage(messageId: string) {
    if (!activeConversation || activeConversation.mode === "agent") return;
    const thread = branchThread(activeConversation.messages, messageId, () => createMessage("user", "").id);
    if (!thread) return;
    const base = createConversation(activeConversation.name);
    const conv: Conversation = {
      ...base,
      name: i18n.t("versions.branchName", { name: activeConversation.name || i18n.t("sidebar.untitled") }),
      messages: thread,
      provider: activeConversation.provider,
      model: activeConversation.model,
      systemPrompt: activeConversation.systemPrompt,
      folderId: activeConversation.folderId ?? null,
    };
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
  }

  async function handleSlashCommand(cmd: string) {
    switch (cmd) {
      case "/clear":
        handleClearChat();
        break;
      case "/new":
        handleNewChat();
        break;
      case "/help": {
        const helpConvId = ensureActiveConversation("help");
        const helpContent = `## Marven — Quick Reference\n\n**Slash Commands** *(type \`/\` in the input)*\n- \`/clear\` — Clear the current chat\n- \`/new\` — Start a new conversation\n- \`/shortcuts\` — Open shortcuts manager\n- \`/help\` — Show this reference\n- \`/voice\` — Toggle "Hey Marven" wake word\n- \`/speech\` — Toggle text-to-speech\n- \`/briefing\` — Morning briefing\n\n**Agent Workspace**\n- Use **New agent** in the sidebar for file-aware editing.\n- Ask for concrete changes like “add a settings panel” or “refactor this component and update styles.”\n- Open any file on the right to inspect or manually edit it.\n\n**Natural Language Commands**\n- *Time & date:* "what's the time", "what's the date"\n- *Web:* "open youtube", "open github", "open [any site]"\n- *Apps:* "open Chrome", "open Terminal", "open Spotify"\n- *Search:* "search Google for [query]"\n- *System:* "take a screenshot", "lock the screen", "open my downloads"\n- *Clipboard:* "what's in my clipboard", "summarize clipboard", "fix my grammar"\n- *Timers:* "set a timer for 5 minutes", "timer 30 seconds"\n- *Volume:* "volume up", "volume down", "mute", "set volume to 50"\n- *Media:* "play", "next", "previous", "what's playing"\n- *Memory:* "remember that I prefer dark mode"\n- *Screen:* "what's on my screen"`;
        addMessageToConversation(helpConvId, createMessage("assistant", helpContent));
        break;
      }
      case "/voice":
        requestToggleWakeWord();
        break;
      case "/speech":
        toggleSpeech();
        break;
      case "/briefing": {
        const convId = ensureActiveConversation("briefing");
        const tod = getGreeting();
        const name = userProfile?.name;

        // Fetch news
        let newsText = "";
        try {
          const newsRes = await fetch("/api/news");
          const newsData = await newsRes.json();
          if (newsData.headlines?.length > 0) {
            newsText = "\n\n**Top Headlines**\n" + (newsData.headlines as string[]).slice(0, 3).map((h) => `- ${h}`).join("\n");
          }
        } catch { /* skip news if unavailable */ }

        const weatherText = weather ? `\n\n**Weather** — ${weather.temp}°C, ${weather.description} in ${weather.city}.` : "";
        const timeText = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

        const briefingContent = `${tod}${name ? `, ${name}` : ""}. It's ${timeText}.${weatherText}${newsText}`;

        addMessageToConversation(convId, createMessage("assistant", briefingContent));
        speakReply(briefingContent.replace(/\*\*/g, "").replace(/^- /gm, ""));
        break;
      }
    }
  }

  function handleModelSelect(nextProvider: AIProvider, model: string) {
    // Provider and model change together, into the active mode's buckets only
    // — chat and agent are independent so picking a fast chat model doesn't
    // pin the agent to it. (Setting them in two calls filed the model under
    // the previous provider, read from a stale closure.)
    if (activeMode === "agent") {
      setAgentProvider(nextProvider);
      setAgentModelByProvider((prev) => ({ ...prev, [nextProvider]: model }));
    } else {
      setChatProvider(nextProvider);
      setChatModelByProvider((prev) => ({ ...prev, [nextProvider]: model }));
    }
  }

  async function handleDiskConflictReload() {
    const key = diskConflictPath;
    if (!key || !workspaceRoot) {
      setDiskConflictPath(null);
      return;
    }
    const rel = toRelativePath(key, workspaceRoot) || key;
    ignoreWorkspaceEventsRef.current.add(rel);
    setTimeout(() => {
      ignoreWorkspaceEventsRef.current.delete(rel);
    }, 1200);
    const { ok, data } = await readWorkspaceFile(rel, workspaceRoot);
    if (ok && typeof data?.content === "string") {
      setFileBuffers((prev) => {
        const next = new Map(prev);
        for (const k of prev.keys()) {
          if (k === key || k === rel || k.endsWith("/" + rel) || toRelativePath(k, workspaceRoot) === rel) {
            next.set(k, { content: data.content, dirty: false, loading: false });
          }
        }
        return next;
      });
    }
    setDiskConflictPath(null);
  }

  function handleDiskConflictKeep() {
    const key = diskConflictPath;
    if (key && workspaceRoot) {
      const rel = toRelativePath(key, workspaceRoot) || key;
      ignoreWorkspaceEventsRef.current.add(rel);
      setTimeout(() => ignoreWorkspaceEventsRef.current.delete(rel), 1000);
    }
    setDiskConflictPath(null);
  }

  // userProfile is undefined during SSR/initial hydration — wait for it
  const profileLoaded = userProfile !== undefined;

  return (
    <PushToTalkContext.Provider value={pushToTalk}>
      {storageWarning && (
        <div
          role="alert"
          style={{
            position: "fixed",
            bottom: 16,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 9999,
            maxWidth: 520,
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            padding: "10px 14px",
            borderRadius: 8,
            fontSize: 13,
            lineHeight: 1.4,
            background: "var(--m-surface-raised, #2a2a2a)",
            color: "var(--m-text, #eee)",
            border: "1px solid var(--m-border, #444)",
            boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
          }}
        >
          <span>{storageWarning}</span>
          <button
            onClick={() => setStorageWarning(null)}
            aria-label="Dismiss storage warning"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--m-text-muted, #aaa)",
              cursor: "pointer",
              fontSize: 16,
              lineHeight: 1,
              padding: 0,
            }}
          >
            ×
          </button>
        </div>
      )}
      <ChatLayout
        mode={activeMode}
        messages={messages}
        conversations={conversations}
        activeConversationId={activeConversationId}
        isLoading={isLoading}
        input={input}
        provider={provider}
        models={models}
        selectedModel={selectedModel}
        modelsLoading={modelsLoading}
        modelsError={modelsError}
        wakeEnabled={wakeEnabled}
        voiceError={voiceError}
        lastHeard={lastHeard}
        isVoiceSupported={isSupported}
        voiceState={voiceState}
        speechEnabled={speechEnabled}
        sttProvider={sttProvider}
        ttsProvider={ttsProvider}
        isSpeakingNow={isSpeakingNow}
        tokenUsage={currentTokenUsage}
        customShortcuts={customShortcuts}
        agentFiles={workspaceFiles}
        workspaceRoot={workspaceRoot}
        selectedAgentFilePath={selectedAgentFilePath}
        selectedAgentFileContent={selectedAgentFileContent}
        selectedAgentFileError={selectedAgentFileError}
        isAgentFileLoading={isAgentFileLoading}
        isAgentFileDirty={isAgentFileDirty}
        agentMessages={agentStreamMessages}
        agentInput={agentInput}
        isAgentRunning={agentStreamIsRunning}
        agentError={agentStreamError}
        agentTerminalOutput={agentTerminalOutput}
        liveTerminalOutput={liveTerminalOutput}
        checkpoints={checkpoints}
        onApproveToolCall={approve}
        recentWorkspaces={recentWorkspaces}
        onSelectRecent={openWorkspaceFolder}
        appVersion={packageJson.version}
        userName={userProfile?.name}
        userAvatar={userProfile?.avatar}
        onAgentInputChange={setAgentInput}
        onAgentSend={(opts) => { agentStreamSend(agentInput, { attachments: agentAttachments, mentions: opts?.mentions }); setAgentInput(""); setAgentAttachments([]); }}
        onAgentRunPrompt={(prompt) => {
          const text = prompt.trim();
          if (!text || agentStreamIsRunning) return;
          setAgentInput("");
          setAgentAttachments([]);
          void agentStreamSend(text);
        }}
        onAgentStop={agentStreamStop}
        onAgentSlashCommand={(cmd) => {
          switch (cmd) {
            case "/clear":
              agentStreamClearMessages();
              if (activeConversationId) {
                agentUsageByConvRef.current.set(activeConversationId, zeroUsage("estimated"));
                setAgentTokenUsage(zeroUsage("estimated"));
              }
              break;
            case "/refresh":
              loadWorkspaceFiles().catch(() => {});
              break;
            case "/help":
              agentStreamInjectAssistantMessage(
                "**Agent Commands**\n\n- `/clear` — clear this conversation\n- `/refresh` — reload the workspace file list\n- `/help` — show this message\n\nType a task like *\"add a dark mode toggle\"* or *\"refactor the auth module\"* and the agent will use tools to read, write, and run commands in your workspace."
              );
              break;
          }
        }}
        onOpenFolder={handleOpenFolder}
        onInputChange={setInput}
        onSend={() => sendMessage(input.trim())}
        onStop={handleStopChat}
        onVoiceClick={startManualListen}
        onAgentVoiceClick={startManualListen}
        agentPlanMode={planMode}
        onAgentPlanModeChange={handlePlanModeChange}
        liteAgentMode={liteAgentMode}
        workspaceTrusted={workspaceTrusted}
        onWorkspaceTrustChange={(trusted) => {
          if (!workspaceRoot) return;
          setWorkspaceTrusted(workspaceRoot, trusted);
          setWorkspaceTrustedState(trusted);
        }}
        onModelSelect={handleModelSelect}
        onToggleWakeWord={requestToggleWakeWord}
        onToggleSpeech={toggleSpeech}
        onNewChat={handleNewChat}
        onNewAgent={handleNewAgent}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
        onPinConversation={handlePinConversation}
        onRenameConversation={handleRenameConversation}
        onEditMessage={handleEditMessage}
        onRetryMessage={handleRetryMessage}
        onSwitchVersion={handleSwitchVersion}
        onBranchFromMessage={handleBranchFromMessage}
        onSaveShortcuts={handleSaveShortcuts}
        promptTemplates={promptTemplates}
        mcpServers={mcpServers}
        onSaveTemplates={handleSavePromptTemplates}
        onSaveMCPServers={handleSaveMCPServers}
        chatAttachments={chatAttachments}
        onAttachmentsChange={setChatAttachments}
        chatDocs={chatDocs}
        onChatDocsChange={setChatDocs}
        agentAttachments={agentAttachments}
        onAgentAttachmentsChange={setAgentAttachments}
        onSlashCommand={handleSlashCommand}
        onSelectAgentFile={(path) => {
          openFileTab(path);
        }}
        onAgentFileContentChange={(value) => {
          if (!activeFilePath) return;
          setFileBuffers((prev) => {
            const next = new Map(prev);
            const existing = next.get(activeFilePath) ?? { content: "", dirty: false, loading: false };
            next.set(activeFilePath, { content: value, dirty: true, loading: existing.loading });
            return next;
          });
        }}
        onSaveAgentFile={() => {
          saveAgentFile().catch(() => {});
        }}
        onCloseAgentFile={() => {
          if (activeTabIndex >= 0) closeTab(activeTabIndex);
        }}
        onRefreshAgentFiles={() => {
          loadWorkspaceFiles().catch(() => {});
        }}
        openTabs={openTabs}
        activeTabIndex={activeTabIndex}
        fileBuffers={fileBuffers}
        onApplyWorkspaceEdit={handleApplyWorkspaceEdit}
        inlineCompletions={inlineCompletionSettings}
        onSelectTab={setActiveTabIndex}
        onCloseTab={closeTab}
        onReorderTabs={reorderTabs}
        onOpenSettings={openSettingsTab}
        onOpenPreviewTab={openPreviewTab}
        onPreviewSite={() => queueSiteOpen({ convId: activeConversationId, root: workspaceRoot, gate: "now" })}
        onOpenRestTab={openRestTab}
        conversationId={activeConversationId}
        folders={folders}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
        onMoveConversation={handleMoveConversation}
        onAgentEditorScroll={updateActiveTabScroll}
        onEditAgentUserMessage={handleEditAgentUserMessage}
      />
      {diskConflictPath && (
        <DiskConflictModal
          path={diskConflictPath}
          onReloadDisk={() => void handleDiskConflictReload()}
          onKeepLocal={handleDiskConflictKeep}
        />
      )}
      {profileLoaded && userProfile === null && (
        <SetupModal onSave={handleProfileSave} />
      )}
      <WhatsNewCard />
      <GlobalPanels />
      {folderInputVisible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="w-[480px] rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-2xl">
            <p className="mb-3 text-[12px] text-[var(--m-text-muted)]">Enter the full folder path to open as workspace:</p>
            <input
              autoFocus
              type="text"
              value={folderInputValue}
              onChange={(e) => setFolderInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleFolderInputSubmit();
                if (e.key === "Escape") setFolderInputVisible(false);
              }}
              placeholder="/Users/you/my-project"
              className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--m-text)] outline-none focus:border-[#d19a66]/50"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFolderInputVisible(false)}
                className="rounded-md border border-[var(--m-border)] px-3 py-1.5 text-[11px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleFolderInputSubmit}
                className="rounded-md bg-[#d19a66]/10 border border-[#d19a66]/30 px-3 py-1.5 text-[11px] text-[#d19a66] hover:bg-[#d19a66]/20"
              >
                Open
              </button>
            </div>
          </div>
        </div>
      )}
    </PushToTalkContext.Provider>
  );
}
