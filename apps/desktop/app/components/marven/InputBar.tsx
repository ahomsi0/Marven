"use client";

import { useHoldToTalk } from "@/hooks/useHoldToTalk";
import { useMenuKeys } from "@/hooks/useMenuKeys";
import { KeyboardEvent, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { VoiceState } from "@/hooks/useVoice";
import type { AIProvider, DocAttachment, ImageAttachment, PromptTemplate } from "@/types";
import { SlashMenu, SLASH_COMMANDS } from "@/app/components/marven/SlashMenu";
import { ModelSelector } from "@/app/components/marven/ModelSelector";
import { QueuedMessages } from "@/app/components/marven/QueuedMessages";
import { UsageIndicator } from "@/app/components/marven/UsageIndicator";
import { IconButton } from "@/app/components/marven/IconButton";
import { Icon } from "@/app/components/marven/Icons";
import { menuClass, menuIcon, menuItem } from "@/app/components/marven/settings/styles";
import type { TokenUsage } from "@/types";
import { useT } from "@/lib/i18n";
import { showNotice } from "@/lib/notices";
import { useVisionSupport } from "@/hooks/useVisionSupport";
import { ATTACH_PAGE_EVENT, cleanPageDetail, pageChipTitle, pageToDocAttachment } from "@/lib/pageAttachment";

const ALLOWED_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

const ROUND_BUTTON =
  "ms-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition duration-150 hover:opacity-90 active:scale-[0.92] disabled:cursor-not-allowed disabled:opacity-35";

export interface InputBarHandle {
  /** Puts the cursor at the end of the text. */
  focus: () => void;
  /** Opens the file dialog for a document. */
  pickDocument: () => void;
}

interface InputBarProps {
  ref?: Ref<InputBarHandle>;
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
  ref,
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

  // After the next paint: the text, or the chat itself, may only now be on its way in.
  function focusAtEnd() {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }
  useImperativeHandle(ref, () => ({ focus: focusAtEnd, pickDocument: () => docFileInputRef.current?.click() }), []);

  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  useMenuKeys(addMenuRef, addOpen, () => setAddOpen(false));
  useEffect(() => {
    if (!addOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!addRef.current?.contains(e.target as Node)) setAddOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [addOpen]);

  const canSend = !docUploading && (!!value.trim() || !!attachments?.length || !!docs?.length);
  function send() {
    if (!canSend) return;
    onSend();
    textareaRef.current?.focus();
  }
  const isListening = voiceState === "command-listening";
  const micLabel = isListening ? t("input.stopListening") : t("input.startVoice");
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
      focusAtEnd();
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
      <div className="on-raised rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface-2)] transition-colors focus-within:border-[var(--m-text-faint)]">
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
        <QueuedMessages
          label={t("input.queued")}
          messages={queued}
          onEdit={(id) => { onEditQueued?.(id); textareaRef.current?.focus(); }}
          onRemove={onRemoveQueued}
        />

        {/* Attachment preview strip */}
        {attachments && attachments.length > 0 && (
          <div className="flex flex-wrap gap-2.5 px-4 pt-3">
            {attachments.map((att, i) => (
              <div key={`${att.name}-${att.base64.slice(-8)}`} className="relative">
                <img
                  src={att.base64}
                  alt={att.name}
                  title={att.name}
                  className="h-14 w-14 rounded-lg object-cover"
                />
                <button
                  type="button"
                  aria-label={t("input.removeFile", { name: att.name })}
                  title={t("input.removeFile", { name: att.name })}
                  onClick={() =>
                    onAttachmentsChange?.(attachments.filter((_, j) => j !== i))
                  }
                  className="absolute -end-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--m-text)] text-[var(--m-bg)] transition-opacity after:absolute after:-inset-1 hover:opacity-85"
                >
                  <Icon name="x" className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {hasImages && modelSeesImages === false && (
          <p role="status" className="flex items-start gap-2 px-4 pt-2 text-ui text-[var(--m-text)]">
            <Icon name="warning" className="mt-px text-[var(--m-warn)]" />
            <span>{t("input.imagesNotSent")}</span>
          </p>
        )}

        {/* Doc chip strip */}
        {docs && docs.length > 0 && (
          <div className="flex flex-wrap gap-2 px-4 pt-3">
            {docs.map((doc, i) => (
              <div
                key={`${doc.name}-${i}`}
                className="flex h-8 max-w-[220px] items-center gap-1.5 rounded-md bg-[var(--m-surface-3)] ps-2"
              >
                <Icon name="file-text" className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
                <span dir="auto" title={doc.name} className="truncate text-ui text-[var(--m-text)]">{doc.name}</span>
                <button
                  type="button"
                  aria-label={t("input.removeFile", { name: doc.name })}
                  title={t("input.removeFile", { name: doc.name })}
                  onClick={() => onDocsChange?.(docs.filter((_, j) => j !== i))}
                  className="ms-auto flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-[var(--m-text-muted)] transition-colors hover:text-[var(--m-text)]"
                >
                  <Icon name="x" className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {docUploading && (
          <div className="px-4 pt-2 text-ui text-[var(--m-text-muted)]">{t("input.extracting")}</div>
        )}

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
          className="block max-h-40 w-full resize-none bg-transparent px-4 pt-3 text-body text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)]"
          style={{ height: "auto" }}
        />

        <div className="flex items-center gap-0.5 px-2 pb-2 pt-1.5">
          <div ref={addRef} className="relative shrink-0">
            <IconButton
              icon="plus"
              size="md"
              label={t("input.add")}
              aria-haspopup="menu"
              aria-expanded={addOpen}
              onClick={() => setAddOpen((open) => !open)}
            />
            {addOpen && (
              <div
                ref={addMenuRef}
                role="menu"
                aria-label={t("input.add")}
                className={`absolute bottom-full start-0 z-50 mb-1.5 whitespace-nowrap ${menuClass}`}
              >
                <button type="button" role="menuitem" onClick={() => { setAddOpen(false); fileInputRef.current?.click(); }} className={menuItem}>
                  <Icon name="image" className={menuIcon} />
                  {t("input.attachImage")}
                </button>
                <button type="button" role="menuitem" disabled={docUploading} onClick={() => { setAddOpen(false); docFileInputRef.current?.click(); }} className={menuItem}>
                  <Icon name="file-text" className={menuIcon} />
                  {t("input.attachDocument")}
                </button>
              </div>
            )}
          </div>
          <ModelSelector
            provider={provider}
            selectedModel={selectedModel}
            onSelect={onModelSelect}
          />
          <UsageIndicator usage={tokenUsage} provider={provider} model={selectedModel} align="left" />

          <div className="ms-auto flex shrink-0 items-center gap-0.5 ps-1">
            <IconButton
              icon="waveform"
              size="md"
              label={t("input.wakeWord")}
              title={isVoiceSupported ? voiceError ?? t("input.wakeWord") : t("input.micUnavailable")}
              pressed={wakeEnabled}
              disabled={!isVoiceSupported}
              onClick={onToggleWakeWord}
              iconClassName={wakeEnabled ? (isListening ? "text-[var(--m-danger)]" : "text-[var(--m-accent)]") : ""}
            />
            <IconButton
              icon="speaker-high"
              size="md"
              label={t("input.speakReplies")}
              title={`${t("input.speakReplies")}\n${ttsProvider === "elevenlabs" ? t("input.ttsElevenHint") : t("input.ttsSystemHint")}`}
              pressed={speechEnabled}
              onClick={onToggleSpeech}
              iconClassName={speechEnabled ? "text-[var(--m-accent)]" : ""}
            />
            {isVoiceSupported && (
              <IconButton
                icon={isListening ? "stop-fill" : "microphone"}
                size="md"
                label={micLabel}
                title={sttProvider ? `${micLabel}\n${sttProvider === "local" ? t("input.sttLocalHint") : t("input.sttGroqHint")}` : micLabel}
                {...voiceHandlers}
                className={isListening ? "bg-[var(--m-danger)]/15" : ""}
                iconClassName={isListening ? "text-[var(--m-danger)]" : ""}
              />
            )}
            {isLoading && onStop && (
              // The box's one solid button, unless there is something to send after this reply.
              <button
                type="button"
                aria-label={t("input.stop")}
                title={t("input.stop")}
                onClick={onStop}
                className={`${ROUND_BUTTON} ${canSend ? "bg-[var(--m-surface-3)] text-[var(--m-text)]" : "bg-[var(--m-accent)] text-[var(--m-bg)]"}`}
              >
                <Icon name="stop-fill" className="h-3.5 w-3.5" />
              </button>
            )}
            {(!isLoading || canSend) && (
              <button
                type="button"
                aria-label={isLoading ? t("input.sendNext") : t("input.send")}
                title={isLoading ? t("input.sendNext") : t("input.send")}
                onClick={send}
                disabled={!canSend}
                className={`${ROUND_BUTTON} bg-[var(--m-accent)] text-[var(--m-bg)]`}
              >
                <Icon name="arrow-up" />
              </button>
            )}
          </div>
        </div>
        {/* Last-heard indicator — visible only while wake is on and there's something to show */}
        {wakeEnabled && lastHeard && (
          <div className="flex items-center gap-1.5 px-4 pb-2 text-caption text-[var(--m-text-faint)]">
            <span>{t("input.heard")}</span>
            <bdi className="min-w-0 max-w-[260px] truncate">{lastHeard}</bdi>
          </div>
        )}
      </div>
    </div>
  );
}
