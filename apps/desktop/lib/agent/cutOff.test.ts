// A reply that reaches its length limit inside a tool call: every adapter has
// to say so, because the half call can look whole.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InternalMessage } from "@/types";
import { parsePatchEdits } from "./applyPatch";
import { anthropicAgentStep } from "./anthropic";
import { groqAgentStep, type ProviderStepResult } from "./groq";
import { parseLocalCompletion } from "./localOpenAi";
import { nimAgentStep } from "./nim";
import { ollamaAgentStep } from "./ollama";
import { stepFromResponseOutput } from "./openai";
import { openrouterAgentStep } from "./openrouter";

const create = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));

const messages: InternalMessage[] = [{ role: "user", content: "go" }];
const half = '{"path":"a.ts","edits":[{"search":"long code","replace":"lo"}]}';
const toolCall = (id: string) => ({ id, type: "function", function: { name: "apply_patch", arguments: half } });
/** Which calls of a step are marked as cut off. */
const marks = (r: ProviderStepResult) =>
  r.type === "tool_calls" ? r.calls.map((c) => !!c.cutOff) : r.type === "tool_call" ? [!!r.cutOff] : [];
const sse = (...chunks: unknown[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n");

beforeEach(() => {
  for (const key of ["GROQ", "NIM", "OPENROUTER", "ANTHROPIC"]) vi.stubEnv(`${key}_API_KEY`, "test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Anthropic", () => {
  const reply = (stop_reason: string, ...content: unknown[]) =>
    create.mockResolvedValue({ stop_reason, content, usage: { input_tokens: 1, output_tokens: 1 } });
  const use = (id: string) => ({ type: "tool_use", id, name: "apply_patch", input: JSON.parse(half) });
  const step = async () => marks(await anthropicAgentStep(messages, [], "claude"));

  it("marks only the call the reply ended in", async () => {
    reply("max_tokens", use("a"), use("b"));
    expect(await step()).toEqual([false, true]);
    reply("max_tokens", use("a"), { type: "text", text: "and" });
    expect(await step()).toEqual([false]);
    reply("tool_use", use("a"));
    expect(await step()).toEqual([false]);
  });
});

describe.each([
  ["Groq", groqAgentStep], ["NIM", nimAgentStep], ["OpenRouter", openrouterAgentStep],
])("%s", (_name, agentStep) => {
  it.each(["length", "tool_calls"])("finish_reason %s", async (finish_reason) => {
    const cut = finish_reason === "length";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ finish_reason, message: { tool_calls: [toolCall("a"), toolCall("b")] } }] })));
    expect(marks(await agentStep(messages, [], "m"))).toEqual([false, cut]);
    vi.stubGlobal("fetch", vi.fn(async () => sse(
      { choices: [{ delta: { tool_calls: [{ index: 0, ...toolCall("a") }] } }] }, { choices: [{ delta: {}, finish_reason }] },
    )));
    expect(marks(await agentStep(messages, [], "m", undefined, () => {}))).toEqual([cut]);
  });
});

it("local servers, Ollama and OpenAI", async () => {
  expect(marks(parseLocalCompletion({ choices: [{ finish_reason: "length", message: { tool_calls: [toolCall("a")] } }] }, "x"))).toEqual([true]);

  const body = { message: { tool_calls: [{ function: { name: "apply_patch", arguments: JSON.parse(half) } }] }, done_reason: "length", done: true };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body) + "\n")));
  expect(marks(await ollamaAgentStep(messages, [], "qwen2.5-coder:32b"))).toEqual([true]);
  expect(marks(await ollamaAgentStep(messages, [], "qwen2.5-coder:32b", undefined, () => {}))).toEqual([true]);

  const item = { type: "function_call", call_id: "a", name: "apply_patch", arguments: half } as never;
  expect(marks(stepFromResponseOutput([item], "", true))).toEqual([true]);
  expect(marks(stepFromResponseOutput([item], ""))).toEqual([false]);
});

it("an edit without its replacement isn't a deletion", () => {
  expect(parsePatchEdits([{ search: "code" }])).toBeNull();
  expect(parsePatchEdits([{ search: "code", replace: "" }])).toEqual([{ search: "code", replace: "" }]);
});
