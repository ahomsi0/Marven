"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AIProvider } from "@/types";
import { useT } from "@/lib/i18n";
import { copyText } from "@/lib/copyText";
import { opensUp } from "@/lib/menuFit";
import { CopyButton, IconButton } from "./IconButton";
import { Icon, type IconName } from "./Icons";
import { RetryModelMenu } from "./RetryModelMenu";

export interface MessageMenuItem {
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}

interface MessageActionsProps {
  /** Your messages have their row at the end side, replies at the start side. */
  side: "user" | "reply";
  /** The latest message keeps its row in view; older ones show it under the pointer or keyboard. */
  pinned?: boolean;
  /** What Copy puts on the clipboard. */
  text: string;
  onEdit?: () => void;
  onRetry?: () => void;
  onRetryWith?: (provider: AIProvider, model: string) => void;
  currentProvider?: AIProvider;
  currentModel?: string;
  /** Reads this reply aloud, or stops if it is the one being read. */
  onReadAloud?: () => void;
  reading?: boolean;
  /** The "More" menu; no menu without items. */
  more?: MessageMenuItem[];
  /** A reply is on its way: everything that would change the conversation waits. Copy and Read aloud don't. */
  disabled?: boolean;
  /** Small print at the end of the row: the version switcher, model, time. */
  children?: ReactNode;
  /** Told when a menu opens or closes, so the message can be lifted above the next ones. */
  onMenuChange?: (open: boolean) => void;
}

/** The row of buttons under a message, the same in Chats and Agents. Put it in a `group`. */
export function MessageActions({
  side, pinned, text, onEdit, onRetry, onRetryWith, currentProvider, currentModel, onReadAloud, reading, more, disabled = false, children, onMenuChange,
}: MessageActionsProps) {
  const { t } = useT();
  const [menu, setMenu] = useState<"retry" | "more" | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Near the bottom of the conversation the menus open upward.
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    const button = box.current?.parentElement;
    if (!menu || !box.current || !button) return;
    const area = box.current.closest("main")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    setUp(opensUp(button.getBoundingClientRect(), area, box.current.offsetHeight));
  }, [menu]);

  const open = menu !== null;
  useEffect(() => onMenuChange?.(open), [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!row.current?.contains(e.target as Node)) setMenu(null);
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
  }, [open]);

  // A reply that starts (e.g. after Try again) closes any open menu.
  useEffect(() => {
    if (disabled) setMenu(null);
  }, [disabled]);

  const menuPlace = `absolute z-50 ${up ? "bottom-full mb-1" : "top-full mt-1"} ${side === "user" ? "end-0" : "start-0"}`;
  const copy = <CopyButton onCopy={() => copyText(text)} label={t("common.copy")} copiedLabel={t("common.copied")} />;
  const moreMenu = !!more?.length && (
    <div className="relative">
      <IconButton icon="dots-three" label={t("versions.moreActions")} aria-haspopup="menu" aria-expanded={menu === "more"} onClick={() => setMenu((m) => (m === "more" ? null : "more"))} />
      {menu === "more" && (
        <div ref={box} role="menu" className={`${menuPlace} pop-in min-w-[12rem] whitespace-nowrap rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-1 shadow-2xl`}>
          {more.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setMenu(null);
                item.onClick();
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-ui transition-colors hover:bg-[var(--m-surface-3)] disabled:cursor-not-allowed disabled:opacity-40 ${item.danger ? "text-[var(--m-danger)]" : "text-[var(--m-text)]"}`}
            >
              <Icon name={item.icon} className={item.danger ? "" : "text-[var(--m-text-muted)]"} />
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={row}
      className={`flex min-h-7 items-center gap-0.5 text-caption text-[var(--m-text-faint)] transition-opacity duration-150 ${side === "user" ? "-me-1 justify-end" : "-ms-1.5"} ${
        pinned || open || reading ? "opacity-100" : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"
      }`}
    >
      {side === "user" ? (
        <>
          {children}
          {copy}
          {onEdit && <IconButton icon="pencil-simple" label={t("versions.edit")} disabled={disabled} onClick={onEdit} />}
          {moreMenu}
        </>
      ) : (
        <>
          {copy}
          {onRetry && (
            <div className="relative flex">
              <IconButton icon="arrows-clockwise" label={t("versions.retry")} turns disabled={disabled} onClick={onRetry} />
              {onRetryWith && (
                <IconButton
                  icon="caret-down"
                  label={t("versions.retryOptions")}
                  aria-haspopup="menu"
                  aria-expanded={menu === "retry"}
                  disabled={disabled}
                  onClick={() => setMenu((m) => (m === "retry" ? null : "retry"))}
                  className="-ms-1 w-5"
                  iconClassName="h-3 w-3"
                />
              )}
              {menu === "retry" && onRetryWith && (
                <div ref={box} className={menuPlace}>
                  <RetryModelMenu
                    currentProvider={currentProvider}
                    currentModel={currentModel}
                    onPick={(provider, model) => {
                      setMenu(null);
                      onRetryWith(provider, model);
                    }}
                  />
                </div>
              )}
            </div>
          )}
          {onReadAloud && (
            <IconButton icon={reading ? "stop-fill" : "speaker-high"} label={t(reading ? "versions.stopReading" : "versions.readAloud")} pressed={reading} onClick={onReadAloud} />
          )}
          {moreMenu}
          {children}
        </>
      )}
    </div>
  );
}
