// The language voice commands are spoken in. "auto" lets a multilingual model
// decide (handy for switching between Arabic and English).

export const VOICE_LANGUAGES = ["en", "ar", "auto"] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];

export function parseVoiceLanguage(v: unknown): VoiceLanguage {
  return (VOICE_LANGUAGES as readonly string[]).includes(v as string) ? (v as VoiceLanguage) : "en";
}

/** Native models that understand Arabic (the rest are English or European only). */
export const MULTILINGUAL_NATIVE_MODELS = ["whisper-turbo"] as const;

/** Whisper's name for the language, as transformers.js expects it. */
export function whisperLanguageName(lang: VoiceLanguage): string | undefined {
  return lang === "ar" ? "arabic" : lang === "en" ? "english" : undefined;
}
