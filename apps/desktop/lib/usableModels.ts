// The models that can be used right now: of the providers turned on in
// Settings, those with a key, a sign-in, or an app running on this computer.

import type { AIProvider } from "@/types";
import { CLOUD_PROVIDERS, DEFAULT_ENABLED, LOCAL_PROVIDERS } from "@/hooks/useProviderModels";
import { PROVIDER_LABELS, shortModelName } from "@/lib/modelNames";
import { loadAgentModelMap, loadAgentProvider, loadChatModelMap, loadChatProvider } from "@/lib/modelPrefs";

export type ModelKind = "chat" | "agent";
export interface ModelPick { provider: AIProvider; model: string }
export interface ModelChoice extends ModelPick {
  name: string;
  /** Who runs it: "Groq", "LM Studio". */
  by: string;
  /** The one in use for this. */
  current: boolean;
  /** Listed at first; the rest come with "More models". */
  first: boolean;
}

/** A provider that doesn't answer by then is left out. */
const LIST_MAX_MS = 6000;
const ASK_KEY = "marven_ask_model";

/** Whether a voice request or Mini Me asks which model to use. */
export function asksForModel(): boolean {
  try { return localStorage.getItem(ASK_KEY) !== "off"; } catch { return true; }
}
export function setAsksForModel(on: boolean): void {
  try { localStorage.setItem(ASK_KEY, on ? "on" : "off"); } catch { /* not kept */ }
}

export function currentPick(kind: ModelKind): ModelPick {
  const provider = (kind === "agent" ? loadAgentProvider() : loadChatProvider()) ?? "groq";
  return { provider, model: (kind === "agent" ? loadAgentModelMap() : loadChatModelMap())?.[provider] ?? "" };
}

/** `current` too: it can be in use without being turned on in Settings. */
async function enabledProviders(current: AIProvider): Promise<AIProvider[]> {
  const electron = (window as unknown as { marvenElectron?: { getSettings?: () => Promise<{ enabledProviders?: Partial<Record<AIProvider, boolean>> }> } }).marvenElectron;
  const stored = await electron?.getSettings?.().catch(() => null);
  const on = { ...DEFAULT_ENABLED, ...stored?.enabledProviders };
  return [...CLOUD_PROVIDERS, ...LOCAL_PROVIDERS].filter((p) => on[p] || p === current);
}

/** The one in use first, then one for each other provider, then all the others. */
export async function loadUsableModels(kind: ModelKind, current: ModelPick = currentPick(kind)): Promise<ModelChoice[]> {
  const chosen = kind === "agent" ? loadAgentModelMap() : loadChatModelMap();
  const lists = await Promise.all((await enabledProviders(current.provider)).map(async (provider) => {
    try {
      const res = await fetch(`/api/models?provider=${provider}`, { signal: AbortSignal.timeout(LIST_MAX_MS) });
      const data = (await res.json()) as { models?: { name: string }[]; defaultModel?: string; error?: string };
      const models = data.error ? [] : (data.models ?? []).map((m) => m.name);
      const has = (m?: string) => (m && models.includes(m) ? m : undefined);
      const preferred = (provider === current.provider && has(current.model)) || has(chosen?.[provider]) || has(data.defaultModel) || models[0];
      return models.map((model): ModelChoice => ({
        provider, model, name: shortModelName(model), by: PROVIDER_LABELS[provider],
        current: provider === current.provider && model === preferred,
        first: model === preferred,
      }));
    } catch {
      return [];
    }
  }));
  const rank = (c: ModelChoice) => (c.current ? 0 : c.first ? 1 : 2);
  return lists.flat().sort((a, b) => rank(a) - rank(b));
}
