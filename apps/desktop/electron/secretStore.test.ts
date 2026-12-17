import { describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { createSecretStore } = require("./secretStore") as {
  createSecretStore: (s: unknown, log?: unknown) => {
    isAvailable(): boolean;
    init(stored: Record<string, unknown>, keys: string[]): Promise<Record<string, string>>;
    read(raw: unknown): string;
    encrypt(v: string): Promise<string>;
  };
};

// A stand-in for safeStorage: "encrypts" by reversing and tagging.
function fakeSafeStorage({ available = true, reEncrypt = false } = {}) {
  const enc = (s: string) => Buffer.from(`E(${[...s].reverse().join("")})`);
  const dec = (b: Buffer) => {
    const t = b.toString();
    if (!t.startsWith("E(")) throw new Error("bad ciphertext");
    return [...t.slice(2, -1)].reverse().join("");
  };
  return {
    isAsyncEncryptionAvailable: vi.fn(async () => available),
    encryptStringAsync: vi.fn(async (s: string) => enc(s)),
    decryptStringAsync: vi.fn(async (b: Buffer) => ({ result: dec(b), shouldReEncrypt: reEncrypt })),
    // the deprecated sync API must not be used
    encryptString: vi.fn(() => { throw new Error("sync encryptString used"); }),
    decryptString: vi.fn(() => { throw new Error("sync decryptString used"); }),
  };
}
const quiet = { warn: () => {}, error: () => {} };
const v1 = (plain: string) => `enc:v1:${Buffer.from(`E(${[...plain].reverse().join("")})`).toString("base64")}`;

describe("secretStore", () => {
  it("reads keys saved by the old sync API, and moves them to the new format", async () => {
    const ss = fakeSafeStorage();
    const store = createSecretStore(ss, quiet);
    const stored = { groqApiKey: v1("gsk_old"), other: "x" };
    const rewrite = await store.init(stored, ["groqApiKey", "openaiApiKey"]);
    expect(store.read(stored.groqApiKey)).toBe("gsk_old");
    expect(rewrite.groqApiKey).toMatch(/^enc:v2:/);
    expect(store.read(rewrite.groqApiKey)).toBe("gsk_old");
    expect(ss.encryptString).not.toHaveBeenCalled();
    expect(ss.decryptString).not.toHaveBeenCalled();
  });

  it("encrypts plaintext keys at startup, and new keys on save", async () => {
    const store = createSecretStore(fakeSafeStorage(), quiet);
    const rewrite = await store.init({ openaiApiKey: "sk-plain" }, ["openaiApiKey"]);
    expect(rewrite.openaiApiKey).toMatch(/^enc:v2:/);
    expect(store.read(rewrite.openaiApiKey)).toBe("sk-plain");
    const saved = await store.encrypt("sk-new");
    expect(saved).toMatch(/^enc:v2:/);
    expect(store.read(saved)).toBe("sk-new");
  });

  it("re-encrypts when the OS says the key changed", async () => {
    const store = createSecretStore(fakeSafeStorage({ reEncrypt: true }), quiet);
    const first = await store.encrypt("k"); // before init: not available yet → plaintext
    expect(first).toBe("k");
    const raw = `enc:v2:${Buffer.from("E(k)").toString("base64")}`;
    const rewrite = await store.init({ a: raw }, ["a"]);
    expect(rewrite.a).toMatch(/^enc:v2:/);
  });

  it("without secure storage keeps keys in plaintext and never erases encrypted ones", async () => {
    const store = createSecretStore(fakeSafeStorage({ available: false }), quiet);
    const stored = { a: "plain", b: v1("secret") };
    const rewrite = await store.init(stored, ["a", "b"]);
    expect(rewrite).toEqual({});
    expect(store.isAvailable()).toBe(false);
    expect(store.read("plain")).toBe("plain");
    expect(store.read(stored.b)).toBe(""); // unreadable here, but left untouched on disk
    expect(await store.encrypt("new")).toBe("new");
  });

  it("survives a value that can't be decrypted", async () => {
    const store = createSecretStore(fakeSafeStorage(), quiet);
    const bad = `enc:v1:${Buffer.from("garbage").toString("base64")}`;
    const rewrite = await store.init({ a: bad }, ["a"]);
    expect(store.read(bad)).toBe("");
    expect(rewrite).toEqual({});
  });
});
