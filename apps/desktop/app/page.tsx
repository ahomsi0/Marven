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
import { useModelQuestion } from "@/hooks/useModelQuestion";
import { useNotchStatus } from "@/hooks/useNotchStatus";
import { setWakeWordOn } from "@/lib/voice/wakeSetting";
import { useAgentStream } from "@/hooks/useAgentStream";
import { useApprovalNotification } from "./page/useApprovalNotification";
import { PROVIDER_LABELS, shortModelName } from "@/lib/modelNames";
import { agentStatus, approvalStatus, modelStatus, spokenApproval } from "@/lib/notch/ask";
import { approvalAnswer } from "@/lib/voice/answers";
import { agentErrorMessage } from "@/lib/chatErrors";
import { currentPick } from "@/lib/usableModels";
import { callSummary, waitingCall } from "@/lib/pendingApproval";
import { ChatLayout } from "@/app/components/marven/ChatLayout";
import { ModelQuestionCard } from "@/app/components/marven/ModelQuestionCard";
import { SetupModal, type SetupStart } from "@/app/components/marven/SetupModal";
import { WhatsNewCard } from "@/app/components/marven/WhatsNewCard";
import { GlobalPanels } from "@/app/components/marven/GlobalPanels";
import { StorageWarningBanner } from "@/app/components/marven/StorageWarningBanner";
import { FolderPathDialog } from "@/app/components/marven/FolderPathDialog";
import { saveProfile, type UserProfile } from "@/lib/userProfile";
import { listUnsavedFiles } from "@/lib/unsavedFiles";
import { buildMemoryContext } from "@/lib/chatPrompt";
import i18n from "@/lib/i18n";
import { DiskConflictModal } from "@/app/components/marven/DiskConflictModal";
import { ScreenCaptureModal } from "@/app/components/marven/ScreenCaptureModal";
import { StopAgentModal } from "@/app/components/marven/StopAgentModal";
import { UnsavedChangesModal } from "@/app/components/marven/UnsavedChangesModal";
import { createMessage, getGreeting, mergeUsage, rememberAgent, zeroUsage } from "@/app/page/chatHelpers";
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
import { useReadAloud } from "@/app/page/useReadAloud";
import { useAgentSwitchGuard } from "@/app/page/useAgentSwitchGuard";
import { useAgentThread } from "@/app/page/useAgentThread";
import { useStartupLoad } from "@/app/page/useStartupLoad";
import { useVoiceRequests } from "@/app/page/useVoiceRequests";
import { useConversationPersistence } from "@/app/page/useConversationPersistence";
import { useAgentAsk } from "@/app/page/useAgentAsk";
import { useAgentRunNotification } from "@/app/page/useAgentRunNotification";
import { useMiniMeThreads } from "@/app/page/useMiniMeThreads";
import { agentWaitingFor, useMiniMeHandoff, useMiniMeWakeHandover } from "@/app/page/useMiniMe";
import { useChatSend } from "@/app/page/useChatSend";
import { draftIsEmpty, joinDrafts, useDrafts, type Draft } from "@/app/page/useDrafts";
import { useDeleteConversation } from "@/app/page/useDeleteConversation";
import { useAgentQueue, useMessageQueue, type QueuedMessage } from "@/app/page/useMessageQueue";
import { useSlashCommands } from "@/app/page/useSlashCommands";
import { PushToTalkContext } from "@/hooks/useHoldToTalk";
import { useMicTestValue } from "@/hooks/useMicTestValue";
import { MicTestContext } from "@/lib/voice/micTest";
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
  const voiceKeptRef = useRef<(text: string) => void>(() => {});
  const giveBackDraft = useCallback(
    (convId: string, message: Draft) => {
      updateDraft(convId, (typed) => joinDrafts(message, typed));
      voiceKeptRef.current(message.text);
    },
    [updateDraft],
  );
  const agentQueue = useAgentQueue(giveBackDraft);

  // ─── Models (chat and agent each keep their own pick) ──────────────────────
  const {
    startWith,
    pickFor,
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

  const agentStream = useAgentStream({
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
  const {
    messages: agentStreamMessages,
    isRunning: agentStreamIsRunning,
    error: agentStreamError,
    send: agentStreamSend,
    resumeBlocked: agentStreamResumeBlocked,
    stop: agentStreamStop,
    updateMessages: agentStreamUpdateMessages,
    loadMessages: agentStreamLoadMessages,
    injectAssistantMessage: agentStreamInjectAssistantMessage,
    liveTerminalOutput,
    checkpoints,
    approve,
  } = agentStream;
  // For the Mini Me hand-off listener, which is registered once, and for Undo.
  const agentRunningRef = useRef(false);
  agentRunningRef.current = agentStreamIsRunning;
  const { beforeOpening, openHandedOver, stopQuestion } = useAgentSwitchGuard({
    conversations, setActiveConversationId, agentRunningRef, lastAgentConvIdRef,
  });

  // ─── Speech ─────────────────────────────────────────────────────────────────
  const {
    speechEnabled,
    setSpeechEnabled,
    isSpeakingNow,
    readingId,
    ttsProvider,
    speechEnabledRef,
    startSpeech,
    stopSpeech,
  } = useSpeechOutput();

  // ─── Load from localStorage on mount (+ weather, battery, greeting) ────────
  const { weather, hasGreetedRef, conversationsReady } = useStartupLoad({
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
  const sendVoiceCommandRef = useRef<(text: string, saidAt: number) => void>(() => {});
  // The conversation the last voice request went to.
  const [voiceConvId, setVoiceConvId] = useState<string | null>(null);
  const [interimWords, setInterimWords] = useState("");
  const modelQuestion = useModelQuestion();
  const companionListensRef = useRef(false);

  const { ask: agentAsk, answer: answerAgent } = useAgentAsk(waitingApproval, approve);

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
    startMicTest,
    stopMicTest,
  } = useVoice(
    (text, saidAt) => sendVoiceCommandRef.current(text, saidAt),
    stopSpeech,
    (text) => {
      // An answer about the model doesn't belong in the message box, which may hold something.
      if (!modelQuestion.isOpen()) setText(text);
      setInterimWords(text === "Listening..." ? "" : text);
    },
    (text) => modelQuestion.isAnswer(text) || (!!agentAsk && approvalAnswer(text, false) !== null),
  );

  // ── Notch: voice progress while Marven's window is out of sight ──────────
  // Main shows it in the notch (electron/notch.js) only while this window
  // isn't focused; here we just report what's happening.
  const lastAnswerIn = (convId: string | null) => {
    const conv = conversations.find((c) => c.id === convId);
    const list: ReadonlyArray<{ id: string; role: string; content: string; error?: unknown }> =
      conv?.mode !== "agent" ? conv?.messages ?? []
      : convId === lastAgentConvIdRef.current ? agentStreamMessages
      : agentMessagesByConvRef.current.get(conv.id) ?? [];
    const last = list.findLast((m) => m.role === "assistant");
    return last ? { id: last.id, content: last.content, failed: !!last.error } : null;
  };
  // Mini Me may be the one who listens.
  const canSay = wakeEnabled || companionListensRef.current;
  const canSayApproval = wakeEnabled || (companionListensRef.current && !!waitingApproval && agentWaitingFor(waitingApproval).whole);
  const folderName = workspaceRoot?.split(/[\\/]/).filter(Boolean).pop() ?? "";
  /** What the pill says is being done for the last voice request. */
  const workOn = (convId: string) => {
    if (loadingConvIds.has(convId)) return { title: i18n.t("notch.answering"), note: `${PROVIDER_LABELS[provider]} · ${shortModelName(selectedModel)}` };
    return agentStatus(agentStreamMessages.at(-1), folderName);
  };
  const voiceBusy = voiceConvId !== null && (loadingConvIds.has(voiceConvId) || (agentStreamIsRunning && lastAgentConvIdRef.current === voiceConvId));
  const { heard: spokenRequest, markVoiceCommand, endVoiceCommand } = useNotchStatus(
    {
      listening: voiceState === "command-listening",
      transcribing,
      busy: voiceBusy,
      work: voiceBusy ? workOn(voiceConvId!) : null,
      interim: interimWords,
      ask: modelQuestion.question ? modelStatus(modelQuestion.question, wakeEnabled) : agentAsk ? approvalStatus(agentAsk, folderName, canSayApproval) : null,
      speaking: isSpeakingNow,
      failed: voiceConvId !== null && voiceConvId === lastAgentConvIdRef.current && agentStreamError ? agentErrorMessage(agentStreamError, PROVIDER_LABELS[currentPick("agent").provider]) : null,
      lastAssistant: lastAnswerIn(voiceConvId),
    },
    {
      voiceError,
      onStop: stopSpeechAndListen,
      onAnswer: ({ id, value, always }) => {
        if (modelQuestion.question?.id !== id) return answerAgent(id, value === "approve");
        if (value === "cancel") modelQuestion.cancel();
        else if (value === "more") modelQuestion.showAll();
        else modelQuestion.choose(value, always);
      },
    },
  );

  // Asked aloud too, when replies to what was said are.
  const aloud = modelQuestion.question?.choices ? modelQuestion.question.id : spokenRequest && agentAsk ? agentAsk.id : "";
  useEffect(() => {
    // Reading it aloud would cut off what is being said.
    if (!aloud || !speechEnabledRef.current || voiceState === "command-listening" || transcribing) return;
    if (modelQuestion.question) say(i18n.t("notch.choose"));
    else if (agentAsk) say(spokenApproval(agentAsk));
    // Once for each question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aloud]);

  // A spoken request that waited its turn and then wasn't sent: the pill says so.
  voiceKeptRef.current = (text) => {
    if (spokenRequest && text.includes(spokenRequest)) endVoiceCommand(i18n.t("voiceRequests.notSent"));
  };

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
  useMiniMeWakeHandover({ wakeEnabledNowRef, toggleWakeWordRef, restoreWakeRef, companionListensRef });

  // His sites in Agents and his chats in Chats, by themselves.
  const miniMeThreads = useMiniMeThreads({
    ready: conversationsReady,
    conversationsRef,
    setConversations,
    activeConversationId,
    foldersRef,
    setFolders,
    loadingConvIds,
    cache: agentSessionCache,
    agentRunningRef,
    agentStreamIsRunning,
    agentStreamUpdateMessages,
  });

  // Threads Mini Me hands over, and opening a built website.
  const { queueSiteOpen, startOnNewFolder } = useMiniMeHandoff({
    threads: miniMeThreads,
    setConversations,
    activeConversationId,
    setActiveConversationId: openHandedOver,
    activeMode,
    updateDraft,
    agentMessagesByConvRef,
    lastAgentConvIdRef,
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

  function stopSpeechAndListen() {
    stopSpeech();
    resumeWakeWord();
  }

  // ── Microphone test (Settings → Voice) ─────────────────────────────────────
  const micTest = useMicTestValue({
    start: (onEvent) => {
      stopSpeech();
      startMicTest(onEvent);
    },
    stop: stopMicTest,
    wakeEnabled,
    listening: wakeEnabled && voiceState !== "idle",
    toggleWakeWord: requestToggleWakeWord,
  });

  function toggleSpeech() {
    const next = !speechEnabledRef.current;
    speechEnabledRef.current = next;
    setSpeechEnabled(next);
    if (!next) stopSpeechAndListen();
  }

  function say(text: string, messageId: string | null = null) {
    // Pause the wake listener while we speak — otherwise the mic picks up our
    // own TTS audio, transcribes it, and re-triggers wake every few seconds.
    pauseVoiceCapture();
    startSpeech(text, messageId, resumeWakeWord);
  }

  function speakReply(text: string) {
    if (speechEnabledRef.current) say(text);
  }

  const handleReadAloud = useReadAloud({
    messages: activeMode === "agent" ? agentStreamMessages : messages,
    readingId,
    say,
    stop: stopSpeechAndListen,
  });

  // ─── Profile save handler ──────────────────────────────────────────────────
  function handleProfileSave(name: string, start: SetupStart | null) {
    if (start) startWith(start.provider, start.model);
    const profile: UserProfile = { name };
    saveProfile(profile);
    setUserProfile(profile);
    try { sessionStorage.setItem("marven_greeted", "1"); } catch { /* best effort */ }
    hasGreetedRef.current = true;
    speakReply(`${getGreeting()}, ${name}.`);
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
    if (activeConversationId) {
      autoRenameConversation(activeConversationId, text);
      rememberAgent(activeConversationId);
    }
    return agentStreamSend(text, opts);
  }

  // ─── Conversation management ───────────────────────────────────────────────
  function handleSelectConversation(id: string) {
    const conv = conversations.find((c) => c.id === id);
    beforeOpening(id, conv?.mode, () => {
      setActiveConversationId(id);
      if (!conv?.provider) return;
      // Restore provider + model into the bucket matching the conv's mode
      // so the other mode's picks stay untouched.
      const providerSetter = conv.mode === "agent" ? setAgentProvider : setChatProvider;
      providerSetter(conv.provider);
      if (conv.model) {
        const modelSetter = conv.mode === "agent" ? setAgentModelByProvider : setChatModelByProvider;
        modelSetter((prev) => ({ ...prev, [conv.provider!]: conv.model! }));
      }
    });
  }

  // ── What was said goes to Chats or Agents ─────────────────────────────────
  const spoken = (text: string): Draft => ({ text, attachments: [], docs: [] });
  sendVoiceCommandRef.current = useVoiceRequests({
    conversations,
    setConversations,
    activeConversationId,
    activeMode,
    openConversation: (id) => {
      // A conversation made for the request isn't in this render's list yet.
      if (conversations.some((c) => c.id === id)) handleSelectConversation(id);
      else setActiveConversationId(id);
    },
    loadingConvIds,
    agentRunning: agentStreamIsRunning,
    lastAgentConvIdRef,
    agentMessageCount: agentStreamMessages.length,
    workspaceRoot,
    agentReady: agentSettingsLoaded,
    modelReady: !!selectedModel || !modelsLoading,
    answerAgent: agentAsk ? (accept, saidAt) => answerAgent(agentAsk.id, accept, saidAt) : null,
    models: modelQuestion,
    pickModel: pickFor,
    sendToChat: (convId, text, box) => {
      // Not sent: sendMessage put it back in the box itself.
      if (box === "heard") return void sendMessage(text).then((sent) => { if (!sent) endVoiceCommand(i18n.t("voiceRequests.notSent")); });
      const files = box === "asked" ? { attachments: draft.attachments, docs: draft.docs } : { attachments: [], docs: [] };
      if (box === "asked") { setAttachments([]); setDocs([]); }
      void sendMessage(text, { convId, ...files }).then((sent) => {
        if (!sent) giveBackDraft(convId, { text, ...files });
      });
    },
    sendToAgent: (text) => void sendToAgent(text),
    queueForChat: (convId, text) => enqueue(convId, spoken(text)),
    queueForAgent: (convId, text) => agentQueue.enqueue(convId, spoken(text)),
    stopChat: (convId) => {
      returnToBox(convId);
      chatSendsRef.current.get(convId)?.abort();
    },
    stopAgent: agentStreamStop,
    putInBox: (convId, text) => giveBackDraft(convId, spoken(text)),
    startProject: async (name, text) => {
      const { makeProjectFolder } = await import("@/hooks/useCompanionBuild");
      const made = await makeProjectFolder(name);
      if (!made.ok) return { problem: made.message };
      if (agentRunningRef.current) return { problem: i18n.t("companion.build.marvenBusy") };
      const convId = startOnNewFolder(made.root, text);
      return convId ? { convId } : { problem: i18n.t("companion.build.marvenBusy") };
    },
    follow: (convId, text) => {
      setVoiceConvId(convId);
      markVoiceCommand(text, lastAnswerIn(convId)?.id ?? null);
    },
    failed: endVoiceCommand,
    done: () => endVoiceCommand(null),
  });

  const handleDeleteConversation = useDeleteConversation({
    conversations, setConversations, foldersRef,
    activeConversationId, activeConversationIdRef, setActiveConversationId,
    chatSendsRef, drafts,
    queues: { ...queues, ...agentQueue.queues },
    removeQueued: (id) => { removeQueued(id); agentQueue.removeQueued(id); },
    dropDraft, updateDraft,
    cache: agentSessionCache, agentRunningRef, agentStreamMessages, agentStreamStop,
    openTabs, activeTabIndex, fileBuffers,
  });

  const { clearAgentThread, editAgentMessage } = useAgentThread({
    activeConversationId, activeConversationIdRef, cache: agentSessionCache, stream: agentStream, setAgentTokenUsage,
  });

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
    <MicTestContext.Provider value={micTest}>
      {storageWarning && (
        <StorageWarningBanner message={storageWarning} onDismiss={() => setStorageWarning(null)} />
      )}
      {modelQuestion.question && (
        <div className="pop-in fixed inset-x-0 top-14 z-50 mx-auto w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-3.5 text-row text-[var(--m-text)] shadow-2xl">
          <ModelQuestionCard
            question={modelQuestion.question}
            canSay={wakeEnabled}
            onChoose={modelQuestion.choose}
            onMore={modelQuestion.showAll}
            onCancel={modelQuestion.cancel}
          />
        </div>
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
        readingId={readingId}
        onReadAloud={handleReadAloud}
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
        onNewAgent={() => beforeOpening(null, "agent", handleNewAgent)}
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
        onEditAgentUserMessage={editAgentMessage}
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
      {stopQuestion && (
        <StopAgentModal name={stopQuestion.name} onKeep={stopQuestion.keep} onStop={stopQuestion.stopAndOpen} />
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
    </MicTestContext.Provider>
    </PushToTalkContext.Provider>
  );
}
