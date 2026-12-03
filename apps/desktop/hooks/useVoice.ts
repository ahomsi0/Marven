"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { blobToFloat32Mono16k, transcribeLocal, parseLocalSttModel, isNativeSttModel, nativeSttBridge, DEFAULT_LOCAL_STT_MODEL, type LocalSttModel } from "@/lib/localStt";

export type VoiceState = "idle" | "wake-listening" | "command-listening";
export type SttProvider = "groq" | "local";

// Wake match — must be at the START of the transcription AND must include
// the "hey/ok/okay" prefix. Making the prefix required (was optional) cuts
// almost all false-wakes: Whisper-tiny tends to hallucinate "Marvin" from
// silence or ambient noise, which used to be enough on its own to fire.
const WAKE_WORD_REGEX =
  /^\s*[,.!?]*\s*(?:hey|ok|okay)\s*[,.]?\s*(?:marv|merv)(?:en|in|yn|on|an)?\b/i;

const SPEECH_THRESHOLD = 0.006; // RMS above = speaking
const SPEECH_END_MS    = 600;   // ms of silence that ends an utterance
const CMD_SILENCE_MS   = 2000;  // ms of silence that ends command recording
const CMD_MAX_MS       = 12000; // hard stop if the mic opens and no clear end arrives
// The mic level is sampled on a timer, not requestAnimationFrame: rAF stops
// while the window is minimized or hidden, and Marven has to keep hearing
// "Hey Marven" then (main keeps this window's timers unthrottled while the
// wake word is on).
const VAD_TICK_MS      = 40;
const scheduleTick = (fn: () => void) => window.setTimeout(fn, VAD_TICK_MS);
const cancelTick = (id: number) => window.clearTimeout(id);

function hasWakeWord(t: string) { return WAKE_WORD_REGEX.test(t); }
function stripWakeWord(t: string) {
  return t.replace(WAKE_WORD_REGEX, "").replace(/^[\s,.:;!?-]+/, "").trim();
}

// Build a regex that matches a custom phrase at the start of a transcription,
// tolerating punctuation/spaces that Whisper sometimes injects between words.
function buildCustomWakeRegex(phrase: string): RegExp {
  const escaped = phrase
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&") // escape regex specials
    .split(/\s+/)                              // split into words
    .join("[\\s,.:;!?]*");                     // allow punctuation between words
  return new RegExp(`^\\s*[,.!?]*\\s*${escaped}`, "i");
}
function matchesCustomWake(text: string, phrase: string): boolean {
  if (!phrase) return false;
  return buildCustomWakeRegex(phrase).test(text.trim());
}
function stripCustomWake(text: string, phrase: string): string {
  return text.trim().replace(buildCustomWakeRegex(phrase), "").replace(/^[\s,.:;!?-]+/, "").trim();
}

function preferredMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", ""])
    if (!m || MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

async function transcribeBlob(
  blob: Blob,
  prompt?: string,
  provider: SttProvider = "groq",
  localModel: LocalSttModel = DEFAULT_LOCAL_STT_MODEL,
): Promise<{ text: string; error?: string }> {
  // ~1 KB is roughly half a second of Opus audio. Below that Groq's STT often
  // rejects the upload with "could not process file - is it a valid media
  // file?" — silently skip so we don't show a confusing dev-overlay error.
  if (blob.size < 1024) {
    console.warn("[stt] blob too small:", blob.size, "bytes — skipping");
    return { text: "" };
  }

  // ── Local: the native engine (transcribe.cpp) when its model is downloaded,
  //    else in-browser Whisper. Fully offline either way. ──
  if (provider === "local") {
    try {
      const audio = await blobToFloat32Mono16k(blob);
      // While listening for the wake word, bias the model toward "Marven"
      // (models without vocabulary support ignore this).
      const { text, engine } = await transcribeLocal(audio, localModel, {
        vocabulary: prompt ? ["Marven"] : undefined,
      });
      console.log(`[stt] local (${engine}, ${localModel})`);
      return { text };
    } catch (e) {
      console.error("[stt] local STT failed:", e);
      return { text: "", error: e instanceof Error ? e.message : "local STT failed" };
    }
  }

  const rawType = blob.type.split(";")[0].trim();
  const ext = rawType.includes("ogg") ? "ogg" : rawType.includes("mp4") ? "mp4" : "webm";
  const form = new FormData();
  form.append("audio", new File([blob], `audio.${ext}`, { type: rawType }));
  if (prompt) form.append("prompt", prompt);
  try {
    const res = await fetch("/api/stt", { method: "POST", body: form });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("[stt] API error", res.status, errText);
      let message = `STT ${res.status}`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed.error) message = parsed.error;
      } catch { /* not json */ }
      if (res.status === 500 && /api key/i.test(message)) {
        message = "Groq API key missing — add it in Settings → Model APIs";
      }
      return { text: "", error: message };
    }
    const data = await res.json();
    return { text: (data.text ?? "").trim() };
  } catch (e) {
    console.error("[stt] fetch error:", e);
    return { text: "", error: e instanceof Error ? e.message : "network error" };
  }
}

export function useVoice(
  onCommand: (text: string) => void,
  onWakeWordDetected?: () => void,
  onInterimTranscript?: (text: string) => void,
) {
  const [voiceState, setVoiceState]   = useState<VoiceState>("idle");
  const [isSupported, setIsSupported] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [voiceError, setVoiceError]   = useState<string | null>(null);
  const [lastHeard, setLastHeard]     = useState<string>("");
  // True while a spoken command is being turned into text (after the mic closes).
  const [transcribing, setTranscribing] = useState(false);
  // Mirror of sttProviderRef.current as React state so consumers (e.g. the
  // InputBar badge) re-render when the user flips the setting.
  const [sttProvider, setSttProvider] = useState<SttProvider>("local");

  const wakeEnabledRef = useRef(false);
  const onCommandRef   = useRef(onCommand);           onCommandRef.current   = onCommand;
  const onWakeRef      = useRef(onWakeWordDetected);  onWakeRef.current      = onWakeWordDetected;
  const onInterimRef   = useRef(onInterimTranscript); onInterimRef.current   = onInterimTranscript;
  const customWakePhraseRef = useRef<string>("");
  // Prevent double-firing: ignore commands sent within 2.5 s of the last one
  const lastCommandTimeRef = useRef<number>(0);

  // ── STT provider preference ───────────────────────────────────────────────
  // Default to "local" — wake-word transcription runs on the user's machine
  // unless they opt back into Groq Cloud. Loaded from Electron settings on
  // mount and refreshed when settings-changed events fire.
  const sttProviderRef = useRef<SttProvider>("local");
  const localModelRef  = useRef<LocalSttModel>(DEFAULT_LOCAL_STT_MODEL);
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = typeof window !== "undefined" ? (window as any).marvenElectron : null;
    if (!electron?.getSettings) return;

    const load = () => {
      electron.getSettings().then((s: { voiceSttProvider?: string; voiceLocalModel?: string; customWakeWord?: string }) => {
        const next: SttProvider = s?.voiceSttProvider === "groq" ? "groq" : "local";
        sttProviderRef.current = next;
        setSttProvider(next);
        localModelRef.current = parseLocalSttModel(s?.voiceLocalModel);
        customWakePhraseRef.current = (s?.customWakeWord ?? "").trim();
      }).catch(() => { /* keep default */ });
    };
    load();

    // Listen for in-app settings changes so flipping the provider in Settings
    // takes effect without a reload.
    const handler = () => load();
    window.addEventListener("marven:settings-changed", handler);
    return () => window.removeEventListener("marven:settings-changed", handler);
  }, []);

  // ── Wake state ────────────────────────────────────────────────────────────
  const wakeActiveRef  = useRef(false);
  const wakeStreamRef  = useRef<MediaStream | null>(null);
  const wakeRecRef     = useRef<MediaRecorder | null>(null);  // current utterance recorder
  const wakeTickRef     = useRef<number>(0);
  const wakeAudioRef   = useRef<{ ctx: AudioContext; analyser: AnalyserNode; buf: Float32Array } | null>(null);
  const wakeSilStart   = useRef<number>(0);
  const wakeSpeaking   = useRef(false);
  const wakeChecking   = useRef(false);
  const wakeMime       = useRef<string>("");
  const wakeChunks     = useRef<Blob[]>([]);

  // ── Command state ─────────────────────────────────────────────────────────
  const cmdActiveRef   = useRef(false);
  const cmdStreamRef   = useRef<MediaStream | null>(null);
  const cmdRecRef      = useRef<MediaRecorder | null>(null);
  const cmdChunksRef   = useRef<Blob[]>([]);
  const cmdTickRef      = useRef<number>(0);
  const cmdAudioRef    = useRef<{ ctx: AudioContext; analyser: AnalyserNode; buf: Float32Array } | null>(null);
  const cmdSilStart    = useRef<number>(0);
  const cmdSpeaking    = useRef(false);

  useEffect(() => { setIsSupported(!!navigator.mediaDevices?.getUserMedia); }, []);

  // ── Stop wake ──────────────────────────────────────────────────────────────
  const stopWakeListener = useCallback(() => {
    wakeActiveRef.current = false;
    cancelTick(wakeTickRef.current);
    if (wakeAudioRef.current) {
      try { wakeAudioRef.current.ctx.close(); } catch { /**/ }
      wakeAudioRef.current = null;
    }
    if (wakeRecRef.current?.state !== "inactive") try { wakeRecRef.current?.stop(); } catch { /**/ }
    wakeRecRef.current = null;
    wakeStreamRef.current?.getTracks().forEach(t => t.stop());
    wakeStreamRef.current = null;
    wakeChunks.current = [];
    wakeSpeaking.current = false;
    wakeChecking.current = false;
    wakeSilStart.current = 0;
  }, []);

  // ── Stop command ───────────────────────────────────────────────────────────
  const stopCommandCapture = useCallback(() => {
    cmdActiveRef.current = false;
    cancelTick(cmdTickRef.current);
    if (cmdAudioRef.current) {
      try { cmdAudioRef.current.ctx.close(); } catch { /**/ }
      cmdAudioRef.current = null;
    }
    if (cmdRecRef.current?.state !== "inactive") try { cmdRecRef.current?.stop(); } catch { /**/ }
    cmdStreamRef.current?.getTracks().forEach(t => t.stop());
    cmdStreamRef.current = null; cmdRecRef.current = null; cmdChunksRef.current = [];
  }, []);

  // ── Start a fresh MediaRecorder on the shared stream ──────────────────────
  // Strategy: one stream, one AudioContext (VAD), new MediaRecorder per utterance.
  // Stopping the recorder flushes a *complete* valid WebM blob — no header issues.
  const startWakeListener = useCallback(() => {
    if (wakeActiveRef.current) return;
    wakeActiveRef.current = true;
    wakeSpeaking.current  = false;
    wakeChecking.current  = false;
    wakeSilStart.current  = 0;
    wakeChunks.current    = [];

    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      if (!wakeActiveRef.current) { stream.getTracks().forEach(t => t.stop()); return; }
      wakeStreamRef.current = stream;
      wakeMime.current = preferredMime();

      // ── AudioContext VAD ───────────────────────────────────────────────────
      const ctx      = new AudioContext();
      const src      = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      wakeAudioRef.current = { ctx, analyser, buf };

      // ── Start the initial utterance recorder ───────────────────────────────
      function startRec() {
        if (!wakeActiveRef.current) return;
        const mime = wakeMime.current;
        const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        wakeRecRef.current = mr;
        wakeChunks.current = [];
        mr.ondataavailable = e => { if (e.data.size > 0) wakeChunks.current.push(e.data); };
        mr.start(100);
      }
      startRec();

      // ── RAF VAD loop ───────────────────────────────────────────────────────
      const tick = () => {
        if (!wakeActiveRef.current) return;

        analyser.getFloatTimeDomainData(buf);
        const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
        const now = Date.now();

        if (rms > SPEECH_THRESHOLD) {
          wakeSpeaking.current = true;
          wakeSilStart.current = 0;
        } else if (wakeSpeaking.current) {
          if (!wakeSilStart.current) wakeSilStart.current = now;

          if (now - wakeSilStart.current >= SPEECH_END_MS && !wakeChecking.current) {
            wakeSpeaking.current = false;
            wakeSilStart.current = 0;
            wakeChecking.current = true;

            // Stop current recorder — onstop gives us a complete valid WebM
            const mr = wakeRecRef.current;
            if (!mr || mr.state === "inactive") {
              wakeChecking.current = false;
              wakeTickRef.current = scheduleTick(tick);
              return;
            }

            const capturedChunks = wakeChunks.current;
            const capturedMime   = wakeMime.current || "audio/webm";
            wakeChunks.current   = [];
            wakeRecRef.current   = null;

            mr.onstop = () => {
              // stop() flushes one final dataavailable BEFORE firing stop —
              // that tail chunk lands in the fresh wakeChunks array we just
              // swapped in. Include it, otherwise the last ~100ms of speech
              // is discarded from every utterance (and startRec() below
              // would reset the array, losing it for good).
              const tail = wakeChunks.current;
              wakeChunks.current = [];
              const allChunks = tail.length > 0 ? [...capturedChunks, ...tail] : capturedChunks;
              // Build the blob from a completed recording — guaranteed valid WebM
              const blob = new Blob(allChunks, { type: capturedMime });
              console.log("[wake] blob", blob.size, "bytes,", allChunks.length, "chunks");

              // Start the next recorder immediately so we never miss audio
              startRec();

              const customPhrase = customWakePhraseRef.current.trim();
              // Whisper/Groq uses `prompt` as a vocabulary / style prior. Listing
              // the user's custom wake here caused false tokens (e.g. hearing
              // "doby" after "Hey Marven") when only the default wake was spoken.
              // Custom phrases are still detected via `matchesCustomWake` on the
              // unbiased transcript.
              const wakePrompt = "Hey Marven, Hey Marvin";
              transcribeBlob(blob, wakePrompt, sttProviderRef.current, localModelRef.current)
                .then(({ text, error }) => {
                  if (!wakeActiveRef.current) return;
                  wakeChecking.current = false;
                  if (error) {
                    console.error("[wake] transcribe error:", error);
                    setVoiceError(error);
                    return;
                  }
                  console.log("[wake] whisper →", JSON.stringify(text));

                  const isCustomWake = matchesCustomWake(text, customPhrase);
                  const isWake = hasWakeWord(text) || isCustomWake;
                  if (isWake) {
                    const rest = isCustomWake ? stripCustomWake(text, customPhrase) : stripWakeWord(text);
                    const wakeLabel = isCustomWake ? customPhrase : "Hey Marven";
                    setLastHeard(rest.length > 0 ? `${wakeLabel} · ${rest}` : wakeLabel);
                    stopWakeListener();
                    onWakeRef.current?.();
                    if (rest.length > 1) {
                      const now = Date.now();
                      if (now - lastCommandTimeRef.current >= 2500) {
                        lastCommandTimeRef.current = now;
                        onCommandRef.current(rest);
                      }
                      setTimeout(() => { if (wakeEnabledRef.current) startWakeListener(); }, 500);
                    } else {
                      startCommandCapture();
                    }
                  }
                })
                .catch(() => { if (wakeActiveRef.current) wakeChecking.current = false; });
            };

            try { mr.stop(); } catch { wakeChecking.current = false; startRec(); }
          }
        }

        wakeTickRef.current = scheduleTick(tick);
      };
      wakeTickRef.current = scheduleTick(tick);

    }).catch(err => {
      wakeActiveRef.current = false;
      setVoiceError(err?.message ?? "mic-denied");
      setVoiceState("idle");
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopWakeListener]);

  // ── Command capture ────────────────────────────────────────────────────────
  const startCommandCapture = useCallback(() => {
    if (cmdActiveRef.current) return;
    cmdActiveRef.current = true;
    cmdChunksRef.current = [];
    setVoiceState("command-listening");
    onInterimRef.current?.("Listening...");

    // Reuse the wake stream if available (avoids mic re-acquisition gap)
    const existingStream = wakeStreamRef.current;
    const streamPromise = existingStream
      ? Promise.resolve(existingStream)
      : navigator.mediaDevices.getUserMedia({ audio: true });

    streamPromise.then(stream => {
      if (!cmdActiveRef.current) {
        if (!existingStream) stream.getTracks().forEach(t => t.stop());
        return;
      }
      cmdStreamRef.current = stream;
      const mime = preferredMime();
      const mr   = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      cmdRecRef.current = mr;
      cmdSpeaking.current = false; cmdSilStart.current = 0;

      mr.ondataavailable = e => { if (e.data.size > 0) cmdChunksRef.current.push(e.data); };

      mr.onstop = async () => {
        cancelTick(cmdTickRef.current);
        if (cmdAudioRef.current) { try { cmdAudioRef.current.ctx.close(); } catch { /**/ } cmdAudioRef.current = null; }
        // Only stop the stream if we own it (not borrowed from wake listener)
        if (!existingStream) stream.getTracks().forEach(t => t.stop());
        cmdStreamRef.current = null; cmdActiveRef.current = false;

        const blob = new Blob(cmdChunksRef.current, { type: mr.mimeType || "audio/webm" });
        cmdChunksRef.current = [];
        onInterimRef.current?.("");

        setTranscribing(true);
        const result = await transcribeBlob(blob, undefined, sttProviderRef.current, localModelRef.current)
          .finally(() => setTranscribing(false));
        if (result.error) setVoiceError(result.error);
        const clean = (result.text ?? "").trim();
        const customPhraseCmd = customWakePhraseRef.current.trim();
        let cmd = matchesCustomWake(clean, customPhraseCmd)
          ? stripCustomWake(clean, customPhraseCmd)
          : hasWakeWord(clean) ? stripWakeWord(clean) : clean;
        if (cmd.length > 1) {
          setLastHeard(cmd);
          const now = Date.now();
          if (now - lastCommandTimeRef.current >= 2500) {
            lastCommandTimeRef.current = now;
            onCommandRef.current(cmd);
          }
        }

        if (wakeEnabledRef.current) { setVoiceState("wake-listening"); startWakeListener(); }
        else setVoiceState("idle");
      };

      mr.start(100);

      const ctx2      = new AudioContext();
      const src2      = ctx2.createMediaStreamSource(stream);
      const analyser2 = ctx2.createAnalyser();
      analyser2.fftSize = 256;
      src2.connect(analyser2);
      const buf2 = new Float32Array(analyser2.fftSize);
      cmdAudioRef.current = { ctx: ctx2, analyser: analyser2, buf: buf2 };
      const startedAt = Date.now();

      const cmdTick = () => {
        if (!cmdActiveRef.current) return;
        analyser2.getFloatTimeDomainData(buf2);
        const rms2 = Math.sqrt(buf2.reduce((s, v) => s + v * v, 0) / buf2.length);
        const now2 = Date.now();
        if (now2 - startedAt >= CMD_MAX_MS) {
          if (mr.state !== "inactive") try { mr.stop(); } catch { /**/ }
          return;
        }
        if (rms2 > SPEECH_THRESHOLD) { cmdSpeaking.current = true; cmdSilStart.current = 0; }
        else if (cmdSpeaking.current) {
          if (!cmdSilStart.current) cmdSilStart.current = now2;
          if (now2 - cmdSilStart.current >= CMD_SILENCE_MS) {
            cmdSpeaking.current = false;
            if (mr.state !== "inactive") try { mr.stop(); } catch { /**/ }
            return;
          }
        }
        cmdTickRef.current = scheduleTick(cmdTick);
      };
      cmdTickRef.current = scheduleTick(cmdTick);

    }).catch(err => {
      cmdActiveRef.current = false;
      setVoiceError(err?.message ?? "mic-denied");
      setVoiceState("idle");
      onInterimRef.current?.("");
    });
  }, [startWakeListener]);

  // ── Public controls ────────────────────────────────────────────────────────
  // Load the native model in the background so the first utterance isn't slow.
  function warmLocalModel() {
    const model = localModelRef.current;
    if (sttProviderRef.current !== "local" || !isNativeSttModel(model)) return;
    void nativeSttBridge()?.warm?.(model).catch(() => {});
  }

  function enableWakeWord() {
    warmLocalModel();
    wakeEnabledRef.current = true; setWakeEnabled(true); setVoiceError(null);
    setVoiceState("wake-listening"); startWakeListener();
  }
  function disableWakeWord() {
    wakeEnabledRef.current = false; setWakeEnabled(false);
    stopWakeListener(); stopCommandCapture(); onInterimRef.current?.(""); setVoiceState("idle");
  }
  function toggleWakeWord() { wakeEnabledRef.current ? disableWakeWord() : enableWakeWord(); }

  function startManualListen() {
    warmLocalModel();
    onWakeRef.current?.();
    if (cmdActiveRef.current) {
      stopCommandCapture(); onInterimRef.current?.("");
      setVoiceState(wakeEnabledRef.current ? "wake-listening" : "idle");
      if (wakeEnabledRef.current) startWakeListener();
    } else { stopWakeListener(); startCommandCapture(); }
  }
  function pauseVoiceCapture() {
    stopWakeListener(); stopCommandCapture(); onInterimRef.current?.(""); setVoiceState("idle");
  }
  function resumeWakeWord() {
    if (!wakeEnabledRef.current || wakeActiveRef.current) return;
    setVoiceState("wake-listening"); startWakeListener();
  }

  useEffect(() => () => {
    wakeEnabledRef.current = false; stopWakeListener(); stopCommandCapture();
  }, [stopWakeListener, stopCommandCapture]);

  return { voiceState, isSupported, wakeEnabled, voiceError, lastHeard, transcribing, sttProvider, toggleWakeWord, startManualListen, pauseVoiceCapture, resumeWakeWord };
}
