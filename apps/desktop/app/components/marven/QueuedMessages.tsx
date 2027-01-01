"use client";

import { useT } from "@/lib/i18n";
import { IconButton } from "./IconButton";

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
    <ul aria-label={label} className="border-b border-[var(--m-border-subtle)] py-1.5 pe-2 ps-4">
      {messages.map((message) => (
        <li key={message.id} className="flex items-center gap-2 text-ui text-[var(--m-text-muted)]">
          <button
            type="button"
            onClick={() => onEdit?.(message.id)}
            aria-label={t("input.editQueued", { text: message.text })}
            title={t("input.editQueued", { text: message.text })}
            className="min-w-0 flex-1 truncate rounded-md py-1 text-start transition-colors hover:text-[var(--m-text)]"
          >
            <span className="text-[var(--m-text-faint)]">{label}: </span>
            <bdi>{message.text}</bdi>
          </button>
          <IconButton icon="x" label={t("input.removeQueued", { text: message.text })} onClick={() => onRemove?.(message.id)} iconClassName="h-3.5 w-3.5" />
        </li>
      ))}
    </ul>
  );
}
