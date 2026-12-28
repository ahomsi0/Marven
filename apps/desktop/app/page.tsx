"use client";

import packageJson from "@/package.json";
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import type {
  DocAttachment,
  Message,
  TokenUsage,
  Conversation,
  ConversationFolder,
  ConversationMode,
  ImageAttachment,
} from "@/types";
import { useVoice } from "@/hooks/useVoice";
import { useNotchStatus } from "@/hooks/useNotchStatus";
import { setWakeWordOn } from "@/lib/voice/wakeSetting";
import { useAgentStream } from "@/hooks/useAgentStream";
import { speak, stopSpeaking } from "@/lib/speak";
import { useApprovalNotification } from "./page/useApprovalNotification";
import { callSummary, waitingCall } from "@/lib/pendingApproval";
import { ChatLayout } from "@/app/components/marven/ChatLayout";
import { SetupModal, type SetupStart } from "@/app/components/marven/SetupModal";
import { WhatsNewCard } from "@/app/components/marven/WhatsNewCard";
import { GlobalPanels } from "@/app/components/marven/GlobalPanels";
import { StorageWarningBanner } from "@/app/components/marven/StorageWarningBanner";
import { FolderPathDialog } from "@/app/components/marven/FolderPathDialog";
import { saveProfile, type UserProfile } from "@/lib/userProfile";
import { listUnsavedFiles } from "@/lib/unsavedFiles";
import { getSystemPrompt } from "@/lib/systemPrompt";
import { buildMemoryContext } from "@/lib/chatPrompt";
import { isStopCommand } from "@/lib/voice/stopCommand";
import i18n from "@/lib/i18n";
import { showNotice } from "@/lib/notices";
import {
  loadAgentSessionsFile,
  saveAgentSessionsFile,
  upsertPersistedSession,
} from "@/lib/agentSession";
import { DiskConflictModal } from "@/app/components/marven/DiskConflictModal";
import { ScreenCaptureModal } from "@/app/components/marven/ScreenCaptureModal";
import { UnsavedChangesModal } from "@/app/components/marven/UnsavedChangesModal";
import { createMessage, getGreeting, greetingLine, mergeUsage, zeroUsage } from "@/app/page/chatHelpers";
import { useModelSelection } from "@/app/page/useModelSelection";
import { useConversationActions } from "@/app/page/useConversationActions";
import { useLibrarySettings } from "@/app/page/useLibrarySettings";
import { useWorkspaceFolder, type FolderChangeGuard } from "@/app/page/useWorkspaceFolder";
import { useProfileAndMemories } from "@/app/page/useProfileAndMemories";
import { useEditorTabs } from "@/app/page/useEditorTabs";
import { useAgentSessionCache, useAgentSessionSync } from "@/app/page/useAgentSessions";
import { useBackupRestore } from "@/app/page/useBackupRestore";
import { useAgentSettings } from "@/app/page/useAgentSettings";
import { useSpeechOutput } from "@/app/page/useSpeechOutput";
import { useStartupLoad } from "@/app/page/useStartupLoad";
import { useConversationPersistence } from "@/app/page/useConversationPersistence";
import { useAgentRunNotification } from "@/app/page/useAgentRunNotification";
import { useMiniMeHandoff, useMiniMeWakeHandover } from "@/app/page/useMiniMe";
import { useChatSend } from "@/app/page/useChatSend";
import { draftIsEmpty, joinDrafts, useDrafts, type Draft } from "@/app/page/useDrafts";
import { useDeleteConversation } from "@/app/page/useDeleteConversation";
import { useAgentQueue, useMessageQueue, type QueuedMessage } from "@/app/page/useMessageQueue";
import { useSlashCommands } from "@/app/page/useSlashCommands";
import { PushToTalkContext } from "@/hooks/useHoldToTalk";
import { parsePushToTalkKey, isPushToTalkKey, type PushToTalkKey } from "@/lib/voice/pushToTalk";

const NO_QUEUE: QueuedMessage[] = [];

export default function Home() {
  const [chatTokenUsage, setChatTokenUsage] = useState<TokenUsage>(zeroUsage("actual"));
  const [agentTokenUsage, setAgentTokenUsage] = useState<TokenUsage>(zeroUsage("estimated"));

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
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const activeConversationIdRef = useRef(activeConversationId);
  activeConversationIdRef.current = activeConversationId;

  const activeConversation = conversations.find((c) => c.id === activeConversationId) ?? null;
  const messages: Message[] = activeConversation?.messages ?? [];
  const activeMode: ConversationMode = activeConversation?.mode ?? "chat";
  const isLoading = activeConversationId !== null && loadingConvIds.has(activeConversationId);

  // What's in the message box: text and files, kept for each conversation.
  const { drafts, draft, setText, setAttachments, setDocs, setMentions, updateDraft, dropDraft } = useDrafts(activeConversationId);
  const giveBackDraft = useCallback(
    (convId: string, message: Draft) => updateDraft(convId, (typed) => joinDrafts(message, typed)),
    [updateDraft],
  );
  const agentQueue = useAgentQueue(giveBackDraft);

  // ─── Models (chat and agent each keep their own pick) ──────────────────────
  const {
    startWith,
    setChatProvider,
    setAgentProvider,
    setChatModelByProvider,
    setAgentModelByProvider,
    provider,
    selectedModel,
    models,
    modelsLoading,
    modelsError,
    handleModelSelect,
  } = useModelSelection(activeMode);
  const currentTokenUsage = activeMode === "agent" ? agentTokenUsage : chatTokenUsage;

  const {
    upsertConversation,
    pendingVersionsRef,
    addMessageToConversation,
    updateLastAssistantMessage,
    updateMessageContent,
    finalizeStreamingMessage,
    ensureActiveConversation,
    autoRenameConversation,
    addChatTokens,
    handleNewChat,
    handleNewAgent,
    handlePinConversation,
    handleRenameConversation,
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleMoveConversation,
    handleClearChat,
    handleSwitchVersion,
    handleBranchFromMessage,
  } = useConversationActions({
    conversations,
    folders,
    setConversations,
    activeConversationId,
    setActiveConversationId,
    activeConversation,
    activeMode,
    isLoading,
    setFolders,
    setChatTokenUsage,
  });

  // ─── Custom shortcuts, MCP servers, prompt templates ────────────────────────
  const {
    customShortcuts,
    setCustomShortcuts,
    mcpServers,
    setMcpServers,
    promptTemplates,
    setPromptTemplates,
    handleSaveShortcuts,
    handleSaveMCPServers,
    handleSavePromptTemplates,
  } = useLibrarySettings();

  // ─── Agent workspace ────────────────────────────────────────────────────────
  const folderChangeGuardRef = useRef<FolderChangeGuard | null>(null);
  const {
    workspaceFiles,
    workspaceRoot,
    recentWorkspaces,
    readWorkspaceFile,
    loadWorkspaceFiles,
    openWorkspaceFolder,
    restoreWorkspaceFolder,
    handleOpenFolder,
    folderInputVisible,
    setFolderInputVisible,
    folderInputValue,
    setFolderInputValue,
    handleFolderInputSubmit,
  } = useWorkspaceFolder({ activeConversationId, activeMode, setConversations, folderChangeGuardRef });

  // ─── User profile + memories (declared early for useAgentStream) ─────────
  const { userProfile, setUserProfile, memories, setMemories } = useProfileAndMemories({
    workspaceRoot,
    activeConversationId,
  });

  // ─── Multi-tab editor state ─────────────────────────────────────────────────
  const {
    openTabs,
    activeTabIndex,
    setActiveTabIndex,
    fileBuffers,
    restoreEditor,
    reloadOpenFiles,
    activeFilePath,
    activeBuffer,
    workspaceFilesRef,
    refreshFileBuffer,
    updateActiveTabScroll,
    openFileTab,
    handleApplyWorkspaceEdit,
    openSettingsTab,
    openRestTab,
    openPreviewTab,
    closeTab,
    reorderTabs,
    saveAgentFile,
    updateActiveFileContent,
    unsavedPrompt,
    confirmLeaveFolder,
    closeFileTabs,
    diskConflictPath,
    handleDiskConflictReload,
    handleDiskConflictKeep,
  } = useEditorTabs({ workspaceRoot, workspaceFiles, readWorkspaceFile, loadWorkspaceFiles });
  folderChangeGuardRef.current = { confirmLeave: confirmLeaveFolder, closeFiles: closeFileTabs };

  // Derived state — backward compat with existing handlers
  const selectedAgentFilePath = activeFilePath;
  const selectedAgentFileContent = activeBuffer?.content ?? "";
  const isAgentFileLoading = activeBuffer?.loading ?? false;
  const isAgentFileDirty = activeBuffer?.dirty ?? false;
  const selectedAgentFileError = activeBuffer?.error ?? null;

  const [agentTerminalOutput, setAgentTerminalOutput] = useState("");
  // Per-conversation agent threads, token usage and editor state.
  const agentSessionCache = useAgentSessionCache();
  const {
    agentMessagesByConvRef,
    agentUsageByConvRef,
    agentEditorByConvRef,
    lastAgentConvIdRef,
    persistAgentTimerRef,
    persistAgentWriteRef,
  } = agentSessionCache;

  // Quit guard: the main process asks for this list before quitting or closing
  // the window, and warns when files have edits that aren't saved to disk.
  const fileBuffersRef = useRef(fileBuffers);
  fileBuffersRef.current = fileBuffers;
  useEffect(() => {
    const w = window as typeof window & { __marvenUnsavedFiles?: () => string[] };
    w.__marvenUnsavedFiles = () =>
      listUnsavedFiles([
        fileBuffersRef.current,
        // The shown conversation's cached copy is from when it was last left.
        ...[...agentEditorByConvRef.current]
          .filter(([id]) => id !== lastAgentConvIdRef.current)
          .map(([, e]) => e.fileBuffers),
      ]);
    return () => {
      delete w.__marvenUnsavedFiles;
    };
  }, []);

  // ─── Backup & restore (Settings → Your data) ──────────────────────
  useBackupRestore({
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
  });

  const {
    planMode,
    liteAgentMode,
    agentSettingsLoaded,
    agentAccess,
    agentAutoVerifyEnabled,
    agentAutoVerifyCommands,
    agentAutoFixEnabled,
    inlineCompletionSettings,
    handlePlanModeChange,
    changeAgentAccess,
  } = useAgentSettings(workspaceRoot);

  const {
    messages: agentStreamMessages,
    isRunning: agentStreamIsRunning,
    error: agentStreamError,
    send: agentStreamSend,
    resumeBlocked: agentStreamResumeBlocked,
    stop: agentStreamStop,
    clearMessages: agentStreamClearMessages,
    updateMessages: agentStreamUpdateMessages,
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
    planMode,
    liteAgentMode,
    safetyProfile: agentAccess,
    autoVerifyEnabled: agentAutoVerifyEnabled,
    autoVerifyCommands: agentAutoVerifyCommands,
    autoFixEnabled: agentAutoFixEnabled,
    onUsage: (usage) => addAgentTokens(activeConversationId, usage),
    onRunEnd: (convId, wentWell, send) => agentQueue.onRunEnd(convId, wentWell, ({ text, attachments, mentions }) => {
      void send(text, { attachments, mentions });
    }),
  });
  // For handlers registered once (Mini Me hand-offs) that need the current function.
  const agentStreamLoadMessagesRef = useRef(agentStreamLoadMessages);
  agentStreamLoadMessagesRef.current = agentStreamLoadMessages;
  // For the Mini Me hand-off listener, which is registered once.
  const agentRunningRef = useRef(false);
  agentRunningRef.current = agentStreamIsRunning;

  // ─── Speech ─────────────────────────────────────────────────────────────────
  const {
    speechEnabled,
    setSpeechEnabled,
    isSpeakingNow,
    setIsSpeakingNow,
    ttsProvider,
    speechEnabledRef,
    speechRunRef,
  } = useSpeechOutput();

  // ─── Load from localStorage on mount (+ weather, battery, greeting) ────────
  const { weather, hasGreetedRef } = useStartupLoad({
    conversationsRef,
    setConversations,
    setActiveConversationId,
    setFolders,
    setCustomShortcuts,
    setUserProfile,
    setMemories,
  });

  // ─── Persist conversations on change ───────────────────────────────────────
  const { storageWarning, setStorageWarning } = useConversationPersistence(conversations);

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

  // Save / restore / persist each agent conversation's thread and editor, and
  // show files the agent writes.
  useAgentSessionSync({
    cache: agentSessionCache,
    agentStreamUpdateMessages,
    agentStreamMessages,
    agentStreamLoadMessages,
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
  });

  // ── Background task notifications ─────────────────────────────────────────
  useAgentRunNotification(agentStreamIsRunning);
  const waitingApproval = waitingCall(agentStreamMessages, agentStreamIsRunning);
  useApprovalNotification(waitingApproval, workspaceRoot?.split(/[\\/]/).filter(Boolean).pop() ?? "");

  /** The read-only card's button: allow edits (still asking before each one) and carry on with the request. */
  async function allowEditsAndResume() {
    let access = agentAccess;
    if (access === "read-only") {
      access = "ask-before-write";
      if (!(await changeAgentAccess(access))) return;
    }
    await agentStreamResumeBlocked(i18n.t("agent.access.resumePrompt"), access);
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
      setText(text);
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
  useMiniMeWakeHandover({ wakeEnabledNowRef, toggleWakeWordRef, restoreWakeRef, companionListensRef });

  // Threads Mini Me hands over, and opening a built website.
  const { queueSiteOpen } = useMiniMeHandoff({
    conversationsRef,
    setConversations,
    activeConversationId,
    setActiveConversationId,
    activeMode,
    updateDraft,
    agentMessagesByConvRef,
    lastAgentConvIdRef,
    agentStreamLoadMessagesRef,
    agentRunningRef,
    agentStreamIsRunning,
    agentStreamMessages,
    agentStreamSend,
    workspaceRoot,
    workspaceFiles,
    workspaceFilesRef,
    agentAccess,
    agentSettingsLoaded,
    openFileTab,
    openPreviewTab,
    autoRenameConversation,
  });

  // Turning "Hey Marven" on while Mini Me is on screen and already listening for it
  // would open the mic twice, so say so instead. Turning it off always works.
  function requestToggleWakeWord() {
    if (!wakeEnabledNowRef.current && companionListensRef.current) {
      const convId = ensureActiveConversation();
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
  function handleProfileSave(name: string, start: SetupStart | null) {
    if (start) startWith(start.provider, start.model);
    const profile: UserProfile = { name };
    saveProfile(profile);
    setUserProfile(profile);
    try { sessionStorage.setItem("marven_greeted", "1"); } catch { /* best effort */ }
    hasGreetedRef.current = true;
    const tod = getGreeting();
    const convId = ensureActiveConversation();
    addMessageToConversation(convId, createMessage("assistant", greetingLine(tod, name)));
    speakReply(`${tod}, ${name}.`);
  }

  // ─── Core send logic ───────────────────────────────────────────────────────
  const { sendMessage, handleStopChat, handleEditMessage, handleRetryMessage, screenPrompt } = useChatSend({
    activeConversationId,
    activeConversation,
    activeMode,
    messages,
    isLoading,
    setInput: setText,
    chatSendsRef,
    setLoadingConvIds,
    provider,
    selectedModel,
    workspaceRoot,
    memories,
    setMemories,
    userProfile,
    weather,
    customShortcuts,
    chatAttachments: draft.attachments,
    setChatAttachments: setAttachments,
    chatDocs: draft.docs,
    setChatDocs: setDocs,
    agentStreamIsRunning,
    agentStreamSend,
    pendingVersionsRef,
    upsertConversation,
    addMessageToConversation,
    updateLastAssistantMessage,
    updateMessageContent,
    finalizeStreamingMessage,
    ensureActiveConversation,
    autoRenameConversation,
    addChatTokens,
    speakReply,
    onReplyFailed: (convId) => returnToBox(convId),
  });

  // Messages written while a reply is coming. One for a chat that isn't shown
  // goes to that chat's own model.
  const { queues, enqueue, removeQueued, returnToBox } = useMessageQueue({
    loadingConvIds,
    giveBack: giveBackDraft,
    send: async (convId, message) => {
      const conv = conversationsRef.current.find((c) => c.id === convId);
      if (!conv) return;
      const own = convId !== activeConversationId && conv.provider && conv.model
        ? { provider: conv.provider, model: conv.model, select: true }
        : undefined;
      const sent = await sendMessage(message.text, {
        convId,
        messagesOverride: conv.messages,
        attachments: message.attachments,
        docs: message.docs,
        modelOverride: own,
      });
      if (!sent) giveBackDraft(convId, message);
    },
  });

  function sendFromBox() {
    // Files can go without a word: the message then asks to look at them.
    const text = draft.text.trim() || (draftIsEmpty(draft) ? "" : i18n.t("input.attachedOnly"));
    if (!text) return;
    if (isLoading && activeConversationId) {
      enqueue(activeConversationId, { ...draft, text });
      updateDraft(activeConversationId, () => ({ text: "", attachments: [], docs: [] }));
    } else {
      void sendMessage(text);
    }
  }

  function stopReply() {
    if (activeConversationId) returnToBox(activeConversationId);
    handleStopChat();
  }

  /** Sends to the agent shown; its first message names the session. */
  function sendToAgent(text: string, opts?: Parameters<typeof agentStreamSend>[1]) {
    if (activeConversationId) autoRenameConversation(activeConversationId, text);
    return agentStreamSend(text, opts);
  }

  // ── Voice command ref ──────────────────────────────────────────────────────
  sendVoiceCommandRef.current = (text: string) => {
    if (!text) return;
    // "Hey Marven, stop" while busy stops the run (it used to be dropped).
    const busy = activeMode === "agent" ? agentStreamIsRunning : isLoading;
    if (busy && isStopCommand(text)) {
      markVoiceCommand(text);
      if (activeMode === "agent") agentStreamStop();
      else stopReply();
      return;
    }
    if (activeMode === "agent" && !agentStreamIsRunning) {
      markVoiceCommand(text);
      void sendToAgent(text);
    } else if (activeMode === "chat" && !isLoading) {
      markVoiceCommand(text);
      sendMessage(text);
    }
  };

  // ─── Conversation management ───────────────────────────────────────────────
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

  const handleDeleteConversation = useDeleteConversation({
    conversations, setConversations, foldersRef,
    activeConversationId, activeConversationIdRef, setActiveConversationId,
    chatSendsRef, drafts,
    queues: { ...queues, ...agentQueue.queues },
    removeQueued: (id) => { removeQueued(id); agentQueue.removeQueued(id); },
    dropDraft, updateDraft,
    cache: agentSessionCache, agentStreamMessages, agentStreamStop,
    openTabs, activeTabIndex, fileBuffers,
  });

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

  /** Empties the shown agent thread, offering to bring it back. */
  function clearAgentThread() {
    const convId = activeConversationId;
    if (!convId || agentStreamMessages.length === 0) return;
    const cleared = agentStreamMessages;
    const usage = agentUsageByConvRef.current.get(convId) ?? zeroUsage("estimated");
    agentStreamClearMessages();
    agentUsageByConvRef.current.set(convId, zeroUsage("estimated"));
    setAgentTokenUsage(zeroUsage("estimated"));
    showNotice({
      text: i18n.t("cleared.agent"),
      action: {
        label: i18n.t("cleared.undo"),
        run: () => {
          // Anything said since the clear stays, after the restored thread.
          if (lastAgentConvIdRef.current === convId) {
            agentStreamUpdateMessages((current) => [...cleared, ...current]);
          } else if (agentMessagesByConvRef.current.has(convId)) {
            const thread = [...cleared, ...agentMessagesByConvRef.current.get(convId)!];
            agentMessagesByConvRef.current.set(convId, thread);
            const file = loadAgentSessionsFile();
            if (file[convId]) saveAgentSessionsFile(upsertPersistedSession(file, convId, { ...file[convId], messages: thread }));
          } else {
            return; // the conversation was deleted meanwhile
          }
          const restored = mergeUsage(usage, agentUsageByConvRef.current.get(convId) ?? zeroUsage("estimated"));
          agentUsageByConvRef.current.set(convId, restored);
          if (activeConversationIdRef.current === convId) setAgentTokenUsage(restored);
        },
      },
    });
  }

  // ─── Slash commands (chat and agent inputs) ─────────────────────────────────
  const { handleSlashCommand, handleAgentSlashCommand } = useSlashCommands({
    userProfile,
    weather,
    ensureActiveConversation,
    addMessageToConversation,
    handleClearChat,
    handleNewChat,
    requestToggleWakeWord,
    toggleSpeech,
    speakReply,
    clearAgentThread,
    agentStreamInjectAssistantMessage,
    loadWorkspaceFiles,
  });

  // userProfile is undefined during SSR/initial hydration — wait for it
  const profileLoaded = userProfile !== undefined;

  return (
    <PushToTalkContext.Provider value={pushToTalk}>
      {storageWarning && (
        <StorageWarningBanner message={storageWarning} onDismiss={() => setStorageWarning(null)} />
      )}
      <ChatLayout
        mode={activeMode}
        messages={messages}
        conversations={conversations}
        activeConversationId={activeConversationId}
        isLoading={isLoading}
        input={draft.text}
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
        agentInput={draft.text}
        isAgentRunning={agentStreamIsRunning}
        agentError={agentStreamError}
        agentTerminalOutput={agentTerminalOutput}
        liveTerminalOutput={liveTerminalOutput}
        checkpoints={checkpoints}
        onApproveToolCall={approve}
        recentWorkspaces={recentWorkspaces}
        onSelectRecent={(folder) => void openWorkspaceFolder(folder)}
        appVersion={packageJson.version}
        userName={userProfile?.name}
        userAvatar={userProfile?.avatar}
        onAgentInputChange={setText}
        onAgentSend={() => {
          const text = draft.text.trim() || (draft.attachments.length > 0 || draft.mentions?.length ? i18n.t("input.attachedOnly") : "");
          if (!text) return;
          if (!agentStreamIsRunning) void sendToAgent(text, { attachments: draft.attachments, mentions: draft.mentions });
          else if (activeConversationId) agentQueue.enqueue(activeConversationId, { ...draft, text });
          else return;
          setText("");
          setAttachments([]);
          setMentions([]);
        }}
        agentMentions={draft.mentions}
        onAgentMentionsChange={setMentions}
        agentQueued={(activeConversationId && agentQueue.queues[activeConversationId]) || NO_QUEUE}
        onEditAgentQueued={(id) => activeConversationId && agentQueue.returnToBox(activeConversationId, id)}
        onRemoveAgentQueued={(id) => activeConversationId && agentQueue.removeQueued(activeConversationId, id)}
        onAgentRunPrompt={(prompt) => {
          const text = prompt.trim();
          if (!text || agentStreamIsRunning) return;
          void sendToAgent(text);
        }}
        onAgentStop={agentStreamStop}
        onAgentSlashCommand={handleAgentSlashCommand}
        onOpenFolder={handleOpenFolder}
        onInputChange={setText}
        onSend={sendFromBox}
        onStop={stopReply}
        onVoiceClick={startManualListen}
        onAgentVoiceClick={startManualListen}
        agentPlanMode={planMode}
        onAgentPlanModeChange={handlePlanModeChange}
        liteAgentMode={liteAgentMode}
        agentAccess={agentAccess}
        onAgentAccessChange={(access) => void changeAgentAccess(access)}
        onAgentAllowEdits={() => void allowEditsAndResume()}
        waitingApproval={waitingApproval ? callSummary(waitingApproval) : null}
        onReviewApproval={() => { if (lastAgentConvIdRef.current) handleSelectConversation(lastAgentConvIdRef.current); }}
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
        queuedMessages={(activeConversationId && queues[activeConversationId]) || NO_QUEUE}
        onEditQueued={(id) => activeConversationId && returnToBox(activeConversationId, id)}
        onRemoveQueued={(id) => activeConversationId && removeQueued(activeConversationId, id)}
        onSwitchVersion={handleSwitchVersion}
        onBranchFromMessage={handleBranchFromMessage}
        onSaveShortcuts={handleSaveShortcuts}
        promptTemplates={promptTemplates}
        mcpServers={mcpServers}
        onSaveTemplates={handleSavePromptTemplates}
        onSaveMCPServers={handleSaveMCPServers}
        chatAttachments={draft.attachments}
        onAttachmentsChange={setAttachments}
        chatDocs={draft.docs}
        onChatDocsChange={setDocs}
        agentAttachments={draft.attachments}
        onAgentAttachmentsChange={setAttachments}
        onSlashCommand={handleSlashCommand}
        onSelectAgentFile={(path) => {
          openFileTab(path);
        }}
        onAgentFileContentChange={updateActiveFileContent}
        onSaveAgentFile={() => {
          saveAgentFile().catch(() => {});
        }}
        onCloseAgentFile={() => {
          void closeTab(activeTabIndex);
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
        onCloseTab={(index) => void closeTab(index)}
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
      {unsavedPrompt && (
        <UnsavedChangesModal
          paths={unsavedPrompt.paths}
          onSave={() => unsavedPrompt.settle("save")}
          onDiscard={() => unsavedPrompt.settle("discard")}
          onCancel={() => unsavedPrompt.settle("cancel")}
        />
      )}
      {screenPrompt && (
        <ScreenCaptureModal
          provider={screenPrompt.provider}
          model={screenPrompt.model}
          onSend={() => screenPrompt.settle("send")}
          onSendWithout={() => screenPrompt.settle("without")}
          onCancel={() => screenPrompt.settle("cancel")}
        />
      )}
      {diskConflictPath && (
        <DiskConflictModal
          path={diskConflictPath}
          onReloadDisk={() => void handleDiskConflictReload()}
          onKeepLocal={() => void handleDiskConflictKeep()}
        />
      )}
      {profileLoaded && userProfile === null && (
        <SetupModal onSave={handleProfileSave} />
      )}
      <WhatsNewCard />
      <GlobalPanels />
      {folderInputVisible && (
        <FolderPathDialog
          value={folderInputValue}
          onChange={setFolderInputValue}
          onSubmit={handleFolderInputSubmit}
          onCancel={() => setFolderInputVisible(false)}
        />
      )}
    </PushToTalkContext.Provider>
  );
}
