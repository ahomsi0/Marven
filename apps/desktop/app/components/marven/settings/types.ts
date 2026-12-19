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
