// The online providers offered in the first-time setup, and how to ask each
// whether a key works. NVIDIA NIM isn't here because it lists its models
// without a key, so a wrong one can't be told apart; it can be added in Settings.

export const KEY_PROVIDERS = {
  groq: { name: "Groq", setting: "groqApiKey", placeholder: "gsk_...", page: "https://console.groq.com/keys", check: "https://api.groq.com/openai/v1/models" },
  anthropic: { name: "Anthropic", setting: "anthropicApiKey", placeholder: "sk-ant-...", page: "https://console.anthropic.com/settings/keys", check: "https://api.anthropic.com/v1/models" },
  openai: { name: "OpenAI", setting: "openaiApiKey", placeholder: "sk-...", page: "https://platform.openai.com/api-keys", check: "https://api.openai.com/v1/models" },
  openrouter: { name: "OpenRouter", setting: "openrouterApiKey", placeholder: "sk-or-...", page: "https://openrouter.ai/keys", check: "https://openrouter.ai/api/v1/key" },
} as const;

export type KeyProvider = keyof typeof KEY_PROVIDERS;
export const KEY_PROVIDER_IDS = Object.keys(KEY_PROVIDERS) as KeyProvider[];

export function isKeyProvider(value: unknown): value is KeyProvider {
  return typeof value === "string" && Object.hasOwn(KEY_PROVIDERS, value);
}

/** "wrong": the provider refused the key. "unknown": it couldn't be asked, or didn't give a clear answer. */
export type KeyCheck = "works" | "wrong" | "unknown";

/** Asks the provider itself. Lists models or reads the key's details, so it costs nothing. */
export async function checkKey(provider: KeyProvider, key: string): Promise<KeyCheck> {
  try {
    const res = await fetch(KEY_PROVIDERS[provider].check, {
      headers: provider === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return "works";
    return res.status === 401 ? "wrong" : "unknown";
  } catch {
    return "unknown";
  }
}
