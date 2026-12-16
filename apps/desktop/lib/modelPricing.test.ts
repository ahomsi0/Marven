import { describe, expect, it } from "vitest";
import { callCostUsd, knownContextWindow } from "./modelPricing";

describe("callCostUsd", () => {
  it("prices Claude calls, including cache reads and writes", () => {
    // 1M plain input + 1M output on Sonnet 5.5: $2 + $10
    expect(callCostUsd({ model: "anthropic/claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(12);
    // Opus 5.5: 100K prompt of which 80K cache read, 10K cache write; 1K output
    const c = callCostUsd({ model: "claude-opus-5-5", inputTokens: 100_000, cacheReadTokens: 80_000, cacheWriteTokens: 10_000, outputTokens: 1_000 })!;
    expect(c).toBeCloseTo((10_000 * 4 + 10_000 * 5 + 80_000 * 0.2 + 1_000 * 20) / 1e6, 6);
  });
  it("uses Haiku 5.5's long-prompt price above 100K tokens", () => {
    expect(callCostUsd({ model: "claude-haiku-5-5", inputTokens: 200_000, outputTokens: 0 })).toBeCloseTo(0.1);
  });
  it("doesn't guess prices it doesn't know", () => {
    expect(callCostUsd({ model: "groq/llama-3.3-70b-versatile", inputTokens: 1000, outputTokens: 10 })).toBeNull();
    expect(knownContextWindow("ollama/qwen2.5-coder")).toBeNull();
    expect(knownContextWindow("anthropic/claude-opus-5-5")).toBe(1_000_000);
  });
});
