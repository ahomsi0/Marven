// How much conversation history (estimated tokens, system prompt and tool
// definitions excluded) an Agent run keeps before it prunes old tool results.
//
// The loop used to prune at 3,000 tokens for every model, so a 200k-context
// model lost what it had read after two or three files. The budget is now
// sized to the provider, and it leaves room for the system prompt, the tool
// list and the reply.

import type { AIProvider } from "@/types";

const BUDGETS: Record<AIProvider, number> = {
  // Local servers default to a 4k context (Ollama's num_ctx, LM Studio's
  // context length), and the system prompt and tools already take part of it.
  ollama: 3_000,
  lmstudio: 3_000,
  llamaserver: 3_000,
  // Groq's free tier caps tokens per minute (8k on its default model): a large
  // history makes every step a "request too large" error.
  groq: 3_000,
  // 128k-context models; the budget also keeps a 20-step run's cost sane.
  nim: 24_000,
  openrouter: 24_000,
  openai: 48_000,
  anthropic: 48_000,
  // Never used: Claude Code is chat-only in Marven.
  claudecode: 48_000,
};

export function agentContextBudget(provider: AIProvider): number {
  return BUDGETS[provider] ?? BUDGETS.ollama;
}
