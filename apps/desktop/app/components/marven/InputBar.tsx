"use client";

import { useHoldToTalk } from "@/hooks/useHoldToTalk";
import { KeyboardEvent, useEffect, useRef, useState, Fragment } from "react";
import type { VoiceState } from "@/hooks/useVoice";
import type { AIProvider, DocAttachment, ImageAttachment, PromptTemplate } from "@/types";
import { SlashMenu, SLASH_COMMANDS } from "@/app/components/marven/SlashMenu";
import { ModelSelector } from "@/app/components/marven/ModelSelector";
import { UsageIndicator } from "@/app/components/marven/UsageIndicator";
import type { TokenUsage } from "@/types";
import { useT } from "@/lib/i18n";
import { showNotice } from "@/lib/notices";
import { useVisionSupport } from "@/hooks/useVisionSupport";
import { ATTACH_PAGE_EVENT, cleanPageDetail, pageChipTitle, pageToDocAttachment } from "@/lib/pageAttachment";

const ALLOWED_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

interface InputBarProps {
  value: string;
  isLoading: boolean;
  isVoiceSupported: boolean;
  voiceState: VoiceState;
  placeholder?: string;
  provider: AIProvider;
  selectedModel: string;
  speechEnabled: boolean;
  wakeEnabled: boolean;
  sttProvider?: "local" | "groq" | null;
  ttsProvider?: "system" | "elevenlabs";
  tokenUsage: TokenUsage;
  voiceError: string | null;
  lastHeard: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** Shown while a reply is streaming; Send then queues the message for after it. */
  onStop?: () => void;
  /** Messages waiting for the reply to finish. */
  queued?: { id: string; text: string }[];
  onEditQueued?: (id: string) => void;
  onRemoveQueued?: (id: string) => void;
  onVoiceClick: () => void;
  onSlashCommand?: (cmd: string) => void;
  onModelSelect: (provider: AIProvider, model: string) => void;
  onToggleSpeech: () => void;
  onToggleWakeWord: () => void;
  attachments?: ImageAttachment[];
  onAttachmentsChange?: (attachments: ImageAttachment[]) => void;
  docs?: DocAttachment[];
  onDocsChange?: (docs: DocAttachment[]) => void;
  promptTemplates?: PromptTemplate[];
}

export function InputBar({
  value,
  isLoading,
  isVoiceSupported,
  voiceState,
  placeholder,
  provider,
  selectedModel,
  speechEnabled,
  wakeEnabled,
  sttProvider,
  ttsProvider = "system",
  tokenUsage,
  voiceError,
  lastHeard,
  onChange,
  onSend,
  onStop,
  queued = [],
  onEditQueued,
  onRemoveQueued,
  onVoiceClick,
  onSlashCommand,
  onModelSelect,
  onToggleSpeech,
  onToggleWakeWord,
  attachments,
  onAttachmentsChange,
  docs,
  onDocsChange,
  promptTemplates,
}: InputBarProps) {
  const voiceHandlers = useHoldToTalk(onVoiceClick);
  const { t } = useT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docFileInputRef = useRef<HTMLInputElement>(null);
  const [docUploading, setDocUploading] = useState(false);
  const canSend = !docUploading && (!!value.trim() || !!attachments?.length || !!docs?.length);
  function send() {
    if (!canSend) return;
    onSend();
    textareaRef.current?.focus();
  }
  const isListening = voiceState === "command-listening";
  const hasImages = !!attachments && attachments.length > 0;
  // null for cloud providers (unchanged behaviour) and while still checking.
  const modelSeesImages = useVisionSupport(provider, selectedModel, hasImages);

  const menuOpen = value.startsWith("/") && !value.includes(" ");
  const query = menuOpen ? value.slice(1) : "";
  const builtinMatches = SLASH_COMMANDS.filter((c) => c.command.slice(1).startsWith(query));
  const templateMatches = (promptTemplates ?? []).filter((t) => t.trigger.startsWith(query));
  const matches = [...builtinMatches, ...templateMatches];
  const [menuActiveIdx, setMenuActiveIdx] = useState(0);

  useEffect(() => { setMenuActiveIdx(0); }, [query]);

  // "Ask Marven about this page" from the in-app browser toolbar: attach the
  // page as an (untrusted) document, prefill the prompt if the input is empty.
  // The ref keeps the listener on the latest props without re-subscribing.
  const pageTargetRef = useRef({ value, docs, onChange, onDocsChange, t });
  pageTargetRef.current = { value, docs, onChange, onDocsChange, t };
  useEffect(() => {
    const onAttachPage = (event: Event) => {
      const detail = cleanPageDetail((event as CustomEvent).detail);
      if (!detail) return;
      const { value, docs, onChange, onDocsChange, t } = pageTargetRef.current;
      const doc = pageToDocAttachment(detail, t("input.pageAttachment", { title: pageChipTitle(detail) }));
      // Asking again about the same page replaces its earlier attachment.
      onDocsChange?.([...(docs ?? []).filter((d) => d.name !== doc.name), doc]);
      if (detail.prompt && !value.trim()) onChange(detail.prompt);
      // The chat may only now be coming back into view (browser was expanded).
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    };
    window.addEventListener(ATTACH_PAGE_EVENT, onAttachPage);
    return () => window.removeEventListener(ATTACH_PAGE_EVENT, onAttachPage);
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [value]);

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

  async function addFiles(files: FileList | File[]) {
    const imageFiles = Array.from(files).filter(
      (f) => ALLOWED_MIME_TYPES.includes(f.type as typeof ALLOWED_MIME_TYPES[number]) && f.size <= MAX_BYTES
    );
    if (!imageFiles.length) return;
    const newAttachments = await Promise.all(imageFiles.map(fileToAttachment));
    onAttachmentsChange?.([...(attachments ?? []), ...newAttachments]);
  }

  async function addDocFiles(files: FileList | File[]) {
    const docFiles = Array.from(files).filter(
      (f) =>
        f.type === "application/pdf" ||
        f.type ===
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    if (!docFiles.length) return;
    setDocUploading(true);
    try {
      const results = await Promise.all(
        docFiles.map(async (file) => {
          try {
            const fd = new FormData();
            fd.append("file", file);
            const res = await fetch("/api/chat/parse-document", { method: "POST", body: fd });
            if (!res.ok) throw new Error(await res.text());
            const { text } = await res.json();
            return { name: file.name, text, mimeType: file.type } as DocAttachment;
          } catch {
            showNotice({ tone: "error", text: t("chat.docUnreadable", { name: file.name }) });
            return null;
          }
        })
      );
      const read = results.filter((doc) => doc !== null);
      if (read.length > 0) onDocsChange?.([...(docs ?? []), ...read]);
    } finally {
      setDocUploading(false);
    }
  }

  function selectCommand(cmd: string) {
    if (cmd.startsWith("/template:")) {
      const trigger = cmd.slice("/template:".length);
      const tmpl = promptTemplates?.find((t) => t.trigger === trigger);
      if (tmpl) {
        onChange(tmpl.prompt);
        textareaRef.current?.focus();
        return;
      }
    }
    onSlashCommand?.(cmd);
    onChange("");
    textareaRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (menuOpen && matches.length > 0) {
      if (event.key === "ArrowDown") { event.preventDefault(); setMenuActiveIdx((i) => (i + 1) % matches.length); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setMenuActiveIdx((i) => (i - 1 + matches.length) % matches.length); return; }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); const sel = matches[menuActiveIdx]; if (sel) { const cmd = "command" in sel ? sel.command : `/template:${sel.trigger}`; selectCommand(cmd); } return; }
      if (event.key === "Escape") { event.preventDefault(); onChange(""); return; }
    }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (!event.nativeEvent.isComposing) send(); }
  }

  return (
    <div
      className="relative"
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => {
        e.preventDefault();
        await addFiles(e.dataTransfer.files);
        await addDocFiles(e.dataTransfer.files);
      }}
    >
      {menuOpen && (
        <SlashMenu
          query={query}
          activeIndex={menuActiveIdx}
          promptTemplates={promptTemplates}
          onSelect={selectCommand}
          onSetActive={setMenuActiveIdx}
        />
      )}
      <div className="rounded-xl bg-[var(--m-surface)] border border-[var(--m-border-subtle)] shadow-sm transition-all focus-within:border-[var(--m-text-faint)]">
        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={async (e) => {
            if (e.target.files) await addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={docFileInputRef}
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          multiple
          className="hidden"
          onChange={async (e) => {
            if (e.target.files) await addDocFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {/* Written while a reply was coming */}
        {queued.length > 0 && (
          <ul aria-label={t("input.queued")} className="border-b border-[var(--m-border-subtle)] px-3 py-1.5">
            {queued.map((message) => (
              <li key={message.id} className="flex items-center gap-2 text-[12px] text-[var(--m-text-muted)]">
                <button
                  type="button"
                  onClick={() => { onEditQueued?.(message.id); textareaRef.current?.focus(); }}
                  aria-label={t("input.editQueued", { text: message.text })}
                  title={t("input.editQueued", { text: message.text })}
                  className="min-w-0 flex-1 truncate py-0.5 text-start hover:text-[var(--m-text)]"
                >
                  <span className="text-[var(--m-text-faint)]">{t("input.queued")}: </span>
                  <bdi>{message.text}</bdi>
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveQueued?.(message.id)}
                  aria-label={t("input.removeQueued", { text: message.text })}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Attachment preview strip */}
        {attachments && attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-2">
            {attachments.map((att, i) => (
              <div key={`${att.name}-${att.base64.slice(-8)}`} className="relative">
                <img
                  src={att.base64}
                  alt={att.name}
                  title={att.name}
                  className="h-11 w-11 rounded object-cover border border-[var(--m-border)]"
                />
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  onClick={() =>
                    onAttachmentsChange?.(attachments.filter((_, j) => j !== i))
                  }
                  className="absolute -top-1.5 -end-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--m-surface-3)] text-[var(--m-text)] text-[9px] hover:bg-[var(--m-border)]"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {hasImages && modelSeesImages === false && (
          <p role="status" className="flex items-start gap-1.5 px-3 pt-1.5 text-[12px] leading-4 text-[var(--m-text-muted)]">
            <svg className="mt-px h-3 w-3 shrink-0 text-[var(--m-accent)]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
            </svg>
            <span>{t("input.imagesNotSent")}</span>
          </p>
        )}

        {/* Doc chip strip */}
        {docs && docs.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-2">
            {docs.map((doc, i) => (
              <div
                key={`${doc.name}-${i}`}
                className="flex max-w-[180px] items-center gap-1.5 rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1"
              >
                <svg className="h-3.5 w-3.5 shrink-0 text-[var(--m-accent)]" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
                </svg>
                <span className="truncate text-[12px] text-[var(--m-text-muted)]">{doc.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${doc.name}`}
                  onClick={() => onDocsChange?.(docs.filter((_, j) => j !== i))}
                  className="ms-auto shrink-0 text-[var(--m-text-faint)] hover:text-[var(--m-danger)]"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {docUploading && (
          <div className="px-3 pt-2 text-[12px] text-[var(--m-text-faint)]">{t("input.extracting")}</div>
        )}

        {/* Input row */}
          <div className="flex items-end gap-1.5 p-1.5">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={async (e) => {
              const items = Array.from(e.clipboardData.items);
              const imageItems = items.filter((item) => item.type.startsWith("image/"));
              if (!imageItems.length) return;
              e.preventDefault();
              const files = imageItems
                .map((item) => item.getAsFile())
                .filter(Boolean) as File[];
              await addFiles(files);
            }}
            placeholder={placeholder ?? t("input.placeholder")}
            className="max-h-32 min-h-[34px] flex-1 resize-none rounded-md bg-transparent px-2.5 py-1.5 text-[13px] leading-6 text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] disabled:opacity-60"
            style={{ height: "auto" }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title={t("input.attachImage")}
            className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center text-[var(--m-text-muted)] transition-all hover:text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-30"
          >
            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.81 7.81a1.5 1.5 0 002.112 2.13" />
            </svg>
          </button>

          <button
            type="button"
            onClick={() => docFileInputRef.current?.click()}
            title={t("input.attachDocument")}
            disabled={docUploading}
            className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center text-[var(--m-text-muted)] transition-all hover:text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-30"
          >
            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
            </svg>
          </button>

          {isVoiceSupported && (
            <button
              type="button"
              {...voiceHandlers}
              className={`h-8 w-8 shrink-0 rounded-md transition-all flex items-center justify-center ${
                isListening
                  ? "bg-[var(--m-danger)]/10 border border-[var(--m-danger)]/40 text-[var(--m-danger)]"
                  : "text-[var(--m-text-muted)] hover:text-[var(--m-text)] hover:bg-[var(--m-surface-2)]"
              }`}
              title={isListening ? t("input.stopListening") : t("input.startVoice")}
            >
              {isListening ? (
                <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
              ) : (
                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                </svg>
              )}
            </button>
          )}

          {isLoading && onStop && (
            // Same look as the agent panel's stop button.
            <button
              type="button"
              aria-label={t("input.stop")}
              title={t("input.stop")}
              onClick={onStop}
              className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center border border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 text-[var(--m-danger)] transition-colors hover:border-[var(--m-danger)]/40 hover:bg-[var(--m-danger)]/10"
            >
              <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24">
                <rect x="5" y="5" width="14" height="14" rx="2" />
              </svg>
            </button>
          )}
          {(!isLoading || canSend) && (
            <button
              type="button"
              aria-label={isLoading ? t("input.sendNext") : t("input.send")}
              title={isLoading ? t("input.sendNext") : t("input.send")}
              onClick={send}
              disabled={!canSend}
              className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center bg-[var(--m-accent)]/10 border border-[var(--m-accent)]/30 text-[var(--m-accent)] transition-all hover:bg-[var(--m-accent)]/20 hover:border-[var(--m-accent)]/50 disabled:cursor-not-allowed disabled:opacity-25"
            >
              <svg className="h-3.5 w-3.5 rtl:-scale-x-100" fill="none" stroke="currentColor" strokeWidth={2.3} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.25 20.75L20.75 12L3.25 3.25V9.25L13 12L3.25 14.75V20.75Z" />
              </svg>
            </button>
          )}
        </div>

        {/* Bottom strip */}
        <div className="flex items-center border-t border-[var(--m-border-subtle)] px-2.5 py-1">
          <ModelSelector
            provider={provider}
            selectedModel={selectedModel}
            onSelect={onModelSelect}
          />
          <UsageIndicator usage={tokenUsage} provider={provider} model={selectedModel} align="left" />

          <div className="ms-auto flex items-center">
            {isVoiceSupported && sttProvider && (
              <span
                title={sttProvider === "local" ? t("input.sttLocalHint") : t("input.sttGroqHint")}
                className="me-1 rounded border border-[var(--m-border-subtle)] px-1 py-px text-[12px] uppercase tracking-[0.12em] text-[var(--m-text-faint)]"
              >
                {sttProvider === "local" ? t("input.sttLocal") : "Groq"}
              </span>
            )}
            <span
              title={ttsProvider === "elevenlabs" ? t("input.ttsElevenHint") : t("input.ttsSystemHint")}
              className="me-1 rounded border border-[var(--m-border-subtle)] px-1 py-px text-[12px] uppercase tracking-[0.12em] text-[var(--m-text-faint)]"
            >
              {ttsProvider === "elevenlabs" ? "11Labs" : t("input.ttsSystem")}
            </span>
            <button
              type="button"
              onClick={onToggleSpeech}
              className={`px-1.5 py-0.5 text-[12px] transition-all ${
                speechEnabled ? "text-[var(--m-accent)]" : "text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
              }`}
            >
              {speechEnabled ? t("input.ttsOn") : t("input.ttsOff")}
            </button>
            <span className="text-[var(--m-border-subtle)] text-[12px]">/</span>
            <button
              type="button"
              onClick={onToggleWakeWord}
              disabled={!isVoiceSupported}
              title={voiceError ?? undefined}
              className={`px-1.5 py-0.5 text-[12px] transition-all disabled:opacity-30 ${
                wakeEnabled
                  ? voiceState === "command-listening" ? "text-[var(--m-danger)]" : "text-[var(--m-accent)]"
                  : "text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
              }`}
            >
              {isVoiceSupported ? (wakeEnabled ? t("input.wakeOn") : t("input.wakeOff")) : t("input.micUnavailable")}
            </button>
          </div>
        </div>
        {/* Last-heard indicator — visible only while wake is on and there's something to show */}
        {wakeEnabled && lastHeard && (
          <div className="flex items-center gap-1 px-3 pb-1">
            <span className="text-[12px] uppercase tracking-[0.1em] text-[var(--m-text-faint)]">{t("input.heard")}</span>
            <span className="max-w-[260px] truncate text-[12px] italic text-[var(--m-text-faint)]">{lastHeard}</span>
          </div>
        )}
      </div>
    </div>
  );
}
