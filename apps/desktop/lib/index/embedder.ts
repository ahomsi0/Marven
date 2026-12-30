export const EMBED_MODEL = "nomic-embed-text";
export const EMBED_DIM = 768;

/**
 * Read when each Embedder is constructed (not at module load): Electron's
 * applySettings can change OLLAMA_URL while the server is running, and
 * callers build a fresh Embedder per indexing/search run.
 */
function defaultOllamaUrl(): string {
  return process.env.OLLAMA_URL || "http://localhost:11434";
}

export interface EmbedderOptions {
  ollamaUrl?: string;
  model?: string;
  batchSize?: number;
}

export class Embedder {
  readonly url: string;
  readonly model: string;
  private readonly batchSize: number;

  constructor(opts: EmbedderOptions = {}) {
    this.url = (opts.ollamaUrl ?? defaultOllamaUrl()).replace(/\/$/, "");
    this.model = opts.model ?? EMBED_MODEL;
    this.batchSize = Math.max(1, opts.batchSize ?? 8);
  }

  /** Downloads the model if needed. With `download: false` it only reports that it's `missing`. */
  async ensureModelInstalled({ download = true }: { download?: boolean } = {}): Promise<{ ok: boolean; error?: string; missing?: boolean }> {
    try {
      const tagsRes = await fetch(`${this.url}/api/tags`);
      if (!tagsRes.ok) return { ok: false, error: `tags ${tagsRes.status}` };
      const data = (await tagsRes.json()) as { models?: Array<{ name: string }> };
      const has = (data.models ?? []).some((m) => m.name.split(":")[0] === this.model);
      if (has) return { ok: true };
      if (!download) return { ok: false, missing: true };
      const pull = await fetch(`${this.url}/api/pull`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: this.model }),
      });
      if (!pull.ok) return { ok: false, error: `pull ${pull.status}` };
      // Drain stream so the pull actually completes.
      if (pull.body) {
        const reader = (pull.body as any).getReader?.();
        if (reader) {
          while (true) {
            const { done } = await reader.read();
            if (done) break;
          }
        } else {
          await pull.text();
        }
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async embed(text: string): Promise<Float32Array> {
    let res: Response;
    try {
      res = await fetch(`${this.url}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, prompt: text }),
      });
    } catch (e) {
      throw new Error(
        `Could not connect to Ollama at ${this.url}. Is it running? (${e instanceof Error ? e.message : e})`,
      );
    }
    if (res.status === 404) {
      throw new Error(
        `The embedding model "${this.model}" isn't downloaded yet. Open Settings, find Codebase indexing ` +
          `and choose Reindex now to download it and index this folder.`,
      );
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Ollama /api/embeddings ${res.status}: ${body}`);
    }
    const data = (await res.json()) as { embedding: number[] };
    if (!Array.isArray(data.embedding)) throw new Error("Ollama returned no embedding");
    return Float32Array.from(data.embedding);
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = new Array(texts.length);
    let i = 0;
    while (i < texts.length) {
      const slice = texts.slice(i, i + this.batchSize);
      const start = i;
      const vecs = await Promise.all(slice.map((t) => this.embed(t)));
      for (let k = 0; k < vecs.length; k++) out[start + k] = vecs[k];
      i += this.batchSize;
    }
    return out;
  }
}
