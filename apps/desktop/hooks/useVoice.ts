"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { findWake, withoutWake } from "@/lib/voice/wake";
import { storedWakeWords } from "@/lib/voice/wakeWords";
import {
  wakeSegmentAction, WAKE_OVERLAP_MS, followAction, joinTranscripts, nextNoiseFloor, speechThreshold, MIN_VOICED_MS,
  QUIET_PIECE_MS, QUIET_OVERLAP_MS, HEAR_AGAIN_LEADS_MS, withLead,
} from "@/lib/voice/segments";
import { setWakeWordOn } from "@/lib/voice/wakeSetting";
import { micProblem, microphoneToUse, onMicrophonesChanged, openMicrophone } from "@/lib/voice/microphone";
import type { MicTestEvent } from "@/lib/voice/micTest";
import { isLongForAnswer, type AskedAloud } from "@/lib/voice/misheard";
import { HOLD_MAX_MS, releaseKind } from "@/lib/voice/pushToTalk";
import { parseVoiceLanguage, type VoiceLanguage } from "@/lib/voice/language";
import { blobToFloat32Mono16k, transcribeLocal, parseLocalSttModel, isNativeSttModel, nativeSttBridge, DEFAULT_LOCAL_STT_MODEL, type LocalSttModel } from "@/lib/localStt";

export type VoiceState = "idle" | "wake-listening" | "command-listening";
export type SttProvider = "groq" | "local";

// Wake-phrase matching lives in lib/voice/wake.ts (findWake).

const CMD_SILENCE_MS   = 2000;  // ms of silence that ends command recording
const CMD_MAX_MS       = 12000; // hard stop if the mic opens and no clear end arrives
// The mic level is sampled on a timer, not requestAnimationFrame: rAF stops
// while the window is minimized or hidden, and Marven has to keep hearing
// "Hey Marven" then (main keeps this window's timers unthrottled while the
// wake word is on).
const VAD_TICK_MS      = 40;
// Speech-probability thresholds for the neural detector.
const VAD_START = 0.5;
const VAD_CONTINUE = 0.35;

interface SpeechDetector {
  warm(): Promise<boolean>;
  frame(samples: Float32Array): Promise<number>;
  reset(): void;
}
/** The main process's neural speech detector, when this window has it. */
function speechDetector(): SpeechDetector | null {
  if (typeof window === "undefined") return null;
  const vad = (window as unknown as { marvenElectron?: { vad?: SpeechDetector } }).marvenElectron?.vad;
  return vad && typeof vad.frame === "function" ? vad : null;
}
const scheduleTick = (fn: () => void) => window.setTimeout(fn, VAD_TICK_MS);
/** Plugging something in or out changes the list a few times, and ends the old microphone's track. */
const DEVICES_SETTLE_MS = 300;
/** Constant sound doesn't keep the listener on the old microphone longer than this. */
const MOVE_MAX_WAIT_MS = 5000;
/** Nor does a transcription that never comes back. */
const MOVE_TRANSCRIBE_MAX_MS = 60_000;
const cancelTick = (id: number) => window.clearTimeout(id);

function preferredMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", ""])
    if (!m || MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

async function transcribeBlob(
  blob: Blob,
  provider: SttProvider = "groq",
  localModel: LocalSttModel = DEFAULT_LOCAL_STT_MODEL,
  language: VoiceLanguage = "en",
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
      const { text, engine } = await transcribeLocal(audio, localModel, { language });
      console.log(`[stt] local (${engine}, ${localModel}, ${language})`);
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
  form.append("language", language);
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
  /** `saidAt`: when it began to be said. Turning it into text takes a while. */
  onCommand: (text: string, saidAt: number) => void,
  onWakeWordDetected?: () => void,
  onInterimTranscript?: (text: string) => void,
  /** What Marven waits on that words said at `saidAt` can answer, without the wake word. */
  asked?: (saidAt: number) => AskedAloud | null,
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
  const askedRef       = useRef(asked);               askedRef.current       = asked;
  // Words being heard are shown in the message box. It is only emptied of those:
  // voice stopping (also for Read aloud) must not take what the user typed.
  const interimShownRef = useRef(false);
  function showInterim(text: string) {
    if (!text && !interimShownRef.current) return;
    interimShownRef.current = !!text;
    onInterimRef.current?.(text);
  }
  const ownWakeWordsRef = useRef<string[]>([]);
  // Prevent double-firing: ignore commands sent within 2.5 s of the last one
  const lastCommandTimeRef = useRef<number>(0);

  // ── STT provider preference ───────────────────────────────────────────────
  // Default to "local" — wake-word transcription runs on the user's machine
  // unless they opt back into Groq Cloud. Loaded from Electron settings on
  // mount and refreshed when settings-changed events fire.
  const sttProviderRef = useRef<SttProvider>("local");
  const localModelRef  = useRef<LocalSttModel>(DEFAULT_LOCAL_STT_MODEL);
  const voiceLanguageRef = useRef<VoiceLanguage>("en");
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = typeof window !== "undefined" ? (window as any).marvenElectron : null;
    if (!electron?.getSettings) return;

    const load = () => {
      electron.getSettings().then((s: { voiceSttProvider?: string; voiceLocalModel?: string; customWakeWord?: string; customWakeWords?: string[]; voiceLanguage?: string }) => {
        voiceLanguageRef.current = parseVoiceLanguage(s?.voiceLanguage);
        const next: SttProvider = s?.voiceSttProvider === "groq" ? "groq" : "local";
        sttProviderRef.current = next;
        setSttProvider(next);
        localModelRef.current = parseLocalSttModel(s?.voiceLocalModel);
        ownWakeWordsRef.current = storedWakeWords(s);
      }).catch(() => { /* keep default */ });
    };
    load();

    // Listen for in-app settings changes so flipping the provider in Settings
    // takes effect without a reload.
    const handler = () => load();
    window.addEventListener("marven:settings-changed", handler);
    // Mini Me has a window of his own, which that event doesn't reach.
    const off = electron.companion?.onSettings?.(handler);
    return () => {
      window.removeEventListener("marven:settings-changed", handler);
      off?.();
    };
  }, []);

  // ── Wake state ────────────────────────────────────────────────────────────
  const wakeActiveRef  = useRef(false);
  const wakeStreamRef  = useRef<MediaStream | null>(null);
  const wakeRecRef     = useRef<MediaRecorder | null>(null);  // current utterance recorder
  const wakeTickRef     = useRef<number>(0);
  const wakeAudioRef   = useRef<{ ctx: AudioContext; analyser: AnalyserNode; buf: Float32Array } | null>(null);
  const wakeSilStart   = useRef<number>(0);
  const wakeSpeaking   = useRef(false);
  const wakeMime       = useRef<string>("");
  const wakeSoundStart = useRef<number>(0);
  const cmdSaidAt = useRef<number>(0);
  // Each start of the listener is a session; work queued by an older one is ignored.
  const wakeSessionRef = useRef(0);
  // Recorders kept running past a cut, and the timers that stop them.
  const wakeOldRecsRef = useRef<Set<MediaRecorder>>(new Set());
  const wakeRollTimersRef = useRef<Set<number>>(new Set());

  // True between pauseVoiceCapture (Marven speaking) and resumeWakeWord: a
  // reconnected mic must not restart listening while Marven is talking.
  const pausedRef = useRef(false);
  // Set while Settings tests the microphone: the listener runs as always, but
  // tells this what it hears instead of acting on it.
  const testRef = useRef<((event: MicTestEvent) => void) | null>(null);
  function endTest() {
    const test = testRef.current;
    testRef.current = null;
    test?.({ type: "stopped" });
  }
  // The microphone the wake listener has open (its key, see microphoneToUse), and
  // whether it should move to another one as soon as nothing is being said.
  const wakeMicRef = useRef("");
  /** Since when; 0: it has the right one. */
  const wakeMicStaleRef = useRef(0);
  // Marven's other window needs the microphone for itself: don't listen for the wake word.
  const heldRef = useRef(false);
  const checkMicrophoneRef = useRef(async () => {});
  const startWakeListenerRef = useRef(() => {});

  // True once the microphone was refused: until the user turns the wake word
  // on again, nothing (a settings sync, a relaunch) keeps asking for it.
  const [micDenied, setMicDenied] = useState(false);

  // ── Command state ─────────────────────────────────────────────────────────
  const cmdActiveRef   = useRef(false);
  const cmdStreamRef   = useRef<MediaStream | null>(null);
  const cmdRecRef      = useRef<MediaRecorder | null>(null);
  const cmdChunksRef   = useRef<Blob[]>([]);
  const cmdTickRef      = useRef<number>(0);
  const cmdAudioRef    = useRef<{ ctx: AudioContext; analyser: AnalyserNode; buf: Float32Array } | null>(null);
  const cmdSilStart    = useRef<number>(0);
  const cmdSpeaking    = useRef(false);
  const cmdSessionRef  = useRef(0);
  // Push-to-talk: while held, silence doesn't end the recording; letting go does.
  const holdRef        = useRef(false);
  const pressAtRef     = useRef(0);
  const pressStoppedRef = useRef(false);

  useEffect(() => { setIsSupported(!!navigator.mediaDevices?.getUserMedia); }, []);

  // ── Stop wake ──────────────────────────────────────────────────────────────
  const stopWakeListener = useCallback(() => {
    wakeActiveRef.current = false;
    wakeSessionRef.current++; // a mic still opening is closed when it arrives
    cancelTick(wakeTickRef.current);
    if (wakeAudioRef.current) {
      try { wakeAudioRef.current.ctx.close(); } catch { /**/ }
      wakeAudioRef.current = null;
    }
    if (wakeRecRef.current?.state !== "inactive") try { wakeRecRef.current?.stop(); } catch { /**/ }
    wakeRecRef.current = null;
    wakeRollTimersRef.current.forEach(t => window.clearTimeout(t));
    wakeRollTimersRef.current.clear();
    wakeOldRecsRef.current.forEach(mr => { if (mr.state !== "inactive") try { mr.stop(); } catch { /**/ } });
    wakeOldRecsRef.current.clear();
    wakeStreamRef.current?.getTracks().forEach(t => t.stop());
    wakeStreamRef.current = null;
    wakeSpeaking.current = false;
    wakeSilStart.current = 0;
  }, []);

  // ── Stop command ───────────────────────────────────────────────────────────
  const stopCommandCapture = useCallback(() => {
    cmdActiveRef.current = false;
    holdRef.current = false;
    cmdSessionRef.current++; // a mic still opening is closed when it arrives
    cancelTick(cmdTickRef.current);
    if (cmdAudioRef.current) {
      try { cmdAudioRef.current.ctx.close(); } catch { /**/ }
      cmdAudioRef.current = null;
    }
    if (cmdRecRef.current?.state !== "inactive") try { cmdRecRef.current?.stop(); } catch { /**/ }
    cmdStreamRef.current?.getTracks().forEach(t => t.stop());
    cmdStreamRef.current = null; cmdRecRef.current = null; cmdChunksRef.current = [];
  }, []);

  // A refused or missing microphone: say so plainly. Refused, the wake word is
  // turned off, rather than asking again and again; missing, it stays on and
  // starts when a microphone is connected (checkMicrophone).
  function handleMicError(err: unknown) {
    const problem = micProblem(err);
    const message = (err as { message?: string })?.message ?? "Could not open the microphone";
    const test = testRef.current;
    testRef.current = null;
    test?.({ type: "problem", problem, message });
    // A test with the wake word off: the test says it, nothing else changes.
    if (test && !wakeEnabledRef.current) return;
    setVoiceError(
      problem === "denied"
        ? "Microphone access is off for Marven. Allow it in your system's privacy settings, then turn the wake word on again."
        : problem === "missing"
          ? wakeEnabledRef.current
            ? "No microphone found. Marven will listen when one is connected."
            : "No microphone found. Connect one and try again."
          : problem === "busy"
            ? "The microphone can't be used right now. Another app may be using it."
            : message,
    );
    if (problem === "denied") {
      setMicDenied(true);
      wakeEnabledRef.current = false;
      setWakeEnabled(false);
      setWakeWordOn(false);
    }
    setVoiceState("idle");
    showInterim("");
  }

  // The mic going away (unplugged, another app took it) ends its track. Stop
  // cleanly and say so; the devicechange listener below starts again when a
  // microphone comes back.
  function watchMicTrack(stream: MediaStream, session: number) {
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", () => {
        if (wakeSessionRef.current !== session) return;
        console.warn("[wake] microphone track ended");
        stopWakeListener();
        if (testRef.current) {
          const test = testRef.current;
          testRef.current = null;
          test({ type: "problem", problem: "missing", message: "" });
          if (!wakeEnabledRef.current) return;
        }
        setVoiceError("The microphone was disconnected. Marven will listen again when one is connected.");
        setVoiceState("idle");
      }, { once: true });
    }
  }

  // ── Wake listener ──────────────────────────────────────────────────────────
  // One stream, one AudioContext (VAD), a new MediaRecorder per piece of audio.
  // Stopping a recorder flushes a complete, valid WebM blob. After the wake
  // phrase the same stream keeps going and the following pieces become the
  // command (lib/voice/segments.ts, followAction), so nothing is lost to a
  // closed-and-reopened mic or a piece boundary.
  const startWakeListener = useCallback(() => {
    if (wakeActiveRef.current) return;
    pausedRef.current = false;
    if (heldRef.current) return; // starts when the other window is done
    wakeActiveRef.current = true;
    wakeSpeaking.current  = false;
    wakeSilStart.current  = 0;
    // Taken before the mic opens: a stop (or a stop and a new start) while
    // getUserMedia is pending makes this attempt stale, and its stream is
    // closed instead of becoming a second listener nobody can stop.
    const session = ++wakeSessionRef.current;

    wakeMicStaleRef.current = 0;
    openMicrophone().then(({ stream, key }) => {
      if (!wakeActiveRef.current || wakeSessionRef.current !== session) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      wakeStreamRef.current = stream;
      wakeMicRef.current = key;
      void checkMicrophoneRef.current(); // another one may have been chosen while it opened
      wakeMime.current = preferredMime();
      watchMicTrack(stream, session);

      // ── Speech detection ───────────────────────────────────────────────────
      // A 16 kHz context so 512-sample frames can go straight to the neural
      // speech detector (Silero VAD, in the main process). It tells speech
      // from other sound, so a TV or music no longer counts as someone
      // talking. Loudness (with a noise floor) is the fallback when the
      // detector isn't available.
      const ctx      = new AudioContext({ sampleRate: 16000 });
      const src      = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      wakeAudioRef.current = { ctx, analyser, buf };
      let noiseFloor = 0;

      const vadBridge = speechDetector();
      let vadOk = !!vadBridge && ctx.sampleRate === 16000;
      let speechProb = 0;
      if (vadBridge && vadOk) {
        vadBridge.reset();
        let inFlight = 0;
        const proc = ctx.createScriptProcessor(512, 1, 1);
        src.connect(proc);
        proc.connect(ctx.destination); // outputs silence; needed for it to run
        proc.onaudioprocess = (e) => {
          if (!vadOk || wakeSessionRef.current !== session || inFlight > 2) return;
          const frame = new Float32Array(e.inputBuffer.getChannelData(0));
          inFlight++;
          vadBridge.frame(frame)
            .then((p) => { speechProb = p; })
            .catch((err) => {
              vadOk = false;
              console.warn("[wake] speech detector unavailable, using loudness:", err);
            })
            .finally(() => { inFlight--; });
        };
      }

      // ── Pieces of audio to transcribe ──────────────────────────────────────
      // A piece ends at a pause, or is cut after WAKE_SEGMENT_MS of constant
      // sound with the old recorder running WAKE_OVERLAP_MS past the cut.
      // `overlapped` marks a piece whose start overlaps the previous piece's tail.
      type Piece = { mr: MediaRecorder; chunks: Blob[]; overlapped: boolean; voicedMs: number; saidAt: number; startedAt: number };
      function startPiece(overlapped: boolean): Piece {
        const mime = wakeMime.current;
        const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        const piece: Piece = { mr, chunks: [], overlapped, voicedMs: 0, saidAt: 0, startedAt: Date.now() };
        mr.ondataavailable = e => { if (e.data.size > 0) piece.chunks.push(e.data); };
        mr.start(100);
        wakeRecRef.current = mr;
        return piece;
      }
      // Resolves with the piece's whole recording once its recorder stops.
      function stopPiece(piece: Piece): Promise<Blob> {
        return new Promise(resolve => {
          piece.mr.onstop = () => {
            wakeOldRecsRef.current.delete(piece.mr);
            resolve(new Blob(piece.chunks, { type: wakeMime.current || "audio/webm" }));
          };
          if (piece.mr.state === "inactive") resolve(new Blob(piece.chunks, { type: wakeMime.current || "audio/webm" }));
          else try { piece.mr.stop(); } catch { resolve(new Blob(piece.chunks)); }
        });
      }
      // Pieces cut mid-sound keep recording for the overlap; this stops them
      // early (when a command ends) without changing their place in the queue.
      const lingering = new Set<() => void>();

      // Pieces are transcribed one at a time, in the order they were cut (not
      // the order their recorders happen to stop). While listening for the
      // wake phrase, extra pieces are dropped if transcription falls behind;
      // a command in progress keeps all of its pieces.
      let queue: Promise<void> = Promise.resolve();
      let pending = 0;
      const MAX_PENDING_WAKE = 2;
      const MAX_PENDING_COMMAND = 8;
      function enqueue(blob: Promise<Blob>, piece: Piece) {
        if (wakeSessionRef.current !== session) return;
        const limit = follow ? MAX_PENDING_COMMAND : MAX_PENDING_WAKE;
        if (pending >= limit) { console.warn("[wake] transcription is behind; skipping a piece"); return; }
        pending++;
        queue = queue
          .then(async () => handlePiece(await blob, piece))
          .catch(() => {})
          .finally(() => { pending--; });
      }

      // ── The command after the wake phrase ──────────────────────────────────
      let follow: null | {
        text: string;
        saidAt: number;
        overlappedNext: boolean;
        since: number;
        heardSpeech: boolean;
        silenceStart: number;
        finishing: boolean;
      } = null;

      async function handlePiece(blob: Blob, piece: Piece) {
        if (wakeSessionRef.current !== session || !wakeActiveRef.current) return;
        // Whisper makes up words ("Hey Marven", "Thank you") from near-silence.
        if (piece.voicedMs < MIN_VOICED_MS) {
          testRef.current?.({ type: "short" });
          return;
        }
        if (follow) {
          const { text, error } = await transcribeBlob(blob, sttProviderRef.current, localModelRef.current, voiceLanguageRef.current);
          if (wakeSessionRef.current !== session || !follow) return;
          if (error) { setVoiceError(error); return; }
          follow.text = joinTranscripts(follow.text, text, piece.overlapped);
          showInterim(follow.text || "Listening...");
          return;
        }
        // No hint about the wake word goes along: given "Hey Marven" as one,
        // Whisper heard it in a cough or a quiet room, and Marven answered to
        // whatever was said next.
        testRef.current?.({ type: "working" });
        const { text, error } = await transcribeBlob(blob, sttProviderRef.current, localModelRef.current, voiceLanguageRef.current);
        if (wakeSessionRef.current !== session || !wakeActiveRef.current) return;
        if (testRef.current) {
          testRef.current(error ? { type: "failed", message: error } : { type: "heard", text, wake: !!findWake(text, ownWakeWordsRef.current) });
          return;
        }
        if (error) {
          console.error("[wake] transcribe error:", error);
          setVoiceError(error);
          return;
        }
        console.log("[wake] whisper →", JSON.stringify(text));
        const wake = findWake(text, ownWakeWordsRef.current);
        const asked = wake ? null : askedRef.current?.(piece.saidAt);
        if (asked) {
          const answer = asked.answer(text) ? text : await hearAgain(blob, piece, text, asked);
          if (wakeSessionRef.current !== session || !wakeActiveRef.current) return;
          // Answered some other way meanwhile: these words weren't for what he asks now.
          if (askedRef.current?.(piece.saidAt)?.id !== asked.id) return;
          if (answer) {
            setLastHeard(answer);
            onCommandRef.current(answer, piece.saidAt);
          } else asked.missed(text);
          return;
        }
        if (!wake || follow) return;
        setLastHeard(wake.custom || "Hey Marven");
        onWakeRef.current?.();
        setVoiceState("command-listening");
        showInterim(wake.command || "Listening...");
        follow = {
          text: wake.command,
          saidAt: piece.saidAt,
          overlappedNext: false,
          since: Date.now(),
          heardSpeech: false,
          silenceStart: 0,
          finishing: false,
        };
      }

      // The small models are easily thrown: the same "approve" a hundredth of a
      // second later is "agreem". Heard twice more, from other points in the
      // quiet before it, it only counts when both are the same answer.
      async function hearAgain(blob: Blob, piece: Piece, first: string, asked: AskedAloud): Promise<string | null> {
        if (sttProviderRef.current !== "local" || isLongForAnswer(first)) return null;
        try {
          const audio = await blobToFloat32Mono16k(blob);
          let heard: { text: string; answer: string } | null = null;
          for (const lead of HEAR_AGAIN_LEADS_MS) {
            // What was said since matters more; a slow engine would skip it.
            if (pending > 1) return null;
            const sound = withLead(audio, piece.saidAt - piece.startedAt, lead);
            const { text } = await transcribeLocal(sound, localModelRef.current, { language: voiceLanguageRef.current });
            const answer = asked.answer(text, first);
            if (!answer || (heard && heard.answer !== answer)) return null;
            heard ??= { text, answer };
          }
          return heard?.text ?? null;
        } catch (err) {
          console.error("[wake] listening again failed:", err);
          return null;
        }
      }

      function deliverCommand() {
        if (wakeSessionRef.current !== session || !follow) return;
        const heard = follow.text.trim();
        const { saidAt } = follow;
        follow = null;
        // The wake phrase may be repeated inside the command ("hey marven, hey marven open…").
        const cmd = withoutWake(heard, ownWakeWordsRef.current);
        showInterim("");
        setVoiceState(wakeActiveRef.current ? "wake-listening" : "idle");
        if (cmd.length > 1 || /\d/.test(cmd)) {
          setLastHeard(cmd);
          const now = Date.now();
          if (now - lastCommandTimeRef.current >= 2500) {
            lastCommandTimeRef.current = now;
            onCommandRef.current(cmd, saidAt);
          }
        }
      }

      let current = startPiece(false);
      // While it is quiet: the piece that takes over from `current`, which is then thrown away.
      let fresh: Piece | null = null;
      function renewQuietPiece(now: number) {
        if (!fresh) {
          if (now - current.startedAt < QUIET_PIECE_MS) return;
          fresh = startPiece(false);
          wakeOldRecsRef.current.add(fresh.mr);
          wakeRecRef.current = current.mr;
        } else if (now - fresh.startedAt >= QUIET_OVERLAP_MS) {
          const old = current;
          current = fresh;
          fresh = null;
          wakeOldRecsRef.current.delete(current.mr);
          wakeRecRef.current = current.mr;
          dropPiece(old);
        }
      }
      function dropPiece(piece: Piece) {
        wakeOldRecsRef.current.delete(piece.mr);
        piece.mr.ondataavailable = null;
        if (piece.mr.state !== "inactive") try { piece.mr.stop(); } catch { /**/ }
      }

      // ── VAD loop ──────────────────────────────────────────────────────────
      const tick = () => {
        if (!wakeActiveRef.current || wakeSessionRef.current !== session) return;
        const stale = wakeMicStaleRef.current;
        const waited = stale ? Date.now() - stale : 0;
        // What was said may still be worked out: moving would lose it.
        const idle = pending ? waited > MOVE_TRANSCRIBE_MAX_MS : !wakeSpeaking.current || waited > MOVE_MAX_WAIT_MS;
        if (stale && !follow && (testRef.current || idle)) {
          testRef.current?.({ type: "moved" });
          stopWakeListener();
          startWakeListenerRef.current();
          return;
        }

        analyser.getFloatTimeDomainData(buf);
        const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
        const now = Date.now();
        noiseFloor = nextNoiseFloor(noiseFloor, rms);
        // Speech starts above 0.5 and continues while above 0.35, so brief
        // dips mid-word don't end it.
        const voiced = vadOk
          ? speechProb > (wakeSpeaking.current ? VAD_CONTINUE : VAD_START)
          : rms > speechThreshold(noiseFloor);
        if (voiced) {
          current.voicedMs += VAD_TICK_MS;
          current.saidAt ||= now;
        }
        testRef.current?.({ type: "level", level: rms, voiced });

        if (voiced) {
          if (!wakeSpeaking.current) wakeSoundStart.current = now;
          wakeSpeaking.current = true;
          wakeSilStart.current = 0;
        } else if (wakeSpeaking.current && !wakeSilStart.current) {
          wakeSilStart.current = now;
        }

        if (!follow && !wakeSpeaking.current) renewQuietPiece(now);
        else if (fresh) {
          dropPiece(fresh);
          fresh = null;
        }

        if (follow && !follow.finishing) {
          if (voiced) { follow.heardSpeech = true; follow.silenceStart = 0; }
          else if (follow.heardSpeech && !follow.silenceStart) follow.silenceStart = now;
          const action = followAction({
            heardSpeech: follow.heardSpeech,
            silenceMs: follow.silenceStart ? now - follow.silenceStart : 0,
            elapsedMs: now - follow.since,
            hasCommand: follow.text.trim().length > 0,
          });
          if (action === "finish") {
            // Send what's still recording, in order, then the command.
            follow.finishing = true;
            for (const stopNow of [...lingering]) stopNow();
            const last = current;
            current = startPiece(false);
            wakeSpeaking.current = false;
            wakeSilStart.current = 0;
            enqueue(stopPiece(last), last);
            queue = queue.then(deliverCommand);
          }
          wakeTickRef.current = scheduleTick(tick);
          return;
        }

        const action = wakeSegmentAction({
          speaking: wakeSpeaking.current,
          silenceMs: wakeSilStart.current ? now - wakeSilStart.current : 0,
          soundMs: wakeSpeaking.current ? now - wakeSoundStart.current : 0,
        });
        if (action === "end") {
          // Start the next piece first so no audio is missed.
          const done = current;
          wakeSpeaking.current = false;
          wakeSilStart.current = 0;
          current = startPiece(false);
          enqueue(stopPiece(done), done);
        } else if (action === "roll") {
          const old = current;
          current = startPiece(true);
          wakeSoundStart.current = now;
          wakeOldRecsRef.current.add(old.mr);
          let resolveStop: (b: Blob) => void = () => {};
          const stopped = new Promise<Blob>(r => { resolveStop = r; });
          const stopNow = () => {
            if (!lingering.delete(stopNow)) return;
            window.clearTimeout(timer);
            wakeRollTimersRef.current.delete(timer);
            void stopPiece(old).then(resolveStop);
          };
          const timer = window.setTimeout(stopNow, WAKE_OVERLAP_MS);
          lingering.add(stopNow);
          wakeRollTimersRef.current.add(timer);
          enqueue(stopped, old);
        }

        wakeTickRef.current = scheduleTick(tick);
      };
      wakeTickRef.current = scheduleTick(tick);

    }).catch(err => {
      if (wakeSessionRef.current !== session) return;
      wakeActiveRef.current = false;
      handleMicError(err);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopWakeListener]);

  startWakeListenerRef.current = startWakeListener;

  // ── Command capture ────────────────────────────────────────────────────────
  const startCommandCapture = useCallback(() => {
    if (cmdActiveRef.current) return;
    cmdActiveRef.current = true;
    cmdChunksRef.current = [];
    setVoiceState("command-listening");
    showInterim("Listening...");

    // Manual listening (the mic button). After "Hey Marven" the wake listener
    // records the command itself on its open stream.
    const existingStream = wakeStreamRef.current;
    const streamPromise = existingStream
      ? Promise.resolve(existingStream)
      : openMicrophone().then(({ stream }) => stream);
    const session = ++cmdSessionRef.current;

    streamPromise.then(stream => {
      if (!cmdActiveRef.current || cmdSessionRef.current !== session) {
        if (!existingStream) stream.getTracks().forEach(t => t.stop());
        return;
      }
      cmdStreamRef.current = stream;
      const mime = preferredMime();
      const mr   = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      cmdRecRef.current = mr;
      cmdSpeaking.current = false; cmdSilStart.current = 0; cmdSaidAt.current = Date.now();

      mr.ondataavailable = e => { if (e.data.size > 0) cmdChunksRef.current.push(e.data); };

      mr.onstop = async () => {
        cancelTick(cmdTickRef.current);
        if (cmdAudioRef.current) { try { cmdAudioRef.current.ctx.close(); } catch { /**/ } cmdAudioRef.current = null; }
        // Only stop the stream if we own it (not borrowed from wake listener)
        if (!existingStream) stream.getTracks().forEach(t => t.stop());
        cmdStreamRef.current = null; cmdActiveRef.current = false;

        const blob = new Blob(cmdChunksRef.current, { type: mr.mimeType || "audio/webm" });
        cmdChunksRef.current = [];
        // The microphone can be opened again while this is worked out.
        const saidAt = cmdSaidAt.current;
        showInterim("");

        setTranscribing(true);
        const result = await transcribeBlob(blob, sttProviderRef.current, localModelRef.current, voiceLanguageRef.current)
          .finally(() => setTranscribing(false));
        if (result.error) setVoiceError(result.error);
        const clean = (result.text ?? "").trim();
        const cmd = withoutWake(clean, ownWakeWordsRef.current);
        if (cmd.length > 1 || /\d/.test(cmd)) {
          setLastHeard(cmd);
          const now = Date.now();
          if (now - lastCommandTimeRef.current >= 2500) {
            lastCommandTimeRef.current = now;
            onCommandRef.current(cmd, saidAt);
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
      let floor2 = 0;
      let spoke = false;

      const cmdTick = () => {
        if (!cmdActiveRef.current || cmdSessionRef.current !== session) return;
        analyser2.getFloatTimeDomainData(buf2);
        const rms2 = Math.sqrt(buf2.reduce((s, v) => s + v * v, 0) / buf2.length);
        const now2 = Date.now();
        floor2 = nextNoiseFloor(floor2, rms2);
        if (now2 - startedAt >= (holdRef.current ? HOLD_MAX_MS : CMD_MAX_MS)) {
          if (mr.state !== "inactive") try { mr.stop(); } catch { /**/ }
          return;
        }
        if (rms2 > speechThreshold(floor2)) { if (!cmdSpeaking.current && !spoke) { spoke = true; cmdSaidAt.current = now2; } cmdSpeaking.current = true; cmdSilStart.current = 0; }
        else if (holdRef.current) { cmdSilStart.current = 0; }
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
      if (cmdSessionRef.current !== session) return;
      cmdActiveRef.current = false;
      handleMicError(err);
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
    void speechDetector()?.warm().catch(() => false);
    setMicDenied(false);
    wakeEnabledRef.current = true; setWakeEnabled(true); setVoiceError(null);
    setVoiceState("wake-listening"); startWakeListener();
  }
  function disableWakeWord() {
    wakeEnabledRef.current = false; setWakeEnabled(false);
    // A test goes on: it uses the listener, not the wake word.
    if (testRef.current) { setVoiceState("idle"); return; }
    stopWakeListener(); stopCommandCapture(); showInterim(""); setVoiceState("idle");
  }
  function toggleWakeWord() { wakeEnabledRef.current ? disableWakeWord() : enableWakeWord(); }

  function startManualListen() {
    endTest();
    warmLocalModel();
    onWakeRef.current?.();
    // That ended any speech the wake word was waiting for; nothing else will say so.
    pausedRef.current = false;
    if (cmdActiveRef.current) {
      stopCommandCapture(); showInterim("");
      setVoiceState(wakeEnabledRef.current ? "wake-listening" : "idle");
      if (wakeEnabledRef.current) startWakeListener();
    } else { stopWakeListener(); startCommandCapture(); }
  }
  // Mic button or push-to-talk key pressed. Pressing while listening stops,
  // as a click always has.
  function pressVoice() {
    pressStoppedRef.current = false;
    if (cmdActiveRef.current) { pressStoppedRef.current = true; startManualListen(); return; }
    pressAtRef.current = Date.now();
    holdRef.current = true;
    startManualListen();
  }
  // Let go: after a hold, send what was said; after a tap, keep listening
  // until the speaker stops, like a click.
  function releaseVoice() {
    if (pressStoppedRef.current) { pressStoppedRef.current = false; return; }
    if (!holdRef.current) return;
    holdRef.current = false;
    if (releaseKind(pressAtRef.current, Date.now()) === "tap") return;
    const mr = cmdRecRef.current;
    if (mr && mr.state !== "inactive") { try { mr.stop(); } catch { /**/ } return; }
    // The mic never opened: nothing to send.
    if (cmdActiveRef.current) startManualListen();
  }
  function pauseVoiceCapture() {
    endTest();
    pausedRef.current = true;
    holdRef.current = false;
    stopWakeListener(); stopCommandCapture(); showInterim(""); setVoiceState("idle");
  }
  function resumeWakeWord() {
    pausedRef.current = false;
    // While the user is speaking a command, it starts again when that ends.
    if (!wakeEnabledRef.current || wakeActiveRef.current || cmdActiveRef.current) return;
    setVoiceState("wake-listening"); startWakeListener();
  }

  /** Marven's other window needs the microphone (true), or is done with it. A command being spoken may end. */
  function holdWakeWord(on: boolean) {
    heldRef.current = on;
    if (on) {
      if (!wakeActiveRef.current) return;
      stopWakeListener(); showInterim(""); setVoiceState("idle");
    } else if (!pausedRef.current) resumeWakeWord();
  }

  // Settings' microphone test. It starts the listener afresh, also when it was
  // already running, and leaves it as it was.
  function startMicTest(onEvent: (event: MicTestEvent) => void) {
    endTest();
    stopWakeListener(); stopCommandCapture(); showInterim("");
    warmLocalModel();
    void speechDetector()?.warm().catch(() => false);
    setVoiceError(null);
    setVoiceState(wakeEnabledRef.current ? "wake-listening" : "idle");
    testRef.current = onEvent;
    startWakeListener();
  }
  function stopMicTest() {
    if (!testRef.current) return;
    testRef.current = null;
    stopWakeListener();
    if (wakeEnabledRef.current) startWakeListener();
  }

  // Another microphone chosen, plugged in or unplugged. The open listener moves
  // to the one to use now; one that stopped (its microphone was unplugged)
  // starts again.
  checkMicrophoneRef.current = async () => {
    const use = await microphoneToUse();
    if (wakeActiveRef.current) {
      if (!wakeStreamRef.current) return;
      if (use.key === wakeMicRef.current || !use.connected) wakeMicStaleRef.current = 0;
      else if (!wakeMicStaleRef.current) wakeMicStaleRef.current = Date.now();
      return;
    }
    if (!use.connected) return; // the next one that is plugged in
    if (!wakeEnabledRef.current || cmdActiveRef.current || pausedRef.current) return;
    setVoiceError(null);
    setVoiceState("wake-listening");
    startWakeListenerRef.current();
  };
  useEffect(() => {
    let timer = 0;
    const off = onMicrophonesChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void checkMicrophoneRef.current(), DEVICES_SETTLE_MS);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, []);

  useEffect(() => () => {
    wakeEnabledRef.current = false; testRef.current = null; stopWakeListener(); stopCommandCapture();
  }, [stopWakeListener, stopCommandCapture]);

  return { voiceState, isSupported, wakeEnabled, voiceError, lastHeard, transcribing, sttProvider, micDenied, toggleWakeWord, startManualListen, pressVoice, releaseVoice, pauseVoiceCapture, resumeWakeWord, holdWakeWord, startMicTest, stopMicTest };
}
