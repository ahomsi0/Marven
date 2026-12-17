import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolDefinition } from "@/types";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic {
    messages = { create, stream: vi.fn() };
  }
  return { default: Anthropic };
});

import { anthropicAgentStep, cachedSystem } from "./anthropic";
import { makeFullSystemPrompt } from "./systemPrompts";

const tool = (name: string): ToolDefinition => ({ name, description: name, parameters: { type: "object", properties: {}, required: [] } });

describe("prompt caching for Claude", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test";
    create.mockReset().mockResolvedValue({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "Done." }],
      usage: { input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 },
    });
  });
  afterEach(() => { process.env = { ...env }; });

  it("keeps the changing date line out of the cached part of the system prompt", () => {
    const a = makeFullSystemPrompt("/w", "", "", new Date("2026-12-17T09:00:00Z"));
    const b = makeFullSystemPrompt("/w", "", "", new Date("2026-12-17T09:05:00Z"));
    const [ca, cb] = [cachedSystem(a), cachedSystem(b)] as Array<Array<{ text: string; cache_control?: unknown }>>;
    expect(ca[0].text).toBe(cb[0].text); // identical cached prefix across messages
    expect(ca[0].cache_control).toEqual({ type: "ephemeral" });
    expect(ca[1].text).toMatch(/^Current date and time:/);
    expect(ca[1].cache_control).toBeUndefined();
  });

  it("puts plan-mode text after the date line, outside the cache", () => {
    const sys = makeFullSystemPrompt("/w", "", "", new Date()) + "\n\nPLAN MODE: plan first.";
    const parts = cachedSystem(sys) as Array<{ text: string }>;
    expect(parts[1].text).toMatch(/PLAN MODE/);
  });

  it("marks the tool list, the system prompt and the conversation for caching, and counts cached tokens", async () => {
    const onUsage = vi.fn();
    await anthropicAgentStep(
      [{ role: "system", content: makeFullSystemPrompt("/w", "", "", new Date()) }, { role: "user", content: "hi" }],
      [tool("a"), tool("b")],
      "claude-sonnet-5-5",
      undefined,
      undefined,
      onUsage,
    );
    const params = create.mock.calls[0][0];
    expect(params.cache_control).toEqual({ type: "ephemeral" });
    expect(params.tools[0].cache_control).toBeUndefined();
    expect(params.tools[1].cache_control).toEqual({ type: "ephemeral" });
    expect(params.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 3100, outputTokens: 5, cacheReadTokens: 3000 });
  });
});
