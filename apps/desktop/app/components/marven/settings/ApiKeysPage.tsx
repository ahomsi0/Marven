"use client";

import { CheckIcon } from "../Icons";
import { useT } from "@/lib/i18n";
import { inputClass } from "./styles";

export interface AiProviderKeys {
  groqKey: string;
  nimKey: string;
  openrouterKey: string;
  openaiKey: string;
  anthropicKey: string;
  ollamaUrl: string;
}

interface ApiKeysPageProps {
  hasElectron: boolean;
  keys: AiProviderKeys;
  setKey: (key: keyof AiProviderKeys, value: string) => void;
  keysSaved: boolean;
  onSave: () => void;
}

export function ApiKeysPage({ hasElectron, keys, setKey, keysSaved, onSave }: ApiKeysPageProps) {
  const { t: tr } = useT();
  const { groqKey, nimKey, openrouterKey, openaiKey, anthropicKey, ollamaUrl } = keys;

  return (
    <div className="space-y-6">
      {!hasElectron && (
        <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-4 py-3">
          <p className="text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.keys.desktopOnly")}
          </p>
        </div>
      )}

      <section className="space-y-4">
        <div>
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--m-text-faint)]">
            Groq
          </h3>
          <p className="mt-1 text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.keys.groqHint")}
          </p>
        </div>
        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-groq">
            {tr("settings.keys.apiKey")}
          </label>
          <input
            id="key-groq"
            type="password"
            value={groqKey}
            onChange={(e) => setKey("groqKey", e.target.value)}
            placeholder="gsk_..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">console.groq.com</p>
        </div>
      </section>

      <div className="h-px bg-[var(--m-border-subtle)]" aria-hidden />

      <section className="space-y-4">
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--m-text-faint)]">
          {tr("settings.keys.otherProviders")}
        </h3>

        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-nim">
            NVIDIA NIM
          </label>
          <input
            id="key-nim"
            type="password"
            value={nimKey}
            onChange={(e) => setKey("nimKey", e.target.value)}
            placeholder="nvapi-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">{tr("settings.keys.nimHint")}</p>
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-openrouter">
            OpenRouter
          </label>
          <input
            id="key-openrouter"
            type="password"
            value={openrouterKey}
            onChange={(e) => setKey("openrouterKey", e.target.value)}
            placeholder="sk-or-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">openrouter.ai</p>
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-openai">
            OpenAI
          </label>
          <input
            id="key-openai"
            type="password"
            value={openaiKey}
            onChange={(e) => setKey("openaiKey", e.target.value)}
            placeholder="sk-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">platform.openai.com</p>
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-anthropic">
            Anthropic
          </label>
          <input
            id="key-anthropic"
            type="password"
            value={anthropicKey}
            onChange={(e) => setKey("anthropicKey", e.target.value)}
            placeholder="sk-ant-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">console.anthropic.com</p>
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium text-[var(--m-text)]" htmlFor="key-ollama-url">
            {tr("settings.keys.ollamaUrl")}
          </label>
          <input
            id="key-ollama-url"
            type="text"
            value={ollamaUrl}
            onChange={(e) => setKey("ollamaUrl", e.target.value)}
            placeholder="http://localhost:11434"
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">{tr("settings.keys.ollamaUrlHint")}</p>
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
    </div>
  );
}
