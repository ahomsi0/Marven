import type { VoiceState } from "@/hooks/useVoice";

export type SttProviderId = "local" | "groq";
export type TtsProviderId = "system" | "elevenlabs";
export type ProviderId =
  | "groq" | "openai" | "anthropic" | "nim" | "openrouter"
  | "ollama" | "lmstudio" | "llamaserver" | "claudecode";

export interface VoiceDiagnostics {
  isVoiceSupported: boolean;
  voiceState: VoiceState;
  wakeEnabled: boolean;
  speechEnabled: boolean;
  sttProvider: SttProviderId | null;
  ttsProvider: TtsProviderId;
  isSpeakingNow: boolean;
  voiceError: string | null;
  lastHeard: string;
}

// The part of window.marvenElectron the General page's sections call.
export interface SettingsElectron {
  saveSettings: (patch: Record<string, unknown>) => Promise<unknown>;
}

// The stored settings object from electron.getSettings(); not typed there.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StoredSettings = any;
