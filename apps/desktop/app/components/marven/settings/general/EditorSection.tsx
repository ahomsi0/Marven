"use client";

import { useEffect, useState } from "react";
import { getFormatOnSave, setFormatOnSave } from "@/lib/formatOnSave";
import { useT } from "@/lib/i18n";

// Called by SettingsModal so the toggle is loaded once, not on every visit.
export function useEditorSettings() {
  const [formatOnSave, setFormatOnSaveState] = useState<boolean>(true);
  useEffect(() => {
    setFormatOnSaveState(getFormatOnSave());
  }, []);
  return { formatOnSave, setFormatOnSaveState };
}

export type EditorSettings = ReturnType<typeof useEditorSettings>;

export function EditorSection({ settings }: { settings: EditorSettings }) {
  const { t: tr } = useT();
  const { formatOnSave, setFormatOnSaveState } = settings;

  return (
    <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.formatOnSave")}</h3>
          <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.general.formatOnSaveHint")}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label={tr("settings.general.formatOnSave")}
          aria-checked={formatOnSave}
          onClick={() => {
            const next = !formatOnSave;
            setFormatOnSaveState(next);
            setFormatOnSave(next);
          }}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            formatOnSave ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              formatOnSave ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
            }`}
          />
        </button>
      </div>
    </div>
  );
}
