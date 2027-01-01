"use client";

import { useState, useEffect, useLayoutEffect, useRef } from "react";
import type { AIProvider, Message as ChatMessage } from "@/types";
import { useT } from "@/lib/i18n";
import { PROVIDER_LABELS, shortModelName } from "./ModelSelector";
import { RetryModelMenu } from "./RetryModelMenu";
import { ReplyMarkdown } from "./ReplyMarkdown";
import { Icon } from "./Icons";
import { IconButton } from "./IconButton";
import { MessageActions } from "./MessageActions";
import { mainButton, quietButton } from "./settings/styles";
import { opensUp } from "@/lib/menuFit";
import { getSettingsCached } from "@/lib/settingsCache";
import { openSettingsPage } from "@/lib/settingsNav";

/** A ‹ n/m › switcher for an edited / retried message. */
export interface MessageVersionSwitch {
  index: number; // 0-based
  total: number;
  onSelect: (index: number) => void;
}

interface MessageProps {
  message: ChatMessage;
  disabled?: boolean;
  onEdit?: (newContent: string) => void;   // user messages only
  onRetry?: () => void;                     // assistant messages only
  /** Regenerate this reply with another model (this reply only). */
  onRetryWith?: (provider: AIProvider, model: string) => void;
  /** On a failed reply: switch the chat to another model and try again with it. */
  onChangeModel?: (provider: AIProvider, model: string) => void;
  /** The selected chat model, listed first in "Try again with…". */
  currentProvider?: AIProvider;
  currentModel?: string;
  /** Start a new conversation from the thread up to this message. */
  onBranch?: () => void;
  /** Read this reply aloud, or stop if it is the one being read. */
  onReadAloud?: () => void;
  reading?: boolean;
  /** The latest message of its side: its row of buttons stays in view. */
  pinned?: boolean;
  version?: MessageVersionSwitch;
}

function VersionSwitcher({ version, disabled }: { version: MessageVersionSwitch; disabled: boolean }) {
  const { t } = useT();
  const { index, total, onSelect } = version;
  return (
    <div role="group" aria-label={t("versions.position", { current: index + 1, total })} className="flex items-center text-caption text-[var(--m-text-muted)]">
      <IconButton icon="caret-left" label={t("versions.previous")} onClick={() => onSelect(index - 1)} disabled={disabled || index === 0} iconClassName="h-3 w-3 rtl:-scale-x-100" />
      <span className="min-w-[2.25rem] text-center tabular-nums">
        {index + 1} / {total}
      </span>
      <IconButton icon="caret-right" label={t("versions.next")} onClick={() => onSelect(index + 1)} disabled={disabled || index >= total - 1} iconClassName="h-3 w-3 rtl:-scale-x-100" />
    </div>
  );
}

/** A reply that failed: what happened, and the ways out. */
function FailedReply({ message, disabled = false, onRetry, onChangeModel, currentProvider, currentModel, version, onMenuChange }: MessageProps & { onMenuChange: (open: boolean) => void }) {
  const { t } = useT();
  const [menu, setMenu] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  // Near the bottom of the conversation the menu opens upward.
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuUp, setMenuUp] = useState(false);
  useLayoutEffect(() => {
    const box = menuRef.current;
    const button = box?.parentElement;
    if (!menu || !box || !button) return;
    const area = box.closest("main")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    setMenuUp(opensUp(button.getBoundingClientRect(), area, box.offsetHeight));
  }, [menu]);

  useEffect(() => onMenuChange(menu), [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close the open menu on an outside click or Escape.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  // A reply that starts (e.g. after Try again) closes the menu.
  useEffect(() => {
    if (disabled) setMenu(false);
  }, [disabled]);

  return (
    <div className="w-full rounded-xl bg-[var(--m-danger)]/10 px-4 py-3.5">
      <p className="flex items-center gap-2 text-row font-medium text-[var(--m-danger)]">
        <Icon name="warning-circle" />
        {t("chat.replyFailed")}
      </p>
      <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-row text-[var(--m-text)]">{message.content}</p>
      <div ref={barRef} className="mt-3 flex flex-wrap items-center gap-2">
        {onRetry && (
          <button type="button" disabled={disabled} onClick={onRetry} className={quietButton}>{t("chat.tryAgain")}</button>
        )}
        {onRetry && onChangeModel && (
          <div className="relative">
            <button
              type="button"
              disabled={disabled}
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu((open) => !open)}
              className={quietButton}
            >
              {t("chat.changeModel")}
            </button>
            {menu && (
              <div ref={menuRef} className={`absolute start-0 ${menuUp ? "bottom-full mb-1" : "top-full mt-1"} z-50`}>
                <RetryModelMenu
                  currentProvider={currentProvider}
                  currentModel={currentModel}
                  onPick={(p, m) => {
                    setMenu(false);
                    onChangeModel(p, m);
                  }}
                />
              </div>
            )}
          </div>
        )}
        {message.error === "key" && (
          <button type="button" onClick={() => openSettingsPage({ page: "keys-ai" })} className={quietButton}>{t("chat.checkKey")}</button>
        )}
        {version && <VersionSwitcher version={version} disabled={disabled} />}
      </div>
    </div>
  );
}

export function Message(props: MessageProps) {
  const { message, disabled = false, onEdit, onRetry, onRetryWith, currentProvider, currentModel, onBranch, onReadAloud, reading, pinned, version } = props;
  const { t } = useT();
  const isUser = message.role === "user";
  const [menuOpen, setMenuOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(message.content);
  const [preferredBrowser, setPreferredBrowser] = useState<string>("default");

  useEffect(() => {
    let alive = true;
    void getSettingsCached().then((s) => {
      if (alive && typeof s?.preferredBrowser === "string") setPreferredBrowser(s.preferredBrowser);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!isEditing) setEditValue(message.content);
  }, [message.content, isEditing]);

  function handleEditSave() {
    const trimmed = editValue.trim();
    const changed = !!trimmed && trimmed !== message.content.trim();
    // While a reply is coming an edit can't be sent, so it stays in the box.
    if (changed && disabled) return;
    setIsEditing(false);
    if (changed) onEdit?.(trimmed);
  }

  function handleEditCancel() {
    setEditValue(message.content);
    setIsEditing(false);
  }

  const time = (
    <span className="whitespace-nowrap px-1.5">
      {message.timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
    </span>
  );
  const more = onBranch ? [{ icon: "git-branch" as const, label: t("versions.branch"), onClick: onBranch, disabled }] : undefined;
  // One with other versions says so without being pointed at.
  const rowInView = pinned || !!version;

  return (
    // Each message is its own stacking context (the entry animation's
    // transform); lift it while a menu is open so later messages can't cover it.
    <div className={`message-in group flex w-full flex-col ${isUser ? "items-end" : "items-start"} ${menuOpen ? "relative z-20" : ""}`}>
      {isUser && isEditing ? (
        <div className="w-full">
          <textarea
            autoFocus
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); handleEditSave(); }
              if (e.key === "Escape") handleEditCancel();
            }}
            rows={3}
            aria-label={t("versions.edit")}
            dir="auto"
            // Grows with the text, up to half the window.
            className="field-sizing-content block max-h-[50vh] min-h-[5.5rem] w-full resize-none rounded-2xl border border-[var(--m-accent)]/50 bg-[var(--m-surface-2)] px-4 py-3 text-body text-[var(--m-text)] outline-none focus:border-[var(--m-accent)]"
          />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            <span className="me-auto ps-1 text-caption text-[var(--m-text-muted)]">{t("versions.editKeeps")}</span>
            <button
              type="button"
              onClick={handleEditCancel}
              className={quietButton}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleEditSave}
              disabled={disabled}
              className={mainButton}
            >
              {t("versions.saveResend")}
            </button>
          </div>
        </div>
      ) : isUser ? (
        <>
          <div className="max-w-[82%] rounded-2xl bg-[var(--m-surface-2)] px-4 py-2.5">
            {message.docs && message.docs.length > 0 && (
              <div className={`flex flex-wrap gap-1.5 ${message.content ? "mb-2" : ""}`}>
                {message.docs.map((doc, i) => (
                  <div key={i} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-[var(--m-surface-3)] px-2 py-1 text-ui text-[var(--m-text)]">
                    <Icon name="file-text" className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
                    <span dir="auto" title={doc.name} className="truncate">{doc.name}</span>
                  </div>
                ))}
              </div>
            )}
            {message.attachments && message.attachments.length > 0 && (
              <div className={`flex flex-wrap gap-2 ${message.content ? "mb-2 mt-1" : "my-1"}`}>
                {message.attachments.map((att) => (
                  <img
                    key={`${att.name}-${att.base64.slice(-8)}`}
                    src={att.base64}
                    alt={att.name}
                    title={att.name}
                    className="h-16 w-16 rounded-lg object-cover"
                  />
                ))}
              </div>
            )}
            {message.content && (
              <p dir="auto" className="whitespace-pre-wrap break-words text-body text-[var(--m-text)]">{message.content}</p>
            )}
          </div>
          <div className="mt-1">
            <MessageActions
              side="user"
              pinned={rowInView}
              text={message.content}
              onEdit={onEdit && (() => { setEditValue(message.content); setIsEditing(true); })}
              more={more}
              disabled={disabled}
              onMenuChange={setMenuOpen}
            >
              {version && <VersionSwitcher version={version} disabled={disabled} />}
              {time}
            </MessageActions>
          </div>
        </>
      ) : message.error ? (
        <FailedReply {...props} onMenuChange={setMenuOpen} />
      ) : (
        <div className="w-full">
          <div dir="auto" className="prose break-words text-body">
            <ReplyMarkdown preferredBrowser={preferredBrowser}>{message.content}</ReplyMarkdown>
          </div>
          {/* The row's place is kept while the reply is written, so nothing moves when it ends. */}
          <div className="mt-1 h-7">
            {!message.isStreaming && (
              <MessageActions
                side="reply"
                pinned={rowInView}
                text={message.content}
                onRetry={onRetry}
                onRetryWith={onRetryWith}
                currentProvider={currentProvider}
                currentModel={currentModel}
                onReadAloud={onReadAloud}
                reading={reading}
                more={more}
                disabled={disabled}
                onMenuChange={setMenuOpen}
              >
                {version && <VersionSwitcher version={version} disabled={disabled} />}
                {message.model && (
                  <span
                    dir="ltr"
                    title={t("versions.repliedBy", {
                      provider: message.provider ? PROVIDER_LABELS[message.provider] : "",
                      model: message.model,
                    })}
                    className="min-w-0 truncate ps-1.5"
                  >
                    {shortModelName(message.model)}
                  </span>
                )}
                {time}
              </MessageActions>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
