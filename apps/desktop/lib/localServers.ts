// The AI apps that can run on the user's own computer, and what each is
// offering. Asked from the server: LM Studio and llama-server send no CORS
// headers by default, so the window itself can't reach them.

export const LOCAL_SERVER_IDS = ["ollama", "lmstudio", "llamaserver"] as const;
export type LocalServerId = (typeof LOCAL_SERVER_IDS)[number];

export interface LocalServer {
  id: LocalServerId;
  running: boolean;
  /** Where it was looked for, e.g. "localhost:1234". */
  address: string;
  /** Its address is this computer, not another one the user set up in Settings. */
  onThisComputer: boolean;
  /** Models it can chat with. */
  models: string[];
}

const TIMEOUT_MS = 2_500;

const addressOf: Record<LocalServerId, () => string> = {
  ollama: () => process.env.OLLAMA_URL || "http://localhost:11434",
  lmstudio: () => process.env.LM_STUDIO_URL || "http://localhost:1234",
  llamaserver: () => process.env.LLAMA_SERVER_URL || "http://localhost:8080",
};

/** Search-only models can't chat, and Ollama's "cloud" models run on Ollama's servers, not here. */
const canChatHere = (name: string) => !/embed|rerank/i.test(name) && !/[:-]cloud$/i.test(name);

async function look(id: LocalServerId): Promise<LocalServer> {
  const base = addressOf[id]().replace(/\/+$/, "");
  const found: LocalServer = { id, running: false, address: base.replace(/^https?:\/\//, ""), onThisComputer: false, models: [] };
  try {
    found.onThisComputer = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(base).hostname);
    const res = await fetch(base + (id === "ollama" ? "/api/tags" : "/v1/models"), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return found;
    const body = (await res.json()) as { models?: { name?: unknown }[]; data?: { id?: unknown }[] };
    const names = id === "ollama" ? body.models?.map((m) => m.name) : body.data?.map((m) => m.id);
    // Something else can be listening on the same port (8080 is popular).
    if (!Array.isArray(names)) return found;
    found.running = true;
    found.models = names.filter((n): n is string => typeof n === "string" && canChatHere(n));
  } catch {
    // Not running, or not answering.
  }
  return found;
}

export function findLocalServers(): Promise<LocalServer[]> {
  return Promise.all(LOCAL_SERVER_IDS.map(look));
}
