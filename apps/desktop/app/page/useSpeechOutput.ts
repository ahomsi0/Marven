import { useEffect, useRef, useState } from "react";
import { speak, stopSpeaking } from "@/lib/speak";
import { getSystemPrompt } from "@/lib/systemPrompt";

/**
 * Speech: whether replies are read aloud by themselves, whether something is
 * being read now (and which message, when the user asked for one), and which
 * voice engine Settings picked.
 */
export function useSpeechOutput() {
  // ─── Speech ─────────────────────────────────────────────────────────────────
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [isSpeakingNow, setIsSpeakingNow] = useState(false);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [ttsProvider, setTtsProvider] = useState<"system" | "elevenlabs">("system");
  const speechEnabledRef = useRef(false);
  // Each start and stop counts up, so that a speech that was replaced can't report its end.
  const speechRunRef = useRef(0);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = typeof window !== "undefined" ? (window as any).marvenElectron : null;
    if (!electron?.getSettings) return;
    const refresh = () => {
      electron.getSettings()
        .then((s: { voiceTtsProvider?: string }) => {
          setTtsProvider(s.voiceTtsProvider === "elevenlabs" ? "elevenlabs" : "system");
        })
        .catch(() => setTtsProvider("system"));
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);

  function stopSpeech() {
    speechRunRef.current += 1;
    stopSpeaking();
    setIsSpeakingNow(false);
    setReadingId(null);
  }

  /** Replaces whatever is being read. `onEnd` runs when this one ends or fails, not when it is stopped or replaced. */
  function startSpeech(text: string, messageId: string | null, onEnd: () => void) {
    const run = ++speechRunRef.current;
    setIsSpeakingNow(true);
    setReadingId(messageId);
    // If the system prompt is in Arabic OR mentions "arabic", force Arabic
    // voice even when the response text itself looks English.
    const sp = getSystemPrompt().trim();
    const forceLang: "ar" | undefined =
      sp && (/[\u0600-\u06FF]/.test(sp) || /\barab(ic)?\b/i.test(sp)) ? "ar" : undefined;
    void speak(text, () => {
      if (run !== speechRunRef.current) return;
      setIsSpeakingNow(false);
      setReadingId(null);
      onEnd();
    }, forceLang ? { forceLang } : undefined);
  }

  return { speechEnabled, setSpeechEnabled, isSpeakingNow, readingId, ttsProvider, speechEnabledRef, startSpeech, stopSpeech };
}
