"use client";

import { useHoldToTalk } from "@/hooks/useHoldToTalk";
import { useRef, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useStickToBottom } from "@/hooks/useStickToBottom";
import { JumpToLatest } from "./JumpToLatest";
import { ErrorBoundary } from "./ErrorBoundary";
import { ReplyMarkdown } from "./ReplyMarkdown";
import { AgentAccessMenu } from "./AgentAccessMenu";
import { ReplyAnnouncer } from "./ReplyAnnouncer";
import { ToolCallCard } from "./ToolCallCard";
import { AgentTaskList } from "./AgentTaskList";
import { QueuedMessages } from "@/app/components/marven/QueuedMessages";
import { TASK_LIST_TOOL, parseTaskList, visibleTaskList } from "@/lib/agent/taskList";
import { SlashMenu, AGENT_SLASH_COMMANDS } from "./SlashMenu";
import { ModelSelector } from "./ModelSelector";
import { useT } from "@/lib/i18n";
import { UsageIndicator } from "./UsageIndicator";
import type { AgentSafetyProfile, ApprovalScope, AgentMessage, AIProvider, TokenUsage, ImageAttachment, Mention, WorkspaceFile } from "@/types";
import { getActiveTrigger } from "@/lib/mentions/parser";
import { MentionPopup, type MentionPopupHandle } from "./MentionPopup";
import { MentionChip } from "./MentionChip";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { MarvenLogo } from "./MarvenLogo";
import { MessageActions } from "./MessageActions";
import { mainButton, quietButton } from "./settings/styles";

interface AgentPanelProps {
  conversationId?: string | null;
  messages: AgentMessage[];
  input: string;
  isRunning: boolean;
  error: string | null;
  provider: AIProvider;
  selectedModel: string;
  tokenUsage: TokenUsage;
  onModelSelect: (provider: AIProvider, model: string) => void;
  onInputChange: (value: string) => void;
  /** While the agent works, this queues the message for after it. */
  onSend: () => void;
  /** What was added with @. */
  mentions?: Mention[];
  onMentionsChange: React.Dispatch<React.SetStateAction<Mention[]>>;
  /** Messages waiting for the agent to finish. */
  queued?: { id: string; text: string }[];
  onEditQueued?: (id: string) => void;
  onRemoveQueued?: (id: string) => void;
  onStop: () => void;
  onSlashCommand: (cmd: string) => void;
  workspaceFiles?: WorkspaceFile[];
  onApproveToolCall?: (callId: string, accept: boolean, scope?: ApprovalScope) => void;
  /** Edit a past user line: truncates thread from that turn and resends the revised text. */
  onEditUserMessage?: (messageId: string, newContent: string) => void | Promise<void>;
  /** The message being read aloud, if any. */
  readingId: string | null;
  /** Reads a message aloud; called for the one being read, it stops. */
  onReadAloud: (id: string, text: string) => void;
  attachments?: ImageAttachment[];
  onAttachmentsChange?: (attachments: ImageAttachment[]) => void;
  isVoiceSupported?: boolean;
  voiceState?: import("@/hooks/useVoice").VoiceState;
  onVoiceClick?: () => void;
  /** What the agent may do in the open folder; without it the control isn't shown. */
  access?: AgentSafetyProfile;
  folderName?: string;
  onAccessChange?: (access: AgentSafetyProfile) => void;
  onAllowEdits?: () => void;
  planMode?: boolean;
  onPlanModeChange?: (v: boolean) => void;
  /** When true, render a small "Lite" pill in the status line. */
  liteAgentMode?: boolean;
}

const ROUND_BUTTON = "ms-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition duration-150 hover:opacity-90 active:scale-[0.92] disabled:cursor-not-allowed disabled:opacity-35";
/** In the narrowest chat column the buttons give the model's name some room. */
const TIGHT = "@max-xs:w-7";

function fileToAttachment(file: File): Promise<ImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        base64: reader.result as string,
        mimeType: file.type as ImageAttachment["mimeType"],
        name: file.name,
      });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function AgentPanel({
  conversationId,
  messages,
  input,
  isRunning,
  error,
  provider,
  selectedModel,
  tokenUsage,
  onModelSelect,
  onInputChange,
  onSend,
  mentions = [],
  onMentionsChange,
  queued = [],
  onEditQueued,
  onRemoveQueued,
  onStop,
  onSlashCommand,
  onApproveToolCall,
  onEditUserMessage,
  readingId,
  onReadAloud,
  attachments,
  onAttachmentsChange,
  isVoiceSupported,
  voiceState,
  onVoiceClick,
  access,
  folderName = "",
  onAccessChange,
  onAllowEdits,
  planMode,
  onPlanModeChange,
  workspaceFiles,
  liteAgentMode,
}: AgentPanelProps) {
  const lastMessage = messages[messages.length - 1];
  // The card that asks already says so; nothing runs until the answer.
  const waiting = !!lastMessage?.toolCalls?.some((c) => c.status === "awaiting_approval");
  const stoppedByReadOnly = !isRunning && !!onAllowEdits && !!lastMessage?.toolCalls?.some((c) => c.blocked);
  // The reply being written isn't finished yet, so its row of buttons waits.
  const newestReplyId = messages.findLast((m) => m.role === "assistant" && !m.isSummary && !!m.content && !(isRunning && m === lastMessage))?.id;
  const newestAskId = messages.findLast((m) => m.role === "user")?.id;
  const finished = !isRunning && !error && lastMessage?.role === "assistant" && !!(lastMessage.content || lastMessage.toolCalls?.length);
  const tasks = useMemo(() => visibleTaskList(messages, isRunning), [messages, isRunning]);
  const voiceHandlers = useHoldToTalk(onVoiceClick);
  const listening = voiceState === "command-listening";
  const { t } = useT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const menuOpen = !isRunning && input.startsWith("/") && !input.includes(" ");
  const query = menuOpen ? input.slice(1) : "";
  const matches = AGENT_SLASH_COMMANDS.filter((c) => c.command.slice(1).startsWith(query));
  const [menuActiveIdx, setMenuActiveIdx] = useState(0);
  const [preferredBrowser, setPreferredBrowser] = useState<string>("default");
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  // A command like /clear can't wait its turn: written while the agent works, it stays in the box.
  const isCommand = AGENT_SLASH_COMMANDS.some((c) => c.command === input.trim());
  const canSend = (!!input.trim() || mentions.length > 0 || !!attachments?.length) && !(isRunning && isCommand);

  // ── @-mention state ─────────────────────────────────────────────────────
  const [mentionPopup, setMentionPopup] = useState<
    { anchor: { x: number; y: number }; query: string; trigger: { startOffset: number } } | null
  >(null);
  const workspaceFilePaths = (workspaceFiles ?? []).map((f) => f.path);

  const mentionPopupRef = useRef<MentionPopupHandle>(null);
  // Where the "@" was whose menu was closed: it stays closed while that word is being written.
  const dismissedMention = useRef<number | null>(null);

  function updateMentionTrigger() {
    const ta = textareaRef.current;
    const trig = ta && getActiveTrigger(ta.value, ta.selectionStart);
    if (!trig || trig.startOffset !== dismissedMention.current) dismissedMention.current = null;
    if (!trig || dismissedMention.current !== null) { setMentionPopup(null); return; }
    // Anchor: just above the textarea's top-left for v1.
    const rect = ta.getBoundingClientRect();
    setMentionPopup({
      anchor: { x: rect.left, y: rect.top },
      query: trig.query,
      trigger: { startOffset: trig.startOffset },
    });
  }

  /** Replaces the "@…" being written, leaving the cursor after what replaced it. */
  function replaceMentionText(text: string) {
    const ta = textareaRef.current;
    if (!ta || !mentionPopup) return;
    const start = mentionPopup.trigger.startOffset;
    const next = ta.value.slice(0, start) + text + ta.value.slice(ta.selectionStart);
    flushSync(() => onInputChange(next));
    ta.setSelectionRange(start + text.length, start + text.length);
  }

  function pickMention(m: Mention) {
    replaceMentionText("");
    onMentionsChange((prev) => [...prev, m]);
    setMentionPopup(null);
    textareaRef.current?.focus();
  }

  function dismissMention() {
    dismissedMention.current = mentionPopup?.trigger.startOffset ?? null;
    setMentionPopup(null);
  }

  useEffect(() => {
    const electron = (window as any).marvenElectron;
    if (electron?.getSettings) {
      electron.getSettings().then((s: any) => {
        if (s?.preferredBrowser) setPreferredBrowser(s.preferredBrowser);
      });
    }
  }, []);

  useEffect(() => { setMenuActiveIdx(0); }, [query]);

  const scroll = useStickToBottom(conversationId ?? null, isRunning);

  useEffect(() => {
    if (!editingUserId) return;
    const stillThere = messages.some((m) => m.id === editingUserId && m.role === "user");
    if (!stillThere) {
      setEditingUserId(null);
      setEditDraft("");
    }
  }, [messages, editingUserId]);

  function saveEdit(msg: AgentMessage) {
    const text = editDraft.trim();
    if (!text || !onEditUserMessage || isRunning) return;
    // Closed first: the call below lasts as long as the agent works.
    setEditingUserId(null);
    if (text !== msg.content.trim()) void onEditUserMessage(msg.id, text);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    const newAttachments = await Promise.all(files.filter((f) => f.type.startsWith("image/")).map(fileToAttachment));
    if (newAttachments.length > 0) onAttachmentsChange?.([...(attachments ?? []), ...newAttachments]);
    e.target.value = "";
  }

  function selectCommand(cmd: string) {
    onSlashCommand(cmd);
    onInputChange("");
    textareaRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (mentionPopup && !e.nativeEvent.isComposing && mentionPopupRef.current?.handleKey(e)) { e.preventDefault(); return; }
    if (menuOpen && matches.length > 0) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMenuActiveIdx((i) => (i + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMenuActiveIdx((i) => (i - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); const sel = matches[menuActiveIdx]; if (sel) selectCommand(sel.command); return; }
      if (e.key === "Escape") { e.preventDefault(); onInputChange(""); return; }
    }
    // Backspace at offset 0 with chips → remove last chip.
    if (e.key === "Backspace") {
      const ta = textareaRef.current;
      if (ta && ta.selectionStart === 0 && ta.selectionEnd === 0 && mentions.length > 0) {
        e.preventDefault();
        onMentionsChange((prev) => prev.slice(0, -1));
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSend && !e.nativeEvent.isComposing) onSend();
    }
  }

  const suggestions = [
    { icon: "bug", text: t("agent.suggestionFix") },
    { icon: "tree-structure", text: t("agent.suggestionExplain") },
    { icon: "check-circle", text: t("agent.suggestionTests") },
  ] as const;

  return (
    <div className="flex h-full flex-col bg-[var(--m-bg)]">
      <ReplyAnnouncer messages={messages} busy={isRunning} />
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroll.ref} role="region" aria-label={t("access.conversation")} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-3.5 py-6 outline-none [scrollbar-gutter:stable_both-edges]">
        {/* Centred column, like the chat view: the conversation is the page. */}
        <div className="mx-auto w-full max-w-[760px]">
        {messages.length === 0 && !isRunning && (
          <div className="flex min-h-[50vh] flex-col justify-center">
            <MarvenLogo size={40} decorative className="-ms-1.5" />
            <h2 className="mt-4 text-page font-semibold text-[var(--m-text)]">{t("agent.emptyTitle")}</h2>
            <p className="mt-1.5 max-w-[520px] text-body text-[var(--m-text-muted)]">{t("agent.emptyHint")}</p>
            {access === "read-only" && (
              <p className="mt-3 max-w-[520px] text-ui text-[var(--m-warn)]">
                {t("agent.access.emptyReadOnly", { folder: folderName })}{" "}
                <button type="button" onClick={() => onAccessChange?.("ask-before-write")} className="rounded-sm font-medium underline underline-offset-2 transition-colors hover:text-[var(--m-text)]">
                  {t("agent.access.allow")}
                </button>
              </p>
            )}
            <div className="mt-6 flex flex-col items-start gap-1.5">
              {suggestions.map(({ icon, text }) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => onInputChange(text)}
                  className="flex max-w-full items-center gap-2.5 rounded-xl bg-[var(--m-surface-2)] px-3.5 py-2.5 text-start text-ui text-[var(--m-text)] transition-colors duration-150 hover:bg-[var(--m-surface-3)] active:bg-[var(--m-surface-2)]"
                >
                  <Icon name={icon} className="text-[var(--m-text-muted)]" />
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-4">
          {messages.map((msg) => {
            // The task list has its own place above the message box.
            const steps = (msg.toolCalls ?? []).filter((tc) => tc.tool !== TASK_LIST_TOOL || !parseTaskList(tc.args));
            // A turn that has only just started: the mark below stands for it.
            if (msg.role === "assistant" && !msg.content && steps.length === 0) return null;
            return (
              <ErrorBoundary key={msg.id} resetKey={msg}>
                {msg.isSummary ? (
                  <div className="flex items-center gap-3 py-1 text-caption text-[var(--m-text-faint)]">
                    <div className="h-px flex-1 bg-[var(--m-border-subtle)]" />
                    <Icon name="list-bullets" className="h-3.5 w-3.5" />
                    <span>{t("panels.agent.summarized")}</span>
                    <div className="h-px flex-1 bg-[var(--m-border-subtle)]" />
                  </div>
                ) : msg.role === "user" ? (
                  editingUserId === msg.id ? (
                    <div className="flex flex-col gap-2">
                      <textarea
                        autoFocus
                        aria-label={t("versions.edit")}
                        dir="auto"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            saveEdit(msg);
                          }
                          if (e.key === "Escape") {
                            setEditingUserId(null);
                            setEditDraft("");
                          }
                        }}
                        rows={3}
                        disabled={isRunning}
                        className="field-sizing-content max-h-[50vh] min-h-[5.5rem] w-full resize-none rounded-2xl border border-[var(--m-accent)]/50 bg-[var(--m-surface-2)] px-4 py-3 text-body text-[var(--m-text)] outline-none focus:border-[var(--m-accent)] disabled:opacity-50"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => { setEditingUserId(null); setEditDraft(""); }}
                          className={quietButton}
                        >
                          {t("common.cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={isRunning || !editDraft.trim()}
                          onClick={() => saveEdit(msg)}
                          className={mainButton}
                        >
                          {t("panels.agent.saveResend")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="group flex flex-col items-end gap-1">
                      <div className="max-w-[82%] rounded-2xl bg-[var(--m-surface-2)] px-4 py-2.5 text-body text-[var(--m-text)]">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mb-2 flex flex-wrap gap-1.5">
                            {msg.attachments.map((att, i) => (
                              <img key={i} src={att.base64} alt={att.name} className="max-h-32 max-w-[200px] rounded-lg object-cover" />
                            ))}
                          </div>
                        )}
                        <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{msg.content}</p>
                      </div>
                      <MessageActions
                        side="user"
                        pinned={msg.id === newestAskId}
                        text={msg.content}
                        disabled={isRunning}
                        onEdit={onEditUserMessage && (() => {
                          setEditingUserId(msg.id);
                          setEditDraft(msg.content);
                        })}
                      />
                    </div>
                  )
                ) : (
                  <div className="group flex min-w-0 flex-col">
                    {steps.length > 0 && (
                      <div className="-mx-2 flex flex-col gap-0.5">
                        {steps.map((tc) => (
                          <ToolCallCard key={tc.callId} toolCall={tc} onApprove={onApproveToolCall} />
                        ))}
                      </div>
                    )}
                    {msg.content && (
                      <div dir="auto" className={`prose min-w-0 max-w-none text-body text-[var(--m-text)] ${steps.length > 0 ? "mt-3" : ""}`}>
                        <ReplyMarkdown preferredBrowser={preferredBrowser}>{msg.content}</ReplyMarkdown>
                      </div>
                    )}
                    {/* The row's place is kept while the reply is written, so nothing moves when it ends. */}
                    {msg.content && (
                      <div className="mt-1 h-7">
                        {!(isRunning && msg === lastMessage) && (
                          <MessageActions
                            side="reply"
                            pinned={msg.id === newestReplyId}
                            text={msg.content}
                            reading={readingId === msg.id}
                            onReadAloud={() => onReadAloud(msg.id, msg.content)}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
              </ErrorBoundary>
            );
          })}

          {(isRunning || finished) && (
            <div className="flex h-6 items-center gap-2.5 text-ui text-[var(--m-text-muted)]">
              <MarvenLogo size={22} className="-ms-[3px]" thinking={isRunning && !waiting} decorative />
              {isRunning && !waiting && t("panels.agent.running")}
            </div>
          )}

          {stoppedByReadOnly && (
            <div className="flex items-start gap-3 rounded-xl bg-[var(--m-warn)]/10 px-4 py-3 text-ui text-[var(--m-text)]">
              <Icon name={access === "read-only" ? "lock" : "lock-open"} className="mt-px text-[var(--m-warn)]" />
              <div className="min-w-0">
                <p className="font-medium">{t(access === "read-only" ? "agent.access.blockedTitle" : "agent.access.allowedTitle", { folder: folderName })}</p>
                <p className="mt-0.5 text-[var(--m-text-muted)]">{t(access === "read-only" ? "agent.access.blockedBody" : "agent.access.allowedBody")}</p>
                <button type="button" onClick={onAllowEdits} className={`mt-2.5 ${mainButton}`}>
                  {t(access === "read-only" ? "agent.access.allowAndContinue" : "agent.access.continue")}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="flex min-w-0 items-start gap-3 rounded-xl bg-[var(--m-danger)]/10 px-4 py-3 text-ui text-[var(--m-text)]">
              <Icon name="warning-circle" className="mt-px text-[var(--m-danger)]" />
              <p dir="auto" className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{error}</p>
            </div>
          )}
        </div>

        </div>
      </div>
      <JumpToLatest show={scroll.away} onClick={scroll.toLatest} />
      </div>

      <div className="bg-[var(--m-bg)] px-5 pt-2 pb-4">
        <div className="mx-auto w-full max-w-[760px]">
        {tasks && <AgentTaskList key={conversationId ?? ""} tasks={tasks} running={isRunning} />}
        <div
          className="on-raised @container relative flex flex-col rounded-2xl border border-[var(--m-border)] bg-[var(--m-composer)] transition-colors focus-within:border-[var(--m-text-faint)]"
          onDrop={async (e) => {
            e.preventDefault();
            const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
            const newAttachments = await Promise.all(files.map(fileToAttachment));
            if (newAttachments.length > 0) onAttachmentsChange?.([...(attachments ?? []), ...newAttachments]);
          }}
          onDragOver={(e) => e.preventDefault()}
        >
          <QueuedMessages
            label={t("agent.queued")}
            messages={queued}
            onEdit={(id) => { onEditQueued?.(id); textareaRef.current?.focus(); }}
            onRemove={onRemoveQueued}
          />
          {attachments && attachments.length > 0 && (
            <div className="flex flex-wrap gap-2.5 px-4 pt-3">
              {attachments.map((att, i) => (
                <div key={i} className="relative">
                  <img src={att.base64} alt={att.name} className="h-14 w-14 rounded-lg object-cover" />
                  <button
                    type="button"
                    onClick={() => onAttachmentsChange?.(attachments.filter((_, j) => j !== i))}
                    aria-label={t("input.removeFile", { name: att.name })}
                    title={t("input.removeFile", { name: att.name })}
                    className="absolute -end-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--m-text)] text-[var(--m-bg)] transition-opacity after:absolute after:-inset-1 hover:opacity-85"
                  >
                    <Icon name="x" className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {mentions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-4 pt-3">
              {mentions.map((m, i) => (
                <MentionChip
                  key={`${m.kind}-${i}`}
                  mention={m}
                  onRemove={() => onMentionsChange((prev) => prev.filter((_, j) => j !== i))}
                />
              ))}
            </div>
          )}
          {mentionPopup && (
            <MentionPopup
              ref={mentionPopupRef}
              boxRef={textareaRef}
              anchor={mentionPopup.anchor}
              query={mentionPopup.query}
              workspaceFiles={workspaceFilePaths}
              onPick={pickMention}
              onClearQuery={() => replaceMentionText("@")}
              onClose={dismissMention}
            />
          )}
          <div className="relative">
            {menuOpen && (
              <SlashMenu
                query={query}
                activeIndex={menuActiveIdx}
                commands={AGENT_SLASH_COMMANDS}
                onSelect={selectCommand}
                onSetActive={setMenuActiveIdx}
              />
            )}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => { onInputChange(e.target.value); setTimeout(updateMentionTrigger, 0); }}
              onKeyUp={updateMentionTrigger}
              onClick={updateMentionTrigger}
              onBlur={(e) => {
                // Codebase and Web move the focus into the menu's own field.
                if (!(e.relatedTarget as Element | null)?.closest?.("[data-mention-menu]")) setMentionPopup(null);
              }}
              onKeyDown={handleKeyDown}
              onPaste={async (e) => {
                const items = Array.from(e.clipboardData.items).filter((item) => item.type.startsWith("image/"));
                if (items.length === 0) return;
                e.preventDefault();
                const files = items.map((item) => item.getAsFile()).filter(Boolean) as File[];
                const newAttachments = await Promise.all(files.map(fileToAttachment));
                onAttachmentsChange?.([...(attachments ?? []), ...newAttachments]);
              }}
              rows={1}
              placeholder={t("agent.placeholder")}
              className="field-sizing-content block max-h-40 w-full resize-none overflow-y-auto border-0 bg-transparent px-4 pt-3 text-body text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none disabled:opacity-40"
            />
          </div>

          <div className="flex min-w-0 items-center gap-0.5 px-2 pt-1.5 pb-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleFileChange}
            />
            <IconButton icon="image" size="md" label={t("input.attachImage")} onClick={() => fileInputRef.current?.click()} className={TIGHT} />
            <ModelSelector
              provider={provider}
              selectedModel={selectedModel}
              onSelect={onModelSelect}
            />
            {access && onAccessChange && <AgentAccessMenu access={access} folder={folderName} onChange={onAccessChange} />}
            <IconButton
              icon="list-checks"
              size="md"
              label={t("approval.plan")}
              title={planMode ? t("panels.agent.planOn") : t("panels.agent.planOff")}
              pressed={!!planMode}
              onClick={() => onPlanModeChange?.(!planMode)}
              className={TIGHT}
              iconClassName={planMode ? "text-[var(--m-accent)]" : ""}
            />
            {liteAgentMode === true && (
              <span
                className="shrink-0 rounded-md bg-[var(--m-warn)]/10 px-1.5 py-0.5 text-caption font-medium text-[var(--m-warn)] @max-xs:hidden"
                title={t("panels.agent.liteHint")}
              >
                {t("panels.agent.lite")}
              </span>
            )}
            <UsageIndicator usage={tokenUsage} provider={provider} model={selectedModel} align="left" />
            <div className="ms-auto flex shrink-0 items-center gap-0.5 ps-1">
              {isVoiceSupported && (
                <IconButton
                  {...voiceHandlers}
                  icon={listening ? "stop-fill" : "microphone"}
                  size="md"
                  label={listening ? t("companion.listening") : t("panels.agent.voice")}
                  className={`${TIGHT} ${listening ? "bg-[var(--m-danger)]/15" : ""}`}
                  iconClassName={listening ? "text-[var(--m-danger)]" : ""}
                />
              )}
              {isRunning && (
                // The one solid button, unless there is something to send for after.
                <button
                  type="button"
                  onClick={onStop}
                  aria-label={t("panels.agent.stop")}
                  title={t("panels.agent.stop")}
                  className={`${ROUND_BUTTON} ${canSend ? "bg-[var(--m-surface-3)] text-[var(--m-text)]" : "bg-[var(--m-accent)] text-[var(--m-bg)]"}`}
                >
                  <Icon name="stop-fill" className="h-3.5 w-3.5" />
                </button>
              )}
              {(!isRunning || canSend) && (
                <button
                  type="button"
                  onClick={onSend}
                  disabled={!canSend}
                  aria-label={t(isRunning ? "agent.sendNext" : "input.send")}
                  title={t(isRunning ? "agent.sendNext" : "input.send")}
                  className={`${ROUND_BUTTON} bg-[var(--m-accent)] text-[var(--m-bg)]`}
                >
                  <Icon name="arrow-up" />
                </button>
              )}
            </div>
          </div>
        </div>

        </div>
      </div>
    </div>
  );
}
