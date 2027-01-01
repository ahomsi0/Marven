import { expect, it } from "vitest";
import type { ModelChoice } from "@/lib/usableModels";
import { approvalAnswer, namedModel } from "./answers";

it("takes a clear yes or no as the answer, and nothing else", () => {
  for (const said of ["Approve.", "approved", "Yes, approve it.", "Allow it please", "موافق على الأمر"]) expect(approvalAnswer(said, false), said).toBe(true);
  for (const said of ["Don't approve.", "No, don’t approve it", "Deny.", "Reject that", "No, don't."]) expect(approvalAnswer(said, false), said).toBe(false);
  for (const said of ["Yes", "Okay, go ahead.", "sure", "Yeah, do it", "موافق"]) expect([approvalAnswer(said, true), approvalAnswer(said, false)], said).toEqual([true, null]);
  for (const said of ["No.", "nope", "No thanks"]) expect([approvalAnswer(said, true), approvalAnswer(said, false)], said).toEqual([false, null]);
  for (const said of ["Did they approve it?", "approve the budget tomorrow", "improve", "yes but change the color", "I don't know", "approve or not", "know", ""])
    expect(approvalAnswer(said, true), said).toBeNull();
});

const model = (provider: ModelChoice["provider"], by: string, name: string, first = false, current = false): ModelChoice => ({ provider, by, model: name, name, first, current });
const all = [
  model("groq", "Groq", "llama-3.3-70b-versatile", true, true), model("anthropic", "Anthropic", "claude-sonnet-4-6", true), model("openai", "OpenAI", "gpt-4o", true),
  model("lmstudio", "LM Studio", "qwen3-8b", true), model("anthropic", "Anthropic", "claude-opus-4-7"), model("openai", "OpenAI", "gpt-4o-mini"),
];
const shown = all.filter((m) => m.first);
const say = (text: string, called = false) => namedModel(text, shown, all, called)?.model ?? null;

it("knows a model by its name, its maker or its number in the list", () => {
  expect(say("Claude.")).toBe("claude-sonnet-4-6");
  expect(say("Use Cloud please")).toBe("claude-sonnet-4-6");
  expect(say("Claude Opus")).toBe("claude-opus-4-7");
  expect(say("Grok")).toBe("llama-3.3-70b-versatile");
  expect(say("the lama one")).toBe("llama-3.3-70b-versatile");
  expect(say("ChatGPT")).toBe("gpt-4o");
  expect(say("GPT 4o mini")).toBe("gpt-4o-mini");
  expect(say("LM Studio")).toBe("qwen3-8b");
  expect(say("Number two")).toBe("claude-sonnet-4-6");
  expect(say("the third one")).toBe("gpt-4o");
  expect(say("3.")).toBe("gpt-4o");
  expect(say("Clode Opus", true)).toBe("claude-opus-4-7");
  expect([say("the same one", true), say("the same one")]).toEqual(["llama-3.3-70b-versatile", null]);
});

it("doesn't find a model in other talk", () => {
  for (const text of ["number nine", "what time is it", "I like the cloud over there", "Mistral", "please", "yes", "", "a 4"]) expect(say(text), text).toBeNull();
});

it("prefers the maker and the exact name over a name that only has the word in it", () => {
  const list = [model("groq", "Groq", "openai/gpt-oss-120b", true, true), model("openai", "OpenAI", "gpt-6-luna", true), model("openai", "OpenAI", "gpt-4o-mini"), model("openai", "OpenAI", "gpt-4o"), model("ollama", "Ollama", "qwen3-coder:30b", true), model("ollama", "Ollama", "qwen3:8b")];
  const pick = (text: string) => namedModel(text, list.filter((m) => m.first), list, true)?.model;
  expect(["OpenAI", "Open AI", "ChatGPT", "use the OpenAI one"].map(pick)).toEqual(Array(4).fill("gpt-6-luna"));
  expect([pick("GPT OSS"), pick("Groq")]).toEqual(Array(2).fill("openai/gpt-oss-120b"));
  expect([pick("GPT 4o"), pick("GPT 4o mini"), pick("qwen3"), pick("qwen3 coder")]).toEqual(["gpt-4o", "gpt-4o-mini", "qwen3:8b", "qwen3-coder:30b"]);
});

it("understands a model's number and name in Arabic", () => {
  for (const said of ["اثنين", "رقم اثنين", "الثاني", "٢", "كلود", "استخدم كلود"]) expect(say(said, true), said).toBe("claude-sonnet-4-6");
  expect(say("شات جي بي تي", true)).toBe("gpt-4o");
});

it("doesn't take everyday words in the room for a model", () => {
  for (const said of ["I could.", "Cold.", "called"]) expect([say(said), say(said, true)], said).toEqual([null, null]);
});

it("takes only a provider's whole name for it", () => {
  const list = [model("groq", "Groq", "llama-3.3-70b", true, true), model("llamaserver", "llama-server", "qwen3-8b", true), model("lmstudio", "LM Studio", "phi-4", true), model("claudecode", "Claude Code", "sonnet", true)];
  const pick = (text: string, called = true) => namedModel(text, list, list, called)?.provider ?? null;
  expect([pick("Llama"), pick("llama server"), pick("Claude Code"), pick("LM Studio"), pick("Claude")]).toEqual(["groq", "llamaserver", "claudecode", "lmstudio", "claudecode"]);
  expect([pick("Code.", false), pick("Server.", false), pick("Studio.", false)]).toEqual([null, null, null]);
});
