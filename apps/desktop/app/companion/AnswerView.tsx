"use client";

// What the user asked and what he says to it. The question and the buttons
// stay in view; a long answer scrolls between them.

import { CopyButton, IconButton } from "@/app/components/marven/IconButton";
import { MarvenLogo } from "@/app/components/marven/MarvenLogo";
import type { BrainReply, BubbleAction } from "@/hooks/useCompanionBrain";
import { copyText } from "@/lib/copyText";
import { useT } from "@/lib/i18n";
import { mainButton, secondButton } from "./boxParts";

const ACTION_LABELS = {
  retry: "companion.retry",
  "open-in-agent": "companion.openInAgent",
  "open-settings": "companion.openSettings",
  "retry-or-settings": "companion.retry",
} as const;

export interface AnswerHandlers {
  onAction: (action: Exclude<BubbleAction, null>) => void;
  /** Read the answer aloud, or stop. */
  onReadAloud: () => void;
  onOpenInChat: () => void;
}

export function QuestionHeader({ question, onClose }: { question: string; onClose: () => void }) {
  const { t } = useT();
  return (
    <div className="-me-1 -mt-1 mb-1 flex shrink-0 items-center gap-2">
      <p className="min-w-0 flex-1 truncate text-ui text-[var(--m-text-muted)]" title={question} dir="auto">{question}</p>
      <IconButton icon="x" label={t("companion.box.close")} onClick={onClose} />
    </div>
  );
}

export function AnswerButtons({ reply, busy, speaking, handlers, onClose }: { reply: BrainReply | null; busy: boolean; speaking: boolean; handlers: AnswerHandlers; onClose: () => void }) {
  const { t } = useT();
  if (busy) {
    return (
      <div role="status" className="mt-1.5 flex h-7 shrink-0 items-center gap-2 text-ui text-[var(--m-text-muted)]">
        <MarvenLogo size={16} thinking decorative />
        {t("companion.box.thinking")}
      </div>
    );
  }
  if (reply?.action) {
    const { action } = reply;
    return (
      <div className="mt-2.5 flex shrink-0 flex-wrap gap-1.5">
        <button type="button" onClick={() => handlers.onAction(action === "retry-or-settings" ? "retry" : action)} className={mainButton}>
          {t(ACTION_LABELS[action])}
        </button>
        {action === "retry-or-settings" && (
          <button type="button" onClick={() => handlers.onAction("open-settings")} className={secondButton}>{t("companion.openSettings")}</button>
        )}
        {action === "open-in-agent" && (
          <button type="button" onClick={onClose} className={secondButton}>{t("companion.notNow")}</button>
        )}
      </div>
    );
  }
  if (!reply?.answer) return null;
  return (
    <div className="-ms-1.5 mt-1 flex shrink-0 gap-0.5">
      <CopyButton onCopy={() => copyText(reply.text)} label={t("common.copy")} copiedLabel={t("common.copied")} />
      <IconButton icon={speaking ? "stop-fill" : "speaker-high"} label={t(speaking ? "versions.stopReading" : "versions.readAloud")} pressed={speaking} onClick={handlers.onReadAloud} />
      <IconButton icon="chat-circle" label={t("companion.box.openInChat")} onClick={handlers.onOpenInChat} />
    </div>
  );
}
