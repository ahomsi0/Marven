"use client";

import { timerLength, type CompanionTimer } from "@/lib/companion/timers";
import { useT } from "@/lib/i18n";
import { BoxCard, mainButton, secondButton } from "./boxParts";

/** A timer that has ended. It waits here until the user has seen it. */
export function TimerCard({ timer, onDone, onMore }: { timer: CompanionTimer; onDone: () => void; onMore: () => void }) {
  const { t } = useT();
  const { unit, n } = timerLength(timer.ms);
  return (
    <div role="alert">
      <BoxCard
        icon="timer"
        title={timer.name ? t("companion.timer.upNamed", { name: timer.name }) : t("companion.timer.up")}
        detail={t(`companion.timer.${unit}`, { n })}
      />
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <button type="button" onClick={onDone} className={mainButton}>{t("companion.timer.done")}</button>
        <button type="button" onClick={onMore} className={secondButton}>{t("companion.timer.more")}</button>
      </div>
    </div>
  );
}
