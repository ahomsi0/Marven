import { useEffect, useRef, useState } from "react";

/**
 * Spoken replies: whether they're on, whether one is playing now, which voice
 * engine Settings picked, and the run counter that cancels a stale reply.
 */
export function useSpeechOutput() {
  // ─── Speech ─────────────────────────────────────────────────────────────────
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [isSpeakingNow, setIsSpeakingNow] = useState(false);
  const [ttsProvider, setTtsProvider] = useState<"system" | "elevenlabs">("system");
  const speechEnabledRef = useRef(false);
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

  return { speechEnabled, setSpeechEnabled, isSpeakingNow, setIsSpeakingNow, ttsProvider, speechEnabledRef, speechRunRef };
}
