"use client";

// ─── Text cleanup ─────────────────────────────────────────────────────────────
function cleanForSpeech(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")          // bold
    .replace(/\*(.*?)\*/g, "$1")               // italic
    .replace(/`{1,3}[^`]*`{1,3}/g, "")        // code
    .replace(/#{1,6}\s/g, "")                  // headings
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")   // links → label
    .replace(/^[-*]\s/gm, "")                  // list markers
    .replace(/\n{2,}/g, ". ")                  // paragraph breaks → pause
    .replace(/\n/g, " ")
    .trim();
}

// ─── State ────────────────────────────────────────────────────────────────────
let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
// Fallback: Web Speech API utterance
let currentUtterance: SpeechSynthesisUtterance | null = null;
// Monotonic token — every call to speak() or stopSpeaking() bumps it. Speech
// that was still being prepared then is dropped, so two replies can't overlap
// and nothing starts talking after Stop.
let speakToken = 0;
let pendingRequest: AbortController | null = null;

function cleanupAudio() {
  if (currentAudio) {
    // Detach first: clearing `src` fires the element's `error` event, which
    // would otherwise run the fallback and read the reply out a second time.
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
}

function cleanupSpeechSynthesis() {
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
  currentUtterance = null;
}

// ─── Fallback: Web Speech API ─────────────────────────────────────────────────
const PREFERRED_VOICES = [
  "Daniel",
  "Karen",
  "Moira",
  "Samantha",
  "Alex",
  "Google UK English Male",
  "Google UK English Female",
  "Google US English",
];

export function isArabic(text: string): boolean {
  const arabic = text.match(/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g);
  if (!arabic || arabic.length === 0) return false;
  const letters = text.match(/\p{L}/gu);
  if (!letters || letters.length === 0) return true;
  return arabic.length / letters.length > 0.25;
}

function pickVoice(text: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  if (isArabic(text)) {
    return (
      voices.find((v) => v.lang.startsWith("ar")) ??
      voices.find((v) => /arab|maged|tarik|majed/i.test(v.name)) ??
      null
    );
  }
  for (const name of PREFERRED_VOICES) {
    const match = voices.find((v) => v.name.includes(name));
    if (match) return match;
  }
  return (
    voices.find((v) => v.lang === "en-GB") ??
    voices.find((v) => v.lang.startsWith("en")) ??
    null
  );
}

/** How long to wait for the system's voices to load before giving up. */
const VOICES_WAIT_MS = 1500;

function speakFallback(text: string, onEnd?: () => void): void {
  // onEnd must run exactly once whatever happens: the wake word is paused
  // while Marven speaks and only resumes from it. Linux often has no system
  // voices at all, and then nothing here would ever finish.
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    currentUtterance = null;
    onEnd?.();
  };
  if (typeof window === "undefined" || !window.speechSynthesis) {
    finish();
    return;
  }

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.92;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;
  utterance.onend = finish;
  // A newer speak() or Stop cancels this utterance: that caller takes over,
  // so don't report this one as finished (same as before onerror was handled).
  utterance.onerror = (e) => {
    if (e.error === "interrupted" || e.error === "canceled") return;
    finish();
  };

  // The voices can take a while to load; a Stop in between cancels this too.
  const token = speakToken;
  let started = false;
  const go = () => {
    if (started || finished || token !== speakToken) return;
    started = true;
    const voice = pickVoice(text);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else if (isArabic(text)) {
      utterance.lang = "ar";
    }
    currentUtterance = utterance;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  };

  if (window.speechSynthesis.getVoices().length > 0) {
    go();
  } else {
    window.speechSynthesis.addEventListener("voiceschanged", go, { once: true });
    // No voices ever arrive on some systems: don't leave the caller waiting.
    window.setTimeout(() => {
      if (!started && token === speakToken) finish();
    }, VOICES_WAIT_MS);
  }
}

// ─── Primary: macOS say → MP3 via /api/tts ───────────────────────────────────
export async function speak(text: string, onEnd?: () => void, opts?: { forceLang?: "ar" | "en" }): Promise<void> {
  if (typeof window === "undefined") return;

  stopSpeaking();
  const myToken = speakToken;

  const clean = cleanForSpeech(text);
  if (!clean) {
    onEnd?.();
    return;
  }
  let fellBack = false;
  const request = new AbortController();
  pendingRequest = request;

  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean, forceLang: opts?.forceLang }),
      signal: request.signal,
    });

    if (!res.ok) throw new Error(`TTS API ${res.status}`);

    const blob = await res.blob();
    // Stopped, or replaced by a newer reply, while this was loading.
    if (myToken !== speakToken) return;

    const url = URL.createObjectURL(blob);
    currentObjectUrl = url;

    const audio = new Audio(url);
    currentAudio = audio;

    audio.onended = () => {
      if (myToken !== speakToken) return;
      cleanupAudio();
      onEnd?.();
    };

    audio.onerror = () => {
      if (myToken !== speakToken || fellBack) return;
      fellBack = true;
      cleanupAudio();
      speakFallback(clean, onEnd);
    };

    await audio.play();
  } catch {
    // API unavailable (e.g. server not running, or no `say` on this system)
    // — fall back gracefully, once (a failed play() also fires onerror).
    if (myToken !== speakToken || fellBack) return;
    fellBack = true;
    speakFallback(clean, onEnd);
  }
}

// ─── Controls ─────────────────────────────────────────────────────────────────
/** Ends speech, including speech that is still loading. The stopped speak()'s onEnd isn't called. */
export function stopSpeaking(): void {
  speakToken++;
  pendingRequest?.abort();
  pendingRequest = null;
  cleanupAudio();
  cleanupSpeechSynthesis();
}

export function isSpeaking(): boolean {
  if (currentAudio && !currentAudio.paused) return true;
  if (typeof window !== "undefined" && window.speechSynthesis?.speaking) return true;
  return false;
}
