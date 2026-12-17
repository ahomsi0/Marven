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
    expect(r).toEqual({ text: "native text", engine: "native", model: "parakeet-v3" });
    expect(b.transcribe).toHaveBeenCalledWith("parakeet-v3", audio, ["Marven"], "en");
  });

  it("falls back to the browser when the model isn't downloaded, the engine is unavailable, or it fails", async () => {
    for (const b of [
      bridge({ status: async () => status(false) }),
      bridge({ status: async () => status(true, false) }),
      bridge({ transcribe: async () => { throw new Error("crashed"); } }),
    ]) {
      const r = await transcribeLocal(audio, "parakeet-v3", { bridge: b, browser });
      expect(r).toEqual({ text: "browser text", engine: "browser", model: "whisper-tiny" });
    }
  });

  it("goes straight to the browser for browser models or outside Electron", async () => {
    const b = bridge();
    expect((await transcribeLocal(audio, "whisper-base", { bridge: b, browser })).engine).toBe("browser");
    expect(b.status).not.toHaveBeenCalled();
    expect((await transcribeLocal(audio, "parakeet-v3", { bridge: null, browser })).engine).toBe("browser");
  });
});

describe("transcribeLocal in Arabic", () => {
  const only = (installed: string[]): NativeSttStatus => {
    const st = status(false);
    for (const id of installed) st.models[id as keyof typeof st.models] = { installed: true, bytes: 1 };
    return st;
  };

  it("switches an English-only native model to Whisper Turbo when it's downloaded", async () => {
    const b = bridge({ status: async () => only(["parakeet-v3", "whisper-turbo"]) });
    const r = await transcribeLocal(audio, "parakeet-v3", { bridge: b, browser, language: "ar" });
    expect(r.model).toBe("whisper-turbo");
    expect(b.transcribe).toHaveBeenCalledWith("whisper-turbo", audio, undefined, "ar");
  });

  it("uses the multilingual in-browser model when no native model knows Arabic", async () => {
    const b = bridge({ status: async () => only(["parakeet-v3"]) });
    const br = vi.fn(async () => ({ text: "مرحبا" }));
    const r = await transcribeLocal(audio, "parakeet-v3", { bridge: b, browser: br, language: "ar" });
    expect(r).toEqual({ text: "مرحبا", engine: "browser", model: "whisper-base-multi" });
    expect(br).toHaveBeenCalledWith(audio, "ar");
    expect(b.transcribe).not.toHaveBeenCalled();
  });

  it("swaps an English-only browser model for the multilingual one", async () => {
    expect((await transcribeLocal(audio, "whisper-tiny", { bridge: null, browser, language: "ar" })).model).toBe("whisper-base-multi");
    // In-browser Whisper can't detect languages, so auto stays on the chosen model.
    expect((await transcribeLocal(audio, "whisper-tiny", { bridge: null, browser, language: "auto" })).model).toBe("whisper-tiny");
  });
});
