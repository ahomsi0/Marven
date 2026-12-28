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
  const stoppedByReadOnly = !isRunning && !!onAllowEdits && !!lastMessage?.toolCalls?.some((c) => c.blocked);
  const tasks = useMemo(() => visibleTaskList(messages, isRunning), [messages, isRunning]);
  const voiceHandlers = useHoldToTalk(onVoiceClick);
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

  const suggestions = [t("agent.suggestionFix"), t("agent.suggestionExplain"), t("agent.suggestionTests")];

  return (
    <div className="flex h-full flex-col bg-[var(--m-bg)]">
      <ReplyAnnouncer messages={messages} busy={isRunning} />
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroll.ref} role="region" aria-label={t("access.conversation")} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-6 py-6 outline-none">
        {/* Centred column, like the chat view: the conversation is the page. */}
        <div className="mx-auto w-full max-w-[760px]">
        {messages.length === 0 && !isRunning && (
          <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
            <h2 className="text-[20px] font-semibold text-[var(--m-text)]">{t("agent.emptyTitle")}</h2>
            <p className="mt-2 max-w-[460px] text-[13px] leading-relaxed text-[var(--m-text-muted)]">{t("agent.emptyHint")}</p>
            {access === "read-only" && (
              <p className="mt-3 max-w-[460px] text-[13px] leading-relaxed text-[var(--m-warn)]">
                {t("agent.access.emptyReadOnly", { folder: folderName })}{" "}
                <button type="button" onClick={() => onAccessChange?.("ask-before-write")} className="underline underline-offset-2 hover:text-[var(--m-text)]">
                  {t("agent.access.allow")}
                </button>
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onInputChange(s)}
                  className="rounded-md border border-[var(--m-border)] px-3.5 py-1.5 text-[12px] text-[var(--m-text-muted)] transition-colors hover:border-[var(--m-text-faint)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-4">
          {messages.map((msg) => (
            <div key={msg.id}>
              <ErrorBoundary resetKey={msg}>
              {msg.isSummary ? (
                <div className="flex items-center gap-3 py-1">
                  <div className="h-px flex-1 bg-[var(--m-border-subtle)]" />
                  <div className="flex items-center gap-1.5 rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-1">
                    <svg className="h-3 w-3 text-[var(--m-accent)]" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12" />
                    </svg>
                    <span className="text-[12px] text-[var(--m-text-faint)]">{t("panels.agent.summarized")}</span>
                  </div>
                  <div className="h-px flex-1 bg-[var(--m-border-subtle)]" />
                </div>
              ) : (
                <div>
                  {msg.role === "user" ? (
                    <div className="flex justify-end">
                      <div className={`relative group ${editingUserId === msg.id ? "w-full" : "max-w-[min(100%,520px)]"}`}>
                        {editingUserId === msg.id ? (
                          <div className="flex flex-col gap-2">
                            <textarea
                              autoFocus
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey) {
                                  e.preventDefault();
                                  void (async () => {
                                    const t = editDraft.trim();
                                    if (!t || !onEditUserMessage || isRunning) return;
                                    await Promise.resolve(onEditUserMessage(msg.id, t));
                                    setEditingUserId(null);
                                  })();
                                }
                                if (e.key === "Escape") {
                                  setEditingUserId(null);
                                  setEditDraft("");
                                }
                              }}
                              rows={4}
                              disabled={isRunning}
                              className="field-sizing-content max-h-[50vh] min-h-[5.5rem] w-full resize-none rounded-md border border-[var(--m-accent)]/40 bg-[var(--m-surface-2)] px-3 py-2 text-[13px] text-[var(--m-text)] leading-relaxed outline-none focus:border-[var(--m-accent)]/60 disabled:opacity-50"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => { setEditingUserId(null); setEditDraft(""); }}
                                className="rounded-md border border-[var(--m-border)] px-2 py-1 text-[12px] text-[var(--m-text-muted)] hover:text-[var(--m-text)]"
                              >
                                {t("common.cancel")}
                              </button>
                              <button
                                type="button"
                                disabled={isRunning || !editDraft.trim()}
                                onClick={() => {
                                  void (async () => {
                                    const t = editDraft.trim();
                                    if (!t || !onEditUserMessage || isRunning) return;
                                    await Promise.resolve(onEditUserMessage(msg.id, t));
                                    setEditingUserId(null);
                                  })();
                                }}
                                className="rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2 py-1 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20 disabled:opacity-40"
                              >
                                {t("panels.agent.saveResend")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3.5 py-2 text-[13px] text-[var(--m-text)]">
                              {msg.attachments && msg.attachments.length > 0 && (
                                <div className="mb-2 flex flex-wrap gap-1.5">
                                  {msg.attachments.map((att, i) => (
                                    <img key={i} src={att.base64} alt={att.name} className="max-h-32 max-w-[200px] rounded border border-[var(--m-border)] object-cover" />
                                  ))}
                                </div>
                              )}
                              <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                            </div>
                            {onEditUserMessage && (
                              <div className="absolute end-full top-1 me-1.5 z-10 flex gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                                <button
                                  type="button"
                                  disabled={isRunning}
                                  title={t("versions.edit")}
                                  aria-label={t("versions.edit")}
                                  onClick={() => {
                                    setEditingUserId(msg.id);
                                    setEditDraft(msg.content);
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text-muted)] shadow hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] disabled:opacity-30 disabled:cursor-not-allowed"
                                >
                                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487z" />
                                  </svg>
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="group flex min-w-0 flex-col gap-2">
                      {/* The task list has its own place above the message box. */}
                      {(msg.toolCalls ?? []).filter((tc) => tc.tool !== TASK_LIST_TOOL || !parseTaskList(tc.args)).map((tc) => (
                        <ToolCallCard key={tc.callId} toolCall={tc} onApprove={onApproveToolCall} />
                      ))}
                      {msg.content && (
                        <div className="min-w-0">
                          <div dir="auto" className="prose prose-sm min-w-0 max-w-none text-[13px] leading-relaxed text-[var(--m-text)] [&_code]:bg-[var(--m-surface-2)] [&_code]:text-[var(--m-accent)] [&_pre]:bg-[var(--m-surface)] [&_pre]:border [&_pre]:border-[var(--m-border)]">
                          <ReplyMarkdown preferredBrowser={preferredBrowser}>{msg.content}</ReplyMarkdown>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              </ErrorBoundary>
            </div>
          ))}

          {isRunning && messages[messages.length - 1]?.role !== "assistant" && (
            <div className="flex items-center gap-2 text-[12px] text-[var(--m-text-muted)]">
              <span>{t("panels.agent.running")}</span>
              {[0, 1, 2].map((i) => (
                <span key={i} className="inline-block h-1 w-1 rounded-full bg-[var(--m-text-faint)]" />
              ))}
            </div>
          )}

          {stoppedByReadOnly && (
            <div className="rounded-md border border-[var(--m-warn)]/40 bg-[var(--m-warn)]/10 px-3 py-2.5 text-[12px] text-[var(--m-text)]">
              <p className="font-medium">{t(access === "read-only" ? "agent.access.blockedTitle" : "agent.access.allowedTitle", { folder: folderName })}</p>
              <p className="mt-0.5 text-[var(--m-text-muted)]">{t(access === "read-only" ? "agent.access.blockedBody" : "agent.access.allowedBody")}</p>
              <button
                type="button"
                onClick={onAllowEdits}
                className="mt-2 rounded-md bg-[var(--m-accent)] px-2.5 py-1 font-medium text-[var(--m-bg)] hover:opacity-90"
              >
                {t(access === "read-only" ? "agent.access.allowAndContinue" : "agent.access.continue")}
              </button>
            </div>
          )}

          {error && (
            <div className="min-w-0 overflow-auto rounded-md border border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 px-3 py-2 text-[12px] text-[var(--m-danger)]">
              {error}
            </div>
          )}
        </div>

        </div>
      </div>
      <JumpToLatest show={scroll.away} onClick={scroll.toLatest} />
      </div>

      <div className="bg-[var(--m-bg)] px-6 pt-2 pb-4">
        <div className="mx-auto w-full max-w-[760px]">
        {tasks && <AgentTaskList key={conversationId ?? ""} tasks={tasks} running={isRunning} />}
        <div
          className="@container relative flex flex-col rounded-2xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] shadow-sm transition-colors focus-within:border-[var(--m-border)]"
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
            <div className="flex flex-wrap gap-2 border-b border-[var(--m-border-subtle)] px-2.5 py-2">
              {attachments.map((att, i) => (
                <div key={i} className="group relative h-14 w-14 overflow-hidden rounded-md border border-[var(--m-border)]">
                  <img src={att.base64} alt={att.name} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => onAttachmentsChange?.(attachments.filter((_, j) => j !== i))}
                    className="absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          {mentions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-2.5 pt-2 pb-1">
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
              className="block min-h-[44px] w-full resize-none border-0 bg-transparent px-4 pt-3 pb-1 text-[13px] leading-5 text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none disabled:opacity-40"
              style={{ maxHeight: 160, overflowY: "auto" }}
            />
            </div>

            {/* Footer — model, mode and usage on the start side; actions on the end side */}
            <div className="flex min-w-0 items-center gap-1 px-2 pb-2">
              <ModelSelector
                provider={provider}
                selectedModel={selectedModel}
                onSelect={onModelSelect}
              />
              {access && onAccessChange && <AgentAccessMenu access={access} folder={folderName} onChange={onAccessChange} />}
              {liteAgentMode === true && (
                <span
                  className="shrink-0 rounded-sm border border-[var(--m-warn)]/40 bg-[var(--m-warn)]/10 px-1.5 py-[1px] text-[12px] font-medium uppercase tracking-wide text-[var(--m-warn)]"
                  title={t("panels.agent.liteHint")}
                >
                  {t("panels.agent.lite")}
                </span>
              )}
              <UsageIndicator usage={tokenUsage} provider={provider} model={selectedModel} align="left" />
            <div className="ms-auto flex shrink-0 items-center gap-0.5">
              <>
                <button
                  type="button"
                  onClick={() => onPlanModeChange?.(!planMode)}
                  aria-pressed={planMode}
                  title={planMode ? t("panels.agent.planOn") : t("panels.agent.planOff")}
                  aria-label={t("approval.plan")}
                  className={`flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition-colors ${
                    planMode
                      ? "border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/12 text-[var(--m-accent)]"
                      : "text-[var(--m-text-faint)] hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text-muted)]"
                  }`}
                >
                    <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25ZM6.75 12h.008v.008H6.75V12Zm0 3h.008v.008H6.75V15Zm0 3h.008v.008H6.75V18Z" />
                  </svg>
                </button>
                {isVoiceSupported && (
                  <button
                    type="button"
                    {...voiceHandlers}
                    title={voiceState === "command-listening" ? t("companion.listening") : t("panels.agent.voice")}
                    className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                      voiceState === "command-listening"
                        ? "text-[var(--m-danger)] animate-pulse"
                        : "text-[var(--m-text-faint)] hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text-muted)]"
                    }`}
                  >
                    <svg className="h-3.5 w-3.5" fill={voiceState === "command-listening" ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
                    </svg>
                  </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title={t("input.attachImage")}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--m-text-faint)] hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text-muted)]"
                >
                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                </button>
              </>
              {isRunning && (
                <button
                  type="button"
                  onClick={onStop}
                  className="ms-1 flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 text-[var(--m-danger)] transition-colors hover:border-[var(--m-danger)]/40 hover:bg-[var(--m-danger)]/10"
                  title={t("panels.agent.stop")}
                >
                  <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24">
                    <rect x="5" y="5" width="14" height="14" rx="2" />
                  </svg>
                </button>
              )}
              {(!isRunning || canSend) && (
                <button
                  type="button"
                  onClick={onSend}
                  disabled={!canSend}
                  aria-label={t(isRunning ? "agent.sendNext" : "input.send")}
                  title={t(isRunning ? "agent.sendNext" : "input.send")}
                  className="ms-1 flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--m-accent)] text-[var(--m-bg)] transition-opacity hover:opacity-90 disabled:bg-[var(--m-surface-3)] disabled:text-[var(--m-text-faint)]"
                >
                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
                  </svg>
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
