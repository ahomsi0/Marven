"use client";

import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { AIProvider, Message as ChatMessage } from "@/types";
import { useT } from "@/lib/i18n";
import { PROVIDER_LABELS, shortModelName } from "./ModelSelector";
import { RetryModelMenu } from "./RetryModelMenu";
import { ReplyMarkdown } from "./ReplyMarkdown";
import { copyText } from "@/lib/copyText";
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
  /** The selected chat model, listed first in "Retry with…". */
  currentProvider?: AIProvider;
  currentModel?: string;
  /** Start a new conversation from the thread up to this message. */
  onBranch?: () => void;
  version?: MessageVersionSwitch;
}

const ERROR_ACTION =
  "rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-2.5 py-1 text-[12px] text-[var(--m-text)] transition-colors hover:border-[var(--m-text-faint)] disabled:cursor-not-allowed disabled:opacity-40";

function VersionSwitcher({ version, disabled }: { version: MessageVersionSwitch; disabled: boolean }) {
  const { t } = useT();
  const { index, total, onSelect } = version;
  const arrow =
    "flex h-5 w-5 items-center justify-center rounded text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)] disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div role="group" aria-label={t("versions.position", { current: index + 1, total })} className="flex items-center gap-0.5 text-[12px] text-[var(--m-text-muted)]">
      <button
        type="button"
        onClick={() => onSelect(index - 1)}
        disabled={disabled || index === 0}
        aria-label={t("versions.previous")}
        title={t("versions.previous")}
        className={arrow}
      >
        <svg className="h-3 w-3 rtl:-scale-x-100" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>
      <span className="min-w-[2.25rem] text-center tabular-nums">
        {index + 1} / {total}
      </span>
      <button
        type="button"
        onClick={() => onSelect(index + 1)}
        disabled={disabled || index >= total - 1}
        aria-label={t("versions.next")}
        title={t("versions.next")}
        className={arrow}
      >
        <svg className="h-3 w-3 rtl:-scale-x-100" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>
  );
}

export function Message({
  message,
  disabled = false,
  onEdit,
  onRetry,
  onRetryWith,
  onChangeModel,
  currentProvider,
  currentModel,
  onBranch,
  version,
}: MessageProps) {
  const { t } = useT();
  const isUser = message.role === "user";
  // Which dropdown is open from the hover action bar.
  const [menu, setMenu] = useState<"retry" | "more" | null>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  // Near the bottom of the conversation the menus open upward.
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuUp, setMenuUp] = useState(false);
  useLayoutEffect(() => {
    const box = menuRef.current;
    const button = box?.parentElement;
    if (!menu || !box || !button) return;
    const area = box.closest("main")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    setMenuUp(opensUp(button.getBoundingClientRect(), area, box.offsetHeight));
  }, [menu]);
  const menuSide = menuUp ? "bottom-full mb-1" : "top-full mt-1";
  const [copied, setCopied] = useState(false);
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

  // Close the open dropdown on an outside click or Escape.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (actionBarRef.current && !actionBarRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  // A reply that starts streaming (e.g. after a retry) closes any open menu.
  useEffect(() => {
    if (disabled) setMenu(null);
  }, [disabled]);

  async function handleCopy() {
    if (!(await copyText(message.content))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function handleEditSave() {
    const trimmed = editValue.trim();
    if (!trimmed) { setIsEditing(false); return; }
    setIsEditing(false);
    onEdit?.(trimmed);
  }

  function handleEditCancel() {
    setEditValue(message.content);
    setIsEditing(false);
  }

  const timeLabel = message.timestamp.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  // ─── Copy icon SVG ─────────────────────────────────────────────────────────
  const CopyIcon = () => copied ? (
    <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
    </svg>
  ) : (
    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );

  // ─── Pencil icon SVG ───────────────────────────────────────────────────────
  const PencilIcon = () => (
    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487z" />
    </svg>
  );

  // ─── Retry icon SVG ────────────────────────────────────────────────────────
  const RetryIcon = () => (
    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
    </svg>
  );

  // ─── Dots icon SVG ─────────────────────────────────────────────────────────
  const DotsIcon = () => (
    <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );

  const actionBarVisibility = menu ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100";

  // "⋯" menu: Retry with another model, Branch from here
  function moreMenu() {
    const canRetryWith = !isUser && !!onRetry && !!onRetryWith;
    if (!onBranch && !canRetryWith) return null;
    const itemClass =
      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-3)] disabled:cursor-not-allowed disabled:opacity-40";
    return (
      <div className="relative">
        {actionBtn(t("versions.moreActions"), () => setMenu((m) => (m ? null : "more")), <DotsIcon />)}
        {menu === "more" && (
          <div
            ref={menuRef}
            role="menu"
            className={`absolute ${menuSide} z-50 min-w-[11rem] whitespace-nowrap rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] p-1 shadow-2xl ${isUser ? "end-0" : "start-0"}`}
          >
            {canRetryWith && (
              <button type="button" role="menuitem" disabled={disabled} onClick={() => setMenu("retry")} className={itemClass}>
                <span className="shrink-0 text-[var(--m-text-muted)]"><RetryIcon /></span>
                {t("versions.retryOptions")}
              </button>
            )}
            {onBranch && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  onBranch();
                }}
                className={itemClass}
              >
                <svg className="h-3.5 w-3.5 shrink-0 text-[var(--m-text-muted)]" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
                  <circle cx="6" cy="5" r="2" />
                  <circle cx="6" cy="19" r="2" />
                  <circle cx="18" cy="7" r="2" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 9c0 5-6 4-11.5 8.5" />
                </svg>
                {t("versions.branch")}
              </button>
            )}
          </div>
        )}
        {menu === "retry" && onRetryWith && (
          <div ref={menuRef} className={`absolute start-0 ${menuSide} z-50`}>
            <RetryModelMenu
              currentProvider={currentProvider}
              currentModel={currentModel}
              onPick={(p, m) => {
                setMenu(null);
                onRetryWith(p, m);
              }}
            />
          </div>
        )}
      </div>
    );
  }

  // Shared action button style — quiet icon buttons, no box until hovered
  function actionBtn(title: string, onClick: () => void, children: ReactNode) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={title}
        title={title}
        className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--m-text-faint)] transition-colors duration-150 hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)] disabled:cursor-not-allowed disabled:opacity-30"
      >
        {children}
      </button>
    );
  }

  return (
    // Each message is its own stacking context (the entry animation's
    // transform); lift it while a dropdown is open so later messages can't cover it.
    <div className={`message-in group flex w-full ${isUser ? "justify-end" : "justify-start"} ${menu ? "relative z-20" : ""}`}>
      {isUser ? (
        <div className={`relative ${isEditing ? "w-full" : "max-w-[88%] sm:max-w-[72%]"}`}>
          {isEditing ? (
            /* ── Edit mode ── */
            <div className="flex flex-col gap-2">
              <textarea
                autoFocus
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleEditSave(); }
                  if (e.key === "Escape") handleEditCancel();
                }}
                rows={3}
                aria-label={t("versions.edit")}
                dir="auto"
                // Grows with the text, up to half the window.
                className="field-sizing-content max-h-[50vh] min-h-[5.5rem] w-full resize-none rounded-xl border border-[var(--m-accent)]/40 bg-[var(--m-surface)] px-3 py-2 text-[13px] text-[var(--m-text)] leading-6 outline-none focus:border-[var(--m-accent)]/60"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={handleEditCancel}
                  className="rounded-md border border-[var(--m-border)] px-3 py-1 text-[12px] text-[var(--m-text-muted)] hover:text-[var(--m-text)]"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleEditSave}
                  className="rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-3 py-1 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
                >
                  {t("versions.saveResend")}
                </button>
              </div>
            </div>
          ) : (
            /* ── Display mode ── */
            <>
              <div className="rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-3.5 py-2.5">
                {message.docs && message.docs.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {message.docs.map((doc, i) => (
                      <div key={i} className="flex items-center gap-1.5 rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1 text-[12px] text-[var(--m-text-muted)]">
                        <svg className="h-3 w-3 shrink-0 text-[var(--m-accent)]" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
                        </svg>
                        {doc.name}
                      </div>
                    ))}
                  </div>
                )}
                {message.attachments && message.attachments.length > 0 ? (
                  <div className="flex gap-3 items-start">
                    <div className="flex flex-col gap-1 shrink-0 max-h-32 overflow-y-auto">
                      {message.attachments.map((att) => (
                        <img
                          key={`${att.name}-${att.base64.slice(-8)}`}
                          src={att.base64}
                          alt={att.name}
                          title={att.name}
                          className="w-12 h-12 rounded object-cover border border-[var(--m-border)]"
                        />
                      ))}
                    </div>
                    {message.content && (
                      <p dir="auto" className="text-[13px] text-[var(--m-text)] leading-6 whitespace-pre-wrap break-words">
                        {message.content}
                      </p>
                    )}
                  </div>
                ) : (
                  <p dir="auto" className="text-[13px] text-[var(--m-text)] leading-6 whitespace-pre-wrap break-words">
                    {message.content}
                  </p>
                )}
              </div>
              {/* Action bar — left of bubble, visible on hover */}
              <div ref={actionBarRef} className={`absolute end-full top-1 me-1 z-10 flex gap-0.5 transition-opacity duration-150 ${actionBarVisibility}`}>
                {actionBtn(t("versions.edit"), () => { setEditValue(message.content); setIsEditing(true); }, <PencilIcon />)}
                {actionBtn(copied ? t("common.copied") : t("common.copy"), handleCopy, <CopyIcon />)}
                {moreMenu()}
              </div>
              {version && (
                <div className="mt-1 flex justify-end">
                  <VersionSwitcher version={version} disabled={disabled} />
                </div>
              )}
              {/* Timestamp shown on hover */}
              <span className="pointer-events-none absolute end-1 top-full mt-0.5 whitespace-nowrap text-[12px] text-[var(--m-text-faint)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                {timeLabel}
              </span>
            </>
          )}
        </div>
      ) : message.error ? (
        <div className="w-full rounded-lg border border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 px-3.5 py-3">
          <p className="text-[13px] font-medium text-[var(--m-danger)]">{t("chat.replyFailed")}</p>
          <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-5 text-[var(--m-text)]">{message.content}</p>
          <div ref={actionBarRef} className="mt-2.5 flex flex-wrap items-center gap-2">
            {onRetry && (
              <button type="button" disabled={disabled} onClick={onRetry} className={ERROR_ACTION}>{t("chat.tryAgain")}</button>
            )}
            {onRetry && onChangeModel && (
              <div className="relative">
                <button
                  type="button"
                  disabled={disabled}
                  aria-haspopup="menu"
                  aria-expanded={menu === "retry"}
                  onClick={() => setMenu((m) => (m ? null : "retry"))}
                  className={ERROR_ACTION}
                >
                  {t("chat.changeModel")}
                </button>
                {menu === "retry" && (
                  <div ref={menuRef} className={`absolute start-0 ${menuSide} z-50`}>
                    <RetryModelMenu
                      currentProvider={currentProvider}
                      currentModel={currentModel}
                      onPick={(p, m) => {
                        setMenu(null);
                        onChangeModel(p, m);
                      }}
                    />
                  </div>
                )}
              </div>
            )}
            {message.error === "key" && (
              <button type="button" onClick={() => openSettingsPage({ page: "keys-ai" })} className={ERROR_ACTION}>{t("chat.checkKey")}</button>
            )}
            {version && <VersionSwitcher version={version} disabled={disabled} />}
          </div>
        </div>
      ) : (
        <div className="relative max-w-[100%]">
          <div className="rounded-xl px-1 py-1">
            <div dir="auto" className="text-[13px] text-[var(--m-text)] leading-6">
              {message.isStreaming && !message.content ? (
                <span className="streaming-cursor" />
              ) : (
                <div className="prose">
                  <ReplyMarkdown preferredBrowser={preferredBrowser}>{message.content}</ReplyMarkdown>
                  {message.isStreaming && (
                    <span className="streaming-cursor" />
                  )}
                </div>
              )}
            </div>
          </div>

          {!message.isStreaming && (
            <div className="flex min-h-6 items-center gap-2 px-1">
              {version && <VersionSwitcher version={version} disabled={disabled} />}
              {message.model && (
                <span
                  dir="ltr"
                  title={t("versions.repliedBy", {
                    provider: message.provider ? PROVIDER_LABELS[message.provider] : "",
                    model: message.model,
                  })}
                  className="truncate text-[12px] text-[var(--m-text-faint)]"
                >
                  {shortModelName(message.model)}
                </span>
              )}
              {/* Actions — revealed on hover, in the footer instead of floating beside the text */}
              <div
                ref={actionBarRef}
                className={`-ms-1 flex items-center gap-0.5 transition-opacity duration-150 ${actionBarVisibility}`}
              >
                {onRetry && actionBtn(t("versions.retry"), onRetry, <RetryIcon />)}
                {actionBtn(copied ? t("common.copied") : t("common.copy"), handleCopy, <CopyIcon />)}
                {moreMenu()}
                <span className="ms-1 whitespace-nowrap text-[12px] text-[var(--m-text-faint)]">{timeLabel}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
