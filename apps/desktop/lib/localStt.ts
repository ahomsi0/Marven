"use client";

// Local speech-to-text, two engines:
//
// 1. Native (preferred): transcribe.cpp, the engine behind Handy, running in an
//    Electron utility process with Metal / Vulkan acceleration. Models are GGUF
//    files the user downloads once from Settings (see electron/stt/).
// 2. In-browser fallback: Whisper via transformers.js (WASM). Used when the
//    chosen native model isn't downloaded yet, the platform has no native
//    build, or the native engine fails. Its model downloads from Hugging Face's
//    CDN on first use and is cached in IndexedDB.
//
// Either way, audio never leaves the machine.

import { MULTILINGUAL_NATIVE_MODELS, whisperLanguageName, type VoiceLanguage } from "@/lib/voice/language";

export interface LocalSttProgress {
  status: "downloading" | "loading" | "ready" | "error";
  loaded?: number;     // bytes downloaded
  total?: number;      // total bytes for the current file
  file?: string;       // current file being downloaded
  message?: string;
}

// In-browser Whisper checkpoints. Tiny.en is the fallback whenever a native
// model can't be used: small download (~145MB fp32) and works on any machine.
export const LOCAL_STT_MODELS = {
  "whisper-tiny":  { id: "Xenova/whisper-tiny.en",         label: "Whisper Tiny",             sizeMb: 145 },
  "whisper-base":  { id: "Xenova/whisper-base.en",         label: "Whisper Base (more accurate)", sizeMb: 290 },
  "distil-tiny":   { id: "distil-whisper/distil-small.en", label: "Distil Small (fastest)",   sizeMb: 165 },
  // Multilingual: used for Arabic (or auto-detect) when no native model can.
  "whisper-base-multi": { id: "Xenova/whisper-base",        label: "Whisper Base (multilingual)", sizeMb: 290 },
} as const;
export type BrowserSttModel = keyof typeof LOCAL_STT_MODELS;
const BROWSER_FALLBACK: BrowserSttModel = "whisper-tiny";
const BROWSER_MULTILINGUAL: BrowserSttModel = "whisper-base-multi";
const isMultilingualBrowserModel = (m: BrowserSttModel) => !LOCAL_STT_MODELS[m].id.endsWith(".en");

// Native models; ids match electron/stt/models.js, which holds the URLs and checksums.
export const NATIVE_STT_MODELS = {
  "parakeet-v3":      { label: "Parakeet V3",            sizeMb: 740 },
  "whisper-turbo":    { label: "Whisper Large v3 Turbo", sizeMb: 620 },
  "whisper-small-en": { label: "Whisper Small.en",       sizeMb: 270 },
  "parakeet-110m":    { label: "Parakeet 110M",          sizeMb: 135 },
} as const;
export type NativeSttModel = keyof typeof NATIVE_STT_MODELS;

export type LocalSttModel = BrowserSttModel | NativeSttModel;
export const DEFAULT_LOCAL_STT_MODEL: LocalSttModel = "parakeet-v3";

export function isNativeSttModel(id: unknown): id is NativeSttModel {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(NATIVE_STT_MODELS, id);
}
export function isBrowserSttModel(id: unknown): id is BrowserSttModel {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(LOCAL_STT_MODELS, id);
}
/** A saved `voiceLocalModel` setting, or the default when it's missing or unknown. */
export function parseLocalSttModel(value: unknown): LocalSttModel {
  return isNativeSttModel(value) || isBrowserSttModel(value) ? value : DEFAULT_LOCAL_STT_MODEL;
}

export interface NativeSttStatus {
  supported: boolean;
  reason: string | null;
  models: Record<NativeSttModel, { installed: boolean; bytes: number }>;
  download: { id: NativeSttModel; loaded: number; total: number } | null;
}
export interface NativeSttProgress {
  id: NativeSttModel;
  state: "downloading" | "done" | "error" | "cancelled";
  loaded?: number;
  total?: number;
  error?: string;
}
export interface NativeSttBridge {
  status(): Promise<NativeSttStatus>;
  transcribe(model: NativeSttModel, pcm: Float32Array, vocabulary?: string[], language?: VoiceLanguage): Promise<{ text: string; ms: number }>;
  warm?(model: NativeSttModel): Promise<boolean>;
  download?(model: NativeSttModel): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  cancelDownload?(): Promise<void>;
  remove?(model: NativeSttModel): Promise<void>;
  onProgress?(cb: (p: NativeSttProgress) => void): () => void;
}

/** The Electron bridge to the native engine, or null outside Electron. */
export function nativeSttBridge(): NativeSttBridge | null {
  if (typeof window === "undefined") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stt = (window as any).marvenElectron?.stt;
  return stt && typeof stt.transcribe === "function" ? (stt as NativeSttBridge) : null;
}

/**
 * Transcribe 16 kHz mono audio with the chosen local model. A native model is
 * used when it's downloaded and the engine is healthy; otherwise (or if the
 * native call fails) the in-browser Whisper fallback runs instead.
 */
export async function transcribeLocal(
  audio: Float32Array,
  model: LocalSttModel,
  opts: {
    vocabulary?: string[];
    language?: VoiceLanguage;
    bridge?: NativeSttBridge | null;
    browser?: (audio: Float32Array, language: VoiceLanguage) => Promise<{ text: string }>;
  } = {},
): Promise<{ text: string; engine: "native" | "browser"; model: LocalSttModel }> {
  const bridge = opts.bridge === undefined ? nativeSttBridge() : opts.bridge;
  const language = opts.language ?? "en";
  // English-only models can't hear Arabic: use a multilingual one instead.
  const needsMultilingual = language !== "en";
  if (isNativeSttModel(model) && bridge) {
    try {
      const status = await bridge.status();
      const candidates: NativeSttModel[] = needsMultilingual
        ? [model, ...MULTILINGUAL_NATIVE_MODELS].filter((m, i, a) => a.indexOf(m) === i && (MULTILINGUAL_NATIVE_MODELS as readonly string[]).includes(m)) as NativeSttModel[]
        : [model];
      const pick = status.supported ? candidates.find((m) => status.models[m]?.installed) : undefined;
      if (pick) {
        const { text } = await bridge.transcribe(pick, audio, opts.vocabulary, language);
        return { text: text.trim(), engine: "native", model: pick };
      }
    } catch (err) {
      console.warn("[localStt] native engine failed, using in-browser Whisper:", err);
    }
  }
  let browserModel: BrowserSttModel = isBrowserSttModel(model) ? model : BROWSER_FALLBACK;
  // In-browser Whisper can't detect the language (it assumes English), so
  // only Arabic needs the multilingual model here.
  if (language === "ar" && !isMultilingualBrowserModel(browserModel)) browserModel = BROWSER_MULTILINGUAL;
  setLocalSttModel(browserModel);
  const run = opts.browser ?? (async (a: Float32Array, lang: VoiceLanguage) => (await getLocalSttPipeline())(a, lang));
  const { text } = await run(audio, language);
  return { text: text.trim(), engine: "browser", model: browserModel };
}

let currentModelKey: BrowserSttModel = BROWSER_FALLBACK;
// Pipeline is a singleton PER MODEL — if the user switches to a different
// local checkpoint, we throw away the old pipeline and lazy-load the new one
// on the next transcription.
let pipelinePromise: Promise<TranscribeFn> | null = null;

export function setLocalSttModel(key: LocalSttModel) {
  const next = isBrowserSttModel(key) ? key : BROWSER_FALLBACK;
  if (next === currentModelKey) return;
  currentModelKey = next;
  pipelinePromise = null;
}

// We coalesce progress updates to whichever caller most recently subscribed.
// transformers.js fires progress at module construction, so callers that
// subscribe late still want to see fresh updates as bytes stream in.
let activeProgressCb: ((e: LocalSttProgress) => void) | null = null;

const downloadListeners = new Set<(mb: { done: number; total: number }) => void>();
let downloads: Record<string, { done: number; total: number }> = {};

/** The in-browser model being downloaded (its first use), all its files together. */
export function onSpeechModelDownload(cb: (mb: { done: number; total: number }) => void): () => void {
  downloadListeners.add(cb);
  return () => { downloadListeners.delete(cb); };
}

function reportDownload(file: string, loaded: number, total: number) {
  downloads[file] = { done: loaded, total };
  const all = Object.values(downloads);
  const mb = (key: "done" | "total") => Math.round(all.reduce((n, f) => n + f[key], 0) / 1024 / 1024);
  downloadListeners.forEach((cb) => cb({ done: mb("done"), total: mb("total") }));
}

type TranscribeFn = (audio: Float32Array, language?: VoiceLanguage) => Promise<{ text: string }>;

/**
 * Lazy-load the Whisper pipeline. Subsequent calls return the same promise;
 * if you pass `onProgress`, it overrides any previous subscriber so the
 * Settings UI always shows the latest download bytes.
 */
export function getLocalSttPipeline(
  onProgress?: (e: LocalSttProgress) => void,
): Promise<TranscribeFn> {
  if (onProgress) activeProgressCb = onProgress;

  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      try {
        downloads = {};
        console.log("[localStt] loading transformers.js…");
        // Dynamic import — keeps the heavy onnxruntime-web out of the SSR
        // bundle and the initial client chunk. Only fetched once the user
        // actually triggers local STT.
        const tf = await import("@huggingface/transformers");
        const { pipeline, env } = tf;

        // Force remote model download (Hugging Face CDN), but cache locally
        // via IndexedDB.
        env.allowLocalModels = false;
        env.allowRemoteModels = true;

                activeProgressCb?.({ status: "loading", message: "Loading model…" });

        // Pin the backend + precision. The transformers.js default tries WebGPU
        // first, which pulls a quantized Whisper variant whose scale tensors
        // are sometimes missing from the ONNX bundle ("Missing required scale:
        // model.decoder.embed_tokens.weight_merged_0_scale"). WASM + fp32 is
        // the well-trodden path: a bit slower on capable GPUs but reliable,
        // and whisper-tiny is small enough that latency stays comfortable.
        const modelEntry = LOCAL_STT_MODELS[currentModelKey];
        console.log(`[localStt] using model:`, modelEntry.label, `(${modelEntry.id})`);
        const pipe = await pipeline(
          "automatic-speech-recognition",
          modelEntry.id,
          {
            device: "wasm",
            dtype: "fp32",
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            progress_callback: (data: any) => {
              if (data?.status === "progress" && data?.total) {
                const pct = ((data.loaded / data.total) * 100).toFixed(0);
                console.log(`[localStt] ${data.file}: ${pct}% (${(data.loaded/1024/1024).toFixed(1)} / ${(data.total/1024/1024).toFixed(1)} MB)`);
              } else if (data?.status === "ready") {
                console.log("[localStt] file ready:", data?.file ?? "(unnamed)");
              }
              if (data?.status === "progress" && data.file && data.total) reportDownload(data.file, data.loaded ?? 0, data.total);
              if (!activeProgressCb) return;
              if (data?.status === "progress") {
                activeProgressCb({
                  status: "downloading",
                  loaded: data.loaded,
                  total: data.total,
                  file: data.file,
                });
              } else if (data?.status === "ready") {
                activeProgressCb({ status: "ready" });
              }
            },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        );

        console.log("[localStt] pipeline ready — Whisper local is live");
        activeProgressCb?.({ status: "ready" });

        const multilingual = isMultilingualBrowserModel(currentModelKey);
        return async (audio: Float32Array, language: VoiceLanguage = "en") => {
          const name = multilingual ? whisperLanguageName(language) : undefined;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const result = await (pipe as any)(audio, {
            return_timestamps: false,
            ...(multilingual ? { task: "transcribe", ...(name ? { language: name } : {}) } : {}),
          });
          const text = typeof result === "object" && result && "text" in result
            ? String((result as { text?: string }).text ?? "")
            : "";
          return { text: text.trim() };
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "local STT failed to load";
        activeProgressCb?.({ status: "error", message });
        // Reset so the next call can retry from scratch
        pipelinePromise = null;
        throw err;
      }
    })();
  }

  return pipelinePromise;
}

/**
 * Decode a recorded audio Blob (WebM/Ogg/etc.) into a mono Float32Array
 * sampled at 16kHz — what Whisper expects. Browsers record at the device's
 * native rate (typically 48kHz) so we run it through OfflineAudioContext for
 * the mixdown + resample.
 */
export async function blobToFloat32Mono16k(blob: Blob): Promise<Float32Array> {
  const arrayBuf = await blob.arrayBuffer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Ctx: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) throw new Error("AudioContext not supported in this environment");

  // Decoding with an AudioContext we then close — this is the safe pattern
  // for one-off decodes. We pass a sliced ArrayBuffer because decodeAudioData
  // transfers ownership of the buffer.
  const ctx = new Ctx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));

    // Fast path — already mono and 16k
    if (decoded.sampleRate === 16000 && decoded.numberOfChannels === 1) {
      return decoded.getChannelData(0).slice();
    }

    // Resample + mixdown via OfflineAudioContext. Length is rounded up so we
    // don't truncate the trailing sample.
    const targetLength = Math.max(1, Math.ceil(decoded.duration * 16000));
    const offline = new OfflineAudioContext(1, targetLength, 16000);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    // .slice() detaches from the AudioBuffer so subsequent GC of the buffer
    // doesn't invalidate the data we pass to Whisper.
    return rendered.getChannelData(0).slice();
  } finally {
    try { await ctx.close(); } catch { /* ignore */ }
  }
}
