import { describe, it, expect, vi } from "vitest";
import { transcribeLocal, parseLocalSttModel, type NativeSttBridge, type NativeSttStatus } from "./localStt";

function status(installed: boolean, supported = true): NativeSttStatus {
  const m = { installed, bytes: 1 };
  return {
    supported,
    reason: supported ? null : "nope",
    models: { "parakeet-v3": m, "whisper-turbo": m, "whisper-small-en": m, "parakeet-110m": m },
    download: null,
  };
}

function bridge(over: Partial<NativeSttBridge> = {}): NativeSttBridge {
  return {
    status: vi.fn(async () => status(true)),
    transcribe: vi.fn(async () => ({ text: " native text ", ms: 5 })),
    ...over,
  };
}

const audio = new Float32Array(1600);
const browser = vi.fn(async () => ({ text: " browser text " }));

describe("parseLocalSttModel", () => {
  it("keeps known ids and defaults the rest to Parakeet V3", () => {
    expect(parseLocalSttModel("whisper-base")).toBe("whisper-base");
    expect(parseLocalSttModel("whisper-turbo")).toBe("whisper-turbo");
    expect(parseLocalSttModel(undefined)).toBe("parakeet-v3");
    expect(parseLocalSttModel("constructor")).toBe("parakeet-v3");
  });
});

describe("transcribeLocal", () => {
  it("uses the native engine when the model is downloaded", async () => {
    const b = bridge();
    const r = await transcribeLocal(audio, "parakeet-v3", { bridge: b, browser, vocabulary: ["Marven"] });
    expect(r).toEqual({ text: "native text", engine: "native" });
    expect(b.transcribe).toHaveBeenCalledWith("parakeet-v3", audio, ["Marven"]);
  });

  it("falls back to the browser when the model isn't downloaded, the engine is unavailable, or it fails", async () => {
    for (const b of [
      bridge({ status: async () => status(false) }),
      bridge({ status: async () => status(true, false) }),
      bridge({ transcribe: async () => { throw new Error("crashed"); } }),
    ]) {
      const r = await transcribeLocal(audio, "parakeet-v3", { bridge: b, browser });
      expect(r).toEqual({ text: "browser text", engine: "browser" });
    }
  });

  it("goes straight to the browser for browser models or outside Electron", async () => {
    const b = bridge();
    expect((await transcribeLocal(audio, "whisper-base", { bridge: b, browser })).engine).toBe("browser");
    expect(b.status).not.toHaveBeenCalled();
    expect((await transcribeLocal(audio, "parakeet-v3", { bridge: null, browser })).engine).toBe("browser");
  });
});
