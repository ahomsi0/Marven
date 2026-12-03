import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

// models.js is CommonJS (Electron main process), so load it with require.
const require = createRequire(import.meta.url);
const models = require("./models") as {
  NATIVE_STT_MODELS: Record<string, { repo: string; revision: string; file: string; bytes: number; sha256: string }>;
  isNativeModelId: (id: unknown) => boolean;
  modelUrl: (m: { repo: string; revision: string; file: string }) => string;
  isInstalled: (dir: string, id: string) => boolean;
  nativePackageAvailable: (platform: string, arch: string, resolve: (p: string) => string) => boolean;
  downloadModel: (
    id: string,
    dir: string,
    opts: {
      fetchImpl: (url: string, init?: unknown) => Promise<Response>;
      signal?: AbortSignal;
      onProgress?: (p: { loaded: number; total: number }) => void;
      catalog?: Record<string, { file: string; bytes: number; sha256: string; repo: string; revision: string }>;
    },
  ) => Promise<string>;
  removeModel: (dir: string, id: string) => void;
};

const payload = Buffer.from("not really a gguf, but bytes are bytes");
const sha = crypto.createHash("sha256").update(payload).digest("hex");
const catalog = {
  tiny: { repo: "org/repo", revision: "abc", file: "tiny.gguf", bytes: payload.length, sha256: sha },
};

function respond(body: Buffer, status = 200): Promise<Response> {
  // Split into two chunks to exercise streaming.
  const half = Math.floor(body.length / 2);
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(body.subarray(0, half)));
      c.enqueue(new Uint8Array(body.subarray(half)));
      c.close();
    },
  });
  return Promise.resolve(new Response(stream, { status }));
}

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-stt-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("native STT catalog", () => {
  it("pins every model to a revision and a sha256", () => {
    for (const [id, m] of Object.entries(models.NATIVE_STT_MODELS)) {
      expect(models.isNativeModelId(id)).toBe(true);
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.file.endsWith(".gguf")).toBe(true);
      expect(models.modelUrl(m)).toBe(`https://huggingface.co/${m.repo}/resolve/${m.revision}/${m.file}`);
    }
    expect(models.isNativeModelId("whisper-tiny")).toBe(false);
    expect(models.isNativeModelId("__proto__")).toBe(false);
  });

  it("knows whether this platform has a native build installed", () => {
    const found = (p: string) => p;
    const missing = () => { throw new Error("not found"); };
    expect(models.nativePackageAvailable("darwin", "arm64", found)).toBe(true);
    expect(models.nativePackageAvailable("darwin", "arm64", missing)).toBe(false);
    expect(models.nativePackageAvailable("win32", "arm64", found)).toBe(false);
  });
});

describe("downloadModel", () => {
  it("writes the verified file and reports progress", async () => {
    const seen: number[] = [];
    const out = await models.downloadModel("tiny", dir, {
      fetchImpl: () => respond(payload),
      onProgress: (p) => seen.push(p.loaded),
      catalog,
    });
    expect(fs.readFileSync(out)).toEqual(payload);
    expect(seen.at(-1)).toBe(payload.length);
    expect(fs.existsSync(`${out}.part`)).toBe(false);
  });

  it("rejects a file whose checksum doesn't match and leaves nothing behind", async () => {
    const tampered = Buffer.from(payload);
    tampered[0] ^= 0xff;
    await expect(
      models.downloadModel("tiny", dir, { fetchImpl: () => respond(tampered), catalog }),
    ).rejects.toThrow(/checksum/);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("rejects a truncated or oversized download", async () => {
    await expect(
      models.downloadModel("tiny", dir, { fetchImpl: () => respond(payload.subarray(1)), catalog }),
    ).rejects.toThrow(/ended early/);
    await expect(
      models.downloadModel("tiny", dir, { fetchImpl: () => respond(Buffer.concat([payload, payload])), catalog }),
    ).rejects.toThrow(/larger than expected/);
    // Nothing turns up late either (the file's open must not land after cleanup).
    await new Promise((r) => setTimeout(r, 50));
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("surfaces HTTP errors and unknown ids", async () => {
    await expect(
      models.downloadModel("tiny", dir, { fetchImpl: () => respond(Buffer.alloc(0), 404), catalog }),
    ).rejects.toThrow(/HTTP 404/);
    await expect(
      models.downloadModel("nope", dir, { fetchImpl: () => respond(payload), catalog }),
    ).rejects.toThrow(/Unknown model/);
  });
});

describe("isInstalled / removeModel", () => {
  it("counts a model as installed only at its exact size", () => {
    const m = models.NATIVE_STT_MODELS["parakeet-110m"];
    const p = path.join(dir, m.file);
    fs.writeFileSync(p, "short");
    expect(models.isInstalled(dir, "parakeet-110m")).toBe(false);
    models.removeModel(dir, "parakeet-110m");
    expect(fs.existsSync(p)).toBe(false);
  });
});
