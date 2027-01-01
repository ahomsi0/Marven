import type { AIProvider } from "@/types";

/** A model's name without its maker, date or "-instruct". */
export function shortModelName(name: string): string {
  const base = name.includes("/") ? name.split("/").pop()! : name;
  return base.replace(/-instruct.*$/, "").replace(/-\d{4}$/, "");
}

export const PROVIDER_LABELS: Record<AIProvider, string> = {
  groq:        "Groq",
  ollama:      "Ollama",
  nim:         "NIM",
  openrouter:  "OpenRouter",
  openai:      "OpenAI",
  anthropic:   "Anthropic",
  lmstudio:    "LM Studio",
  llamaserver: "llama-server",
  claudecode:  "Claude Code",
};
