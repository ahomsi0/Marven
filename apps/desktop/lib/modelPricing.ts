// What a model call costs, where the price is known. Only Claude models are
// listed: their list prices are published per model. Other providers' prices
// change too often (or are free tiers) to hard-code, so they show tokens only.
//
// USD per million tokens, Anthropic API list prices (Dec 2026). Cache writes
// (5-minute) cost 1.25× input.

interface Price {
  input: number;
  output: number;
  cacheRead: number;
  /** Haiku 5.5 charges more for prompts over 100K tokens. */
  longPrompt?: { above: number; input: number; output: number };
}

const CLAUDE_PRICES: Record<string, Price> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, longPrompt: { above: 100_000, input: 0.5, output: 2.5 } },
};

/** "anthropic/claude-sonnet-5-5" or "claude-sonnet-5-5" → its price, if known. */
function priceFor(model: string): Price | null {
  const id = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  return CLAUDE_PRICES[id] ?? null;
}

export interface CallUsage {
  model: string;
  /** Whole prompt, including tokens read from or written to the cache. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** Cost of one call in USD, or null when the model's price isn't known. */
export function callCostUsd(u: CallUsage): number | null {
  const p = priceFor(u.model);
  if (!p) return null;
  const cacheRead = u.cacheReadTokens ?? 0;
  const cacheWrite = u.cacheWriteTokens ?? 0;
  const plainInput = Math.max(0, u.inputTokens - cacheRead - cacheWrite);
  const long = p.longPrompt && u.inputTokens > p.longPrompt.above ? p.longPrompt : null;
  const input = long ? long.input : p.input;
  const output = long ? long.output : p.output;
  return (plainInput * input + cacheWrite * input * 1.25 + cacheRead * p.cacheRead + u.outputTokens * output) / 1_000_000;
}

/** Context window in tokens for models whose size is known exactly. */
export function knownContextWindow(model: string): number | null {
  return priceFor(model) ? 1_000_000 : null;
}
