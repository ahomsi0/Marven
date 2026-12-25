"use client";

import { useId, useState } from "react";
import { useT } from "@/lib/i18n";
import { KEY_PROVIDERS, type KeyCheck, type KeyProvider } from "@/lib/providerKeys";
import { CheckIcon } from "./Icons";
import { inputClass } from "./settings/styles";

interface SetupKeyFormProps {
  provider: KeyProvider;
  /** Keys can only be stored by the desktop app. */
  canSave: boolean;
  /** This provider already has a key. */
  saved: boolean;
  onSave: (key: string) => Promise<void>;
}

/** Takes one provider's API key, asks the provider whether it works, and saves it if so. */
export function SetupKeyForm({ provider, canSave, saved, onSave }: SetupKeyFormProps) {
  const { t } = useT();
  const id = useId();
  const { name, page, placeholder } = KEY_PROVIDERS[provider];
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"wrong" | "unknown" | "failed" | null>(null);

  async function add() {
    const typed = key.trim();
    if (!typed || busy) return;
    setBusy(true);
    setNote(null);
    // An answer that isn't clear (offline, the provider is down) doesn't make the key wrong, so it's still saved.
    const result: KeyCheck = await fetch("/api/keys/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, key: typed }),
    }).then(async (r) => (r.ok ? ((await r.json()).result as KeyCheck) : "unknown")).catch(() => "unknown" as const);
    if (result === "wrong") {
      setNote("wrong");
    } else {
      try {
        await onSave(typed);
        setKey("");
        setNote(result === "unknown" ? "unknown" : null);
      } catch {
        setNote("failed");
      }
    }
    setBusy(false);
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <label htmlFor={id} className="mb-1 block text-[12px] text-[var(--m-text)]">{t("setup.keyLabel", { name })}</label>
      <div className="flex gap-2">
        <input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          value={key}
          onChange={(e) => { setKey(e.target.value); setNote(null); }}
          placeholder={saved ? "••••••••" : placeholder}
          disabled={!canSave}
          aria-invalid={note === "wrong"}
          aria-describedby={`${id}-note`}
          className={inputClass}
        />
        <button
          type="submit"
          disabled={!canSave || !key.trim() || busy}
          className="shrink-0 rounded-lg border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-3 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? t("setup.keyChecking") : t("setup.keyAdd")}
        </button>
      </div>
      <p id={`${id}-note`} aria-live="polite" className="mt-1.5 text-[12px]">
        {!canSave ? t("settings.keys.desktopOnly")
          : note === "wrong" ? <span className="text-[var(--m-danger)]">{t("setup.keyWrong", { name })}</span>
          : note === "failed" ? <span className="text-[var(--m-danger)]">{t("setup.keyNotSaved")}</span>
          : note === "unknown" ? <span className="text-[var(--m-warn)]">{t("setup.keyUnknown", { name })}</span>
          : saved ? <span className="inline-flex items-center gap-1 text-[var(--m-text)]"><CheckIcon className="h-3.5 w-3.5 text-[var(--m-accent)]" /> {t("setup.keySaved", { name })}</span>
          : <a className="text-[var(--m-accent)] hover:underline" href={page} target="_blank" rel="noreferrer">{t("setup.keyGet", { name })}</a>}
      </p>
    </form>
  );
}
