"use client";

// "Which model should I use?", in Marven's window and in Mini Me's box. (Out of
// sight, the pill asks it: app/notch/page.tsx.)

import { useState } from "react";
import { choiceId, shownChoices, type ModelQuestion } from "@/hooks/useModelQuestion";
import { useT } from "@/lib/i18n";
import { MarvenLogo } from "./MarvenLogo";

interface Props {
  question: ModelQuestion;
  /** He is listening, so it can be said. */
  canSay: boolean;
  onChoose: (id: string, always: boolean) => void;
  onMore: () => void;
  onCancel: () => void;
}

const button = "inline-flex h-7 items-center rounded-md bg-[var(--m-surface-3)] px-2.5 text-ui font-medium transition hover:opacity-80";

export function ModelQuestionCard({ question, canSay, onChoose, onMore, onCancel }: Props) {
  const { t } = useT();
  // Ticked for this question only.
  const [alwaysFor, setAlwaysFor] = useState("");
  const always = alwaysFor === question.id;
  if (!question.choices) {
    return (
      <p role="status" className="flex items-center gap-2 text-ui text-[var(--m-text-muted)]">
        <MarvenLogo size={16} thinking decorative />
        <span className="min-w-0 truncate" dir="auto">“{question.text}”</span>
      </p>
    );
  }
  const shown = shownChoices(question);
  return (
    <div role="group" aria-label={t("notch.choose")} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <p className="font-medium" aria-live="polite">{t("notch.choose")}</p>
      <p className="text-ui text-[var(--m-text-muted)]" aria-live="polite" dir="auto">
        {question.missed ? t("notch.missed", { heard: question.missed }) : canSay ? t("notch.sayModel") : t("notch.pressModel", { request: question.text.slice(0, 120) })}
      </p>
      <ul className="marven-scroll -mx-1.5 my-1.5 max-h-[156px] overflow-y-auto">
        {shown.map((c, i) => (
          <li key={choiceId(c)}>
            <button
              type="button"
              onClick={() => onChoose(choiceId(c), always)}
              className="flex h-[30px] w-full items-center gap-2 rounded-lg px-2 text-start text-ui transition-colors hover:bg-[var(--m-surface-3)]"
            >
              <span className="w-3.5 tabular-nums text-[var(--m-text-faint)]">{i < 9 ? i + 1 : ""}</span>
              <span dir="ltr" className="min-w-0 flex-1 truncate" title={c.model}>{c.name}</span>
              <span className="shrink-0 text-caption text-[var(--m-text-muted)]">{c.by}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-1.5">
        {shown.length < question.choices.length && <button type="button" onClick={onMore} className={button}>{t("notch.more")}</button>}
        <button type="button" onClick={onCancel} className={button}>{t("notch.cancel")}</button>
        <label className="ms-auto flex cursor-pointer items-center gap-1.5 text-caption text-[var(--m-text-muted)]">
          <input type="checkbox" checked={always} onChange={(e) => setAlwaysFor(e.target.checked ? question.id : "")} className="accent-[var(--m-accent)]" />
          {t("notch.dontAsk")}
        </label>
      </div>
    </div>
  );
}
