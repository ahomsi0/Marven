import { describe, expect, it, vi } from "vitest";
import { runAgentLoop, type ProviderStepFn } from "./loop";
import type { AgentEvent, InternalMessage, ToolDefinition } from "@/types";

const echo: ToolDefinition = { name: "echo", description: "e", parameters: { type: "object", properties: {}, required: [] } };

async function collect(gen: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe("real token usage", () => {
  it("reports each call's provider-counted tokens with the model that made it", async () => {
    const step = vi.fn<ProviderStepFn>()
      .mockImplementationOnce(async (_m, _t, _s, _onText, onUsage) => {
        onUsage?.({ inputTokens: 1200, outputTokens: 30 });
        return { type: "tool_call", callId: "c1", tool: "echo", args: {} };
      })
      .mockImplementationOnce(async (_m, _t, _s, _onText, onUsage) => {
        onUsage?.({ inputTokens: 1500, outputTokens: 12, cacheReadTokens: 1000 });
        return { type: "text", content: "Done." };
      });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: step,
      executeToolFn: vi.fn().mockResolvedValue("ok"), primaryLabel: "anthropic/claude-sonnet-5-5", streamText: true,
    }));
    expect(events.filter((e) => e.type === "usage")).toEqual([
      { type: "usage", model: "anthropic/claude-sonnet-5-5", inputTokens: 1200, outputTokens: 30 },
      { type: "usage", model: "anthropic/claude-sonnet-5-5", inputTokens: 1500, outputTokens: 12, cacheReadTokens: 1000 },
    ]);
  });

  it("prunes by real tokens: a provider counting 3x the estimate triggers pruning sooner", async () => {
    const out = "w".repeat(2_000); // ~500 estimated tokens each
    const make = (ratio: number) => {
      const step = vi.fn<ProviderStepFn>();
      for (let i = 0; i < 5; i++) {
        step.mockImplementationOnce(async (msgs, tools, _s, _t, onUsage) => {
          const est = msgs.reduce((n, m) => n + Math.ceil(("content" in m && typeof m.content === "string" ? m.content : JSON.stringify(m)).length / 4), 0)
            + Math.ceil(JSON.stringify(tools).length / 4);
          onUsage?.({ inputTokens: Math.round(est * ratio), outputTokens: 5 });
          return { type: "tool_call", callId: `c${i}`, tool: "echo", args: {} };
        });
      }
      step.mockResolvedValueOnce({ type: "text", content: "Done." });
      return step;
    };
    const pruned = async (ratio: number) => {
      const step = make(ratio);
      await collect(runAgentLoop({
        messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: step,
        executeToolFn: vi.fn().mockResolvedValue(out), contextBudgetTokens: 2_500,
      }));
      const last = step.mock.calls.at(-1)![0] as InternalMessage[];
      return last.filter((m) => m.role === "tool_result" && m.content.endsWith("[…truncated]")).length;
    };
    expect(await pruned(3)).toBeGreaterThan(await pruned(1));
  });
});
