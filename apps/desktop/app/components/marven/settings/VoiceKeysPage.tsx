"use client";

import { Trans } from "react-i18next";
import { CheckIcon } from "../Icons";
import { useT } from "@/lib/i18n";
import { inputClass } from "./styles";

interface VoiceKeysPageProps {
  hasElectron: boolean;
  elevenLabsKey: string;
  setElevenLabsKey: (value: string) => void;
  keysSaved: boolean;
  /** The focus left the field: keep what was typed. */
  onAutoSave: () => void;
  onSave: () => void;
}

export function VoiceKeysPage({ hasElectron, elevenLabsKey, setElevenLabsKey, keysSaved, onAutoSave, onSave }: VoiceKeysPageProps) {
  const { t: tr } = useT();

  return (
    <div className="space-y-6" onBlur={onAutoSave}>
      {!hasElectron && (
        <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-4 py-3">
          <p className="text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.keys.desktopOnly")}
          </p>
        </div>
      )}

      <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)]/80 px-4 py-3">
        <p className="text-[12px] leading-relaxed text-[var(--m-text-muted)]">
          <Trans
            i18nKey="settings.keys.groqStt"
            components={{
              strong: <span className="font-medium text-[var(--m-text)]" />,
              accent: <span className="text-[var(--m-accent)]" />,
            }}
          />
        </p>
      </div>

      <section className="space-y-3">
        <div>
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--m-text-faint)]">
            ElevenLabs
          </h3>
          <p className="mt-1 text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.keys.elevenLabsRequired")}
          </p>
        </div>
        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-elevenlabs">
            {tr("settings.keys.apiKey")}
          </label>
          <input
            id="key-elevenlabs"
            type="password"
            value={elevenLabsKey}
            onChange={(e) => setElevenLabsKey(e.target.value)}
            placeholder="sk_..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">{tr("settings.keys.elevenLabsSite")}</p>
        </div>
      </section>

      <button
        type="button"
        onClick={onSave}
        disabled={!hasElectron}
        className="w-full rounded-lg border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 py-2.5 text-[12px] font-medium text-[var(--m-accent)] transition-all hover:border-[var(--m-accent)]/50 hover:bg-[var(--m-accent)]/15 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {keysSaved ? (
          <span className="inline-flex items-center justify-center gap-1.5">
            {tr("settings.saved")} <CheckIcon className="h-3.5 w-3.5" />
          </span>
        ) : (
          tr("settings.keys.saveCredentials")
        )}
      </button>
      <p role="status" className="sr-only">{keysSaved ? tr("settings.saved") : ""}</p>
    </div>
  );
}
