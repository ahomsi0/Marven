import { describe, expect, it, vi } from "vitest";
import { runAgentLoop, type ProviderStepFn } from "./loop";
import type { AgentEvent, ToolDefinition } from "@/types";

const echo: ToolDefinition = { name: "echo", description: "e", parameters: { type: "object", properties: {}, required: [] } };

async function collect(gen: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

/** What the client would show: text_delta appends, text_retract removes. */
function shown(events: AgentEvent[]): string {
  let text = "";
  for (const e of events) {
    if (e.type === "text_delta") text += e.delta;
    if (e.type === "text_retract") text = text.slice(0, text.length - e.chars);
  }
  return text;
}

describe("streaming agent replies", () => {
  it("streams the final reply piece by piece, without sending it again at the end", async () => {
    const step: ProviderStepFn = async (_m, _t, _s, onText) => {
      for (const p of ["All ", "done", "."]) onText?.(p);
      return { type: "text", content: "All done." };
    };
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: step, streamText: true,
    }));
    expect(events.filter((e) => e.type === "text_delta").map((e) => (e as { delta: string }).delta)).toEqual(["All ", "done", "."]);
    expect(shown(events)).toBe("All done.");
  });

  it("takes back narration that came before a tool call", async () => {
    const step = vi.fn<ProviderStepFn>()
      .mockImplementationOnce(async (_m, _t, _s, onText) => {
        onText?.("I'll check the file first.");
        return { type: "tool_call", callId: "c1", tool: "echo", args: {} };
      })
      .mockImplementationOnce(async (_m, _t, _s, onText) => {
        onText?.("Done.");
        return { type: "text", content: "Done." };
      });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: step,
      executeToolFn: vi.fn().mockResolvedValue("ok"), streamText: true,
    }));
    expect(events.some((e) => e.type === "text_retract")).toBe(true);
    expect(shown(events)).toBe("Done.");
  });

  it("takes back a stalled reply before retrying it", async () => {
    const step = vi.fn<ProviderStepFn>()
      .mockResolvedValueOnce({ type: "tool_call", callId: "c1", tool: "echo", args: {} })
      .mockImplementationOnce(async (_m, _t, _s, onText) => {
        onText?.("Now I will update the tests");
        return { type: "text", content: "Now I will update the tests" };
      })
      .mockImplementationOnce(async (_m, _t, _s, onText) => {
        onText?.("Done.");
        return { type: "text", content: "Done." };
      });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: step,
      executeToolFn: vi.fn().mockResolvedValue("ok"), streamText: true,
    }));
    expect(shown(events)).toBe("Done.");
  });

  it("takes back half a reply when the model fails mid-stream and a fallback answers", async () => {
    const primary: ProviderStepFn = async (_m, _t, _s, onText) => {
      onText?.("Partial answ");
      throw new Error("503 overloaded");
    };
    const backup: ProviderStepFn = async (_m, _t, _s, onText) => {
      onText?.("Full answer.");
      return { type: "text", content: "Full answer." };
    };
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: primary,
      failoverPlan: [{ label: "backup", providerStep: backup }], streamText: true,
    }));
    expect(shown(events)).toBe("Full answer.");
  });

  it("still sends the whole reply from a provider that doesn't stream", async () => {
    const step: ProviderStepFn = async () => ({ type: "text", content: "Done." });
    const events = await collect(runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [echo], workspaceRoot: "/tmp", providerStep: step, streamText: true,
    }));
    expect(shown(events)).toBe("Done.");
  });
});
