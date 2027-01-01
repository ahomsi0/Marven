"use client";

import { Icon } from "../Icons";
import { useT } from "@/lib/i18n";
import { fieldHint, groupTitle, hintClass, inputClass, labelClass, mainButton, noteClass, pageClass } from "./styles";

export type AiProviderKeys = Record<
  "groqApiKey" | "nimApiKey" | "openrouterApiKey" | "openaiApiKey" | "anthropicApiKey" | "ollamaUrl",
  string
>;

interface ApiKeysPageProps {
  hasElectron: boolean;
  keys: AiProviderKeys;
  setKey: (key: keyof AiProviderKeys, value: string) => void;
  keysSaved: boolean;
  /** The focus left a field: keep what was typed. */
  onAutoSave: () => void;
  onSave: () => void;
}

export function ApiKeysPage({ hasElectron, keys, setKey, keysSaved, onAutoSave, onSave }: ApiKeysPageProps) {
  const { t: tr } = useT();

  return (
    <div className={pageClass} onBlur={onAutoSave}>
      {!hasElectron && (
        <p className={noteClass}>{tr("settings.keys.desktopOnly")}</p>
      )}

      <section className="space-y-4">
        <div>
          <h3 className={groupTitle}>
            Groq
          </h3>
          <p className={hintClass}>
            {tr("settings.keys.groqHint")}
          </p>
        </div>
        <div>
          <label className={labelClass} htmlFor="key-groq">
            {tr("settings.keys.apiKey")}
          </label>
          <input
            id="key-groq"
            type="password"
            value={keys.groqApiKey}
            onChange={(e) => setKey("groqApiKey", e.target.value)}
            placeholder="gsk_..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className={fieldHint}>console.groq.com</p>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className={groupTitle}>
          {tr("settings.keys.otherProviders")}
        </h3>

        <div>
          <label className={labelClass} htmlFor="key-nim">
            NVIDIA NIM
          </label>
          <input
            id="key-nim"
            type="password"
            value={keys.nimApiKey}
            onChange={(e) => setKey("nimApiKey", e.target.value)}
            placeholder="nvapi-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className={fieldHint}>{tr("settings.keys.nimHint")}</p>
        </div>

        <div>
          <label className={labelClass} htmlFor="key-openrouter">
            OpenRouter
          </label>
          <input
            id="key-openrouter"
            type="password"
            value={keys.openrouterApiKey}
            onChange={(e) => setKey("openrouterApiKey", e.target.value)}
            placeholder="sk-or-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className={fieldHint}>openrouter.ai</p>
        </div>

        <div>
          <label className={labelClass} htmlFor="key-openai">
            OpenAI
          </label>
          <input
            id="key-openai"
            type="password"
            value={keys.openaiApiKey}
            onChange={(e) => setKey("openaiApiKey", e.target.value)}
            placeholder="sk-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className={fieldHint}>platform.openai.com</p>
        </div>

        <div>
          <label className={labelClass} htmlFor="key-anthropic">
            Anthropic
          </label>
          <input
            id="key-anthropic"
            type="password"
            value={keys.anthropicApiKey}
            onChange={(e) => setKey("anthropicApiKey", e.target.value)}
            placeholder="sk-ant-..."
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className={fieldHint}>console.anthropic.com</p>
        </div>

        <div>
          <label className={labelClass} htmlFor="key-ollama-url">
            {tr("settings.keys.ollamaUrl")}
          </label>
          <input
            id="key-ollama-url"
            type="text"
            value={keys.ollamaUrl}
            onChange={(e) => setKey("ollamaUrl", e.target.value)}
            placeholder="http://localhost:11434"
            disabled={!hasElectron}
            className={inputClass}
          />
          <p className={fieldHint}>{tr("settings.keys.ollamaUrlHint")}</p>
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
