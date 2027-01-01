"use client";

import { Trans } from "react-i18next";
import { Icon } from "../Icons";
import { useT } from "@/lib/i18n";
import { fieldHint, groupTitle, hintClass, inputClass, labelClass, mainButton, noteClass, pageClass } from "./styles";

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
    <div className={pageClass} onBlur={onAutoSave}>
      {!hasElectron && (
        <p className={noteClass}>{tr("settings.keys.desktopOnly")}</p>
      )}

      <p className={noteClass}>
        <Trans
          i18nKey="settings.keys.groqStt"
          components={{
            strong: <span className="font-medium text-[var(--m-text)]" />,
            accent: <span className="text-[var(--m-text)]" />,
          }}
        />
      </p>

      <section className="space-y-3">
        <div>
          <h3 className={groupTitle}>
            ElevenLabs
          </h3>
          <p className={hintClass}>
            {tr("settings.keys.elevenLabsRequired")}
          </p>
        </div>
        <div>
          <label className={labelClass} htmlFor="key-elevenlabs">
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
          <p className={fieldHint}>{tr("settings.keys.elevenLabsSite")}</p>
        </div>
      </section>

      <div className="flex justify-end">
        <button type="button" onClick={onSave} disabled={!hasElectron} className={mainButton}>
          {keysSaved ? <>{tr("settings.saved")} <Icon name="check" className="h-3.5 w-3.5" /></> : tr("settings.keys.saveCredentials")}
        </button>
      </div>
      <p role="status" className="sr-only">{keysSaved ? tr("settings.saved") : ""}</p>
    </div>
  );
}
