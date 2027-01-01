import { useEffect, useState } from "react";
import type { AIProvider, ConversationMode, OllamaModel } from "@/types";
import type { ModelPick } from "@/lib/usableModels";
import {
  onKeptPick,
  loadChatProvider,
  loadAgentProvider,
  loadChatModelMap,
  loadAgentModelMap,
  saveChatProvider,
  saveAgentProvider,
  saveChatModelMap,
  saveAgentModelMap,
} from "@/lib/modelPrefs";

/**
 * The chat and agent model picks (each mode remembers its own provider and
 * per-provider model), the model list for the active provider, and keeping
 * the active pick on a model that provider offers.
 */
export function useModelSelection(activeMode: ConversationMode) {
  // Chat and agent each remember their OWN provider + per-provider model
  // independently. The user's mental model is "the agent's brain is separate
  // from my chat model" — picking llama 8B for fast chat shouldn't disturb
  // the agent, and picking Claude for the agent shouldn't bleed into chat.
  const [chatProvider, setChatProvider]   = useState<AIProvider>("groq");
  const [agentProvider, setAgentProvider] = useState<AIProvider>("groq");
  const [models, setModels] = useState<OllamaModel[]>([]);
  const emptyModelMap: Record<AIProvider, string> = {
    groq: "",
    ollama: "",
    nim: "",
    openrouter: "",
    openai: "",
    anthropic: "",
    lmstudio: "",
    llamaserver: "",
    claudecode: "",
  };
  const [chatModelByProvider, setChatModelByProvider] = useState<Record<AIProvider, string>>(emptyModelMap);
  const [agentModelByProvider, setAgentModelByProvider] = useState<Record<AIProvider, string>>(emptyModelMap);

  // Nothing is saved until the stored picks have been read: a window closed or
  // reloaded in between would otherwise replace them with the defaults above.
  const [restored, setRestored] = useState(false);

  // Hydrate the persisted per-mode provider/model picks AFTER the initial
  // render so they outlive an app restart. Without this, both modes get
  // re-seeded with the same provider default on every launch — which made
  // "chat and agent share a model" feel like an unfixed bug.
  useEffect(() => {
    const cp = loadChatProvider();
    const ap = loadAgentProvider();
    const cmm = loadChatModelMap();
    const amm = loadAgentModelMap();
    if (cp) setChatProvider(cp);
    if (ap) setAgentProvider(ap);
    if (cmm) setChatModelByProvider(cmm);
    if (amm) setAgentModelByProvider(amm);
    setRestored(true);
    // Run-once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist on every change. Cheap — localStorage writes are sync but small.
  useEffect(() => { if (restored) saveChatProvider(chatProvider); }, [restored, chatProvider]);
  useEffect(() => { if (restored) saveAgentProvider(agentProvider); }, [restored, agentProvider]);
  useEffect(() => { if (restored) saveChatModelMap(chatModelByProvider); }, [restored, chatModelByProvider]);
  useEffect(() => { if (restored) saveAgentModelMap(agentModelByProvider); }, [restored, agentModelByProvider]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | null>(null);
  // Which provider `models` belongs to, and the route's ranked default for it.
  const [modelsFor, setModelsFor] = useState<{ provider: AIProvider; defaultModel: string } | null>(null);

  // A key or address that was just saved can bring back a list that failed to load.
  const [reload, setReload] = useState(0);
  const noModels = !modelsLoading && models.length === 0;
  useEffect(() => {
    if (!noModels) return;
    const again = () => setReload((n) => n + 1);
    window.addEventListener("marven:settings-changed", again);
    return () => window.removeEventListener("marven:settings-changed", again);
  }, [noModels]);

  const provider = activeMode === "agent" ? agentProvider : chatProvider;
  const selectedModel =
    activeMode === "agent"
      ? agentModelByProvider[provider]
      : chatModelByProvider[provider];

  // ─── Load models ───────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    async function loadModels() {
      setModelsLoading(true);
      setModelsError(null);
      try {
        const res = await fetch(`/api/models?provider=${provider}`);
        const data = await res.json();
        if (cancelled) return;
        const nextModels: OllamaModel[] = data.models ?? [];
        setModels(nextModels);
        setModelsFor({ provider, defaultModel: typeof data.defaultModel === "string" ? data.defaultModel : "" });
        if (data.error) setModelsError(data.error as string);
      } catch {
        if (!cancelled) {
          setModels([]);
          setModelsFor(null);
          setModelsError(`Could not load ${provider} models`);
        }
      } finally {
        if (!cancelled) setModelsLoading(false);
      }
    }
    loadModels();
    return () => { cancelled = true; };
  }, [provider, reload]);

  // Keep the ACTIVE mode's pick on a model the provider actually offers. This
  // re-checks whenever the list, the mode or the pick changes — not only when
  // the provider changes — so a stale pick (a retired model, one saved from the
  // offline fallback list, or one restored from an old conversation) gets
  // replaced by the route's ranked default instead of failing every send. The
  // other mode keeps its own pick until it's active.
  useEffect(() => {
    if (modelsLoading || !modelsFor || modelsFor.provider !== provider) return;
    if (models.length === 0) {
      if (!selectedModel && modelsFor.defaultModel) {
        const setter = activeMode === "agent" ? setAgentModelByProvider : setChatModelByProvider;
        setter((prev) => ({ ...prev, [provider]: modelsFor.defaultModel }));
      }
      return;
    }
    if (models.some((m) => m.name === selectedModel)) return;
    const fallback = models.some((m) => m.name === modelsFor.defaultModel) ? modelsFor.defaultModel : models[0].name;
    const setter = activeMode === "agent" ? setAgentModelByProvider : setChatModelByProvider;
    setter((prev) => ({ ...prev, [provider]: fallback }));
  }, [models, modelsFor, modelsLoading, provider, activeMode, selectedModel]);

  function handleModelSelect(nextProvider: AIProvider, model: string) {
    // Provider and model change together, into the active mode's buckets only
    // — chat and agent are independent so picking a fast chat model doesn't
    // pin the agent to it. (Setting them in two calls filed the model under
    // the previous provider, read from a stale closure.)
    if (activeMode === "agent") {
      setAgentProvider(nextProvider);
      setAgentModelByProvider((prev) => ({ ...prev, [nextProvider]: model }));
    } else {
      setChatProvider(nextProvider);
      setChatModelByProvider((prev) => ({ ...prev, [nextProvider]: model }));
    }
  }

  /** Picked for one of the two, whichever is shown (asked by voice, or kept by Mini Me). */
  function pickFor(kind: "chat" | "agent", { provider: next, model }: ModelPick) {
    (kind === "agent" ? setAgentProvider : setChatProvider)(next);
    (kind === "agent" ? setAgentModelByProvider : setChatModelByProvider)((prev) => ({ ...prev, [next]: model }));
  }

  // Mini Me saves one from his own window ("Don't ask again").
  useEffect(() => onKeptPick(pickFor), []); // eslint-disable-line react-hooks/exhaustive-deps -- it only sets state

  /** What setup found or the user added there, for both chat and the agent. */
  function startWith(next: AIProvider, model?: string) {
    setChatProvider(next);
    setAgentProvider(next);
    if (!model) return;
    setChatModelByProvider((prev) => ({ ...prev, [next]: model }));
    setAgentModelByProvider((prev) => ({ ...prev, [next]: model }));
  }

  return {
    startWith,
    pickFor,
    setChatProvider,
    setAgentProvider,
    setChatModelByProvider,
    setAgentModelByProvider,
    provider,
    selectedModel,
    models,
    modelsLoading,
    modelsError,
    handleModelSelect,
  };
}
