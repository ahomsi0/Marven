"use client";

import { useT } from "@/lib/i18n";

interface QueuedMessagesProps {
  /** Says when they go out. */
  label: string;
  messages: { id: string; text: string }[];
  onEdit?: (id: string) => void;
  onRemove?: (id: string) => void;
}

/** Messages waiting for the reply to finish, at the top of the message box. */
export function QueuedMessages({ label, messages, onEdit, onRemove }: QueuedMessagesProps) {
  const { t } = useT();
  if (messages.length === 0) return null;
  return (
    <ul aria-label={label} className="border-b border-[var(--m-border-subtle)] px-3 py-1.5">
      {messages.map((message) => (
        <li key={message.id} className="flex items-center gap-2 text-[12px] text-[var(--m-text-muted)]">
          <button
            type="button"
            onClick={() => onEdit?.(message.id)}
            aria-label={t("input.editQueued", { text: message.text })}
            title={t("input.editQueued", { text: message.text })}
            className="min-w-0 flex-1 truncate py-0.5 text-start hover:text-[var(--m-text)]"
          >
            <span className="text-[var(--m-text-faint)]">{label}: </span>
            <bdi>{message.text}</bdi>
          </button>
          <button
            type="button"
            onClick={() => onRemove?.(message.id)}
            aria-label={t("input.removeQueued", { text: message.text })}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)]"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
