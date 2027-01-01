"use client";

// The box with nothing going on: what needs the user, the timers that run, and
// the quick jobs.

import { useState } from "react";
import { Icon } from "@/app/components/marven/Icons";
import { IconButton } from "@/app/components/marven/IconButton";
import type { AgentWaiting } from "@/lib/companion/bridge";
import { timeLeft, timerLength, type CompanionTimer } from "@/lib/companion/timers";
import { useT } from "@/lib/i18n";
import { BoxCard, chip, mainButton } from "./boxParts";

const MINUTES = [5, 10, 25];

export interface IdleHandlers {
  onReviewAgent: () => void;
  onExplainCopied: () => void;
  onStartTimer: (ms: number) => void;
  onCancelTimer: (id: string) => void;
  onPreview: () => void;
}

interface Props {
  agentWaiting: AgentWaiting | null;
  timers: CompanionTimer[];
  now: number;
  /** He has a project to show. */
  canPreview: boolean;
  handlers: IdleHandlers;
}

export function IdleView({ agentWaiting, timers, now, canPreview, handlers }: Props) {
  const { t } = useT();
  const [pickingTimer, setPickingTimer] = useState(false);
  const wants = agentWaiting && t(`companion.box.waiting.${agentWaiting.detail ? agentWaiting.kind : "other"}`, { what: agentWaiting.detail });
  return (
    <div className="space-y-2.5">
      {wants && (
        <BoxCard
          title={t("companion.box.agentWaiting")}
          detail={wants}
          action={<button type="button" onClick={handlers.onReviewAgent} className={mainButton}>{t("approval.review")}</button>}
        />
      )}
      {timers.length > 0 && (
        <ul>
          {timers.map((timer) => {
            const { unit, n } = timerLength(timer.ms);
            return (
              <li key={timer.id} className="-me-1 flex items-center gap-2 ps-0.5 text-ui text-[var(--m-text-muted)]">
                <Icon name="timer" />
                <span className="min-w-0 truncate">{timer.name || t(`companion.timer.${unit}`, { n })}</span>
                <span className="flex-1 whitespace-nowrap tabular-nums text-[var(--m-text)]">{t("companion.timer.left", { time: timeLeft(timer.endsAt, now) })}</span>
                <IconButton icon="x" label={t("companion.timer.cancel")} onClick={() => handlers.onCancelTimer(timer.id)} />
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={handlers.onExplainCopied} className={chip}>
          <Icon name="clipboard-text" className="h-3.5 w-3.5" />
          {t("companion.box.explainCopied")}
        </button>
        <button type="button" aria-expanded={pickingTimer} onClick={() => setPickingTimer((v) => !v)} className={chip}>
          <Icon name="timer" className="h-3.5 w-3.5" />
          {t("companion.box.timer")}
        </button>
        {canPreview && (
          <button type="button" onClick={handlers.onPreview} className={chip}>
            <Icon name="app-window" className="h-3.5 w-3.5" />
            {t("companion.box.preview")}
          </button>
        )}
        {pickingTimer && (
          <div role="group" aria-label={t("companion.box.timer")} className="flex basis-full gap-1.5">
            {MINUTES.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setPickingTimer(false);
                  handlers.onStartTimer(n * 60_000);
                }}
                className={chip}
              >
                {t("companion.box.minutes", { n })}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
