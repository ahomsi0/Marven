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

it("takes an answer the way people say it", () => {
  for (const said of ["Yes, approve.", "Yes, approved.", "Okay, approve.", "Um, approve.", "Uh, yes, approve it.", "Approve, approve.", "Approve that command", "Go ahead and approve it", "I approve this change", "Aprove", "Sure, allow it", "Yes, approve it?", "نعم، موافق على الأمر", "موافق على الأمر من فضلك", "حسناً، موافق على الأمر", "موافق على الأمر، شكراً"])
    expect(approvalAnswer(said, false), said).toBe(true);
  for (const said of ["Um, deny.", "No, deny that command", "Deni.", "Denny.", "The night.", "No, deny it.", "I don't approve", "Please deny it", "Do not approve this command", "ارفض الأمر", "لا، ارفض", "لا أوافق على الأمر", "لا، لا أوافق", "Deny. Deny.", "Deny, deny it."]) expect(approvalAnswer(said, false), said).toBe(false);
  for (const said of ["A groom.", "Improve it.", "Okay.", "We can approve it", "They will approve", "I can't approve it", "You should approve", "Is it approved?", "approve all the invoices", "Yeah, I approved the changes, thanks.", "Okay, I approved the request.", "I'll approve the request now.", "Oh, I approved that, thank you.", "I'll allow it.", "So I approve this request?", "Allow this request?", "Approve it?", "Okay, Denny, thanks.", "Oh, Denny.", "Please don't do that.", "Don't do that.", "Well, I denied the request.", "Oh, the night", "نعم، وافق على ذلك", "تمام، وافق على التغيير", "وافق على ذلك", "Okay, allow this?", "Okay, please approve this?", "Approve it?!", "I don't run.", "Yeah, I don't allow that."]) expect(approvalAnswer(said, false), said).toBeNull();

  const list = [
    model("claudecode", "Claude Code", "sonnet", true), model("anthropic", "Anthropic", "claude-opus-5-6", true), model("groq", "Groq", "llama-3.3-70b-versatile", true),
    model("groq", "Groq", "openai/gpt-oss-120b", true), model("ollama", "Ollama", "qwen3:8b", true), model("openrouter", "OpenRouter", "gemini-2.5-flash", true),
  ];
  const pick = (text: string, called = false) => namedModel(text, list, list, called)?.model ?? null;
  const said: Record<string, string[]> = {
    sonnet: ["Let's use Claude.", "Let's use Cloud.", "I want to use Claude", "I'd like to use Claude Code", "Use Claude for this", "Yes, Claude.", "Um, Claude.", "Do it with Claude", "Clawed.", "Claude card.", "Claude Code", "I want to use number one", "Clouds on it.", "Claude Sonic."],
    "claude-opus-5-6": ["Let's go with number two", "Number to", "Number 2, Claude", "To.", "I'll take the second one", "Claude Opus 5.6"],
    "llama-3.3-70b-versatile": ["Grog.", "Grock.", "Use grog.", "Use Groq please", "Lama.", "Let's use Llama"],
    "openai/gpt-oss-120b": ["GPTOS", "GP Tios.", "GPT Os.", "Number for", "GPT OSS 120 B"],
    "qwen3:8b": ["Quinn.", "Gwen", "Use Quen 3", "option five please"],
    "gemini-2.5-flash": ["Jemini.", "Geminite.", "Let's try Gemini", "Number six."],
  };
  for (const [want, ways] of Object.entries(said)) for (const way of ways) expect(pick(way), way).toBe(want);
  expect([pick("Flawed.", true), pick("Drug.", true), pick("Use drugs.")]).toEqual(["sonnet", "llama-3.3-70b-versatile", "llama-3.3-70b-versatile"]);
});

it("still leaves talk in the room alone", () => {
  for (const said of ["I want one", "I want two", "Just a second", "One second.", "Yes, that one", "Is it in the cloud?", "I think it's the cloud", "I want to", "So to speak", "It's for you", "That's our number one priority", "Do it for me", "Drugs.", "Flawed.", "Too."])
    expect(say(said), said).toBeNull();
});

it("takes more as an answer from someone who called him", () => {
  for (const said of ["I'll approve that request, thanks", "Well, you can approve it", "Yes, yes, do it", "نعم، موافق", "نعم أوافق", "وافق على الأمر", "Go ahead and run it.", "Run it please.", "Yes, please do."]) expect([approvalAnswer(said, true), approvalAnswer(said, false)], said).toEqual([true, null]);
  for (const said of ["Please don't do that", "Oh, I denied it", "No, no, no.", "No, please don't.", "لا، شكراً"]) expect([approvalAnswer(said, true), approvalAnswer(said, false)], said).toEqual([false, null]);
});

it("doesn't pick a model from words that are only part of an id, a first name or a date", () => {
  const list = [
    model("groq", "Groq", "openai/gpt-oss-120b", true, true), model("openrouter", "OpenRouter", "google/gemini-2.5-flash", true), model("openrouter", "OpenRouter", "deepseek/deepseek-r1:free", true),
    model("nim", "NVIDIA", "mistralai/mistral-large", true), model("ollama", "Ollama", "qwen3:8b", true), model("groq", "Groq", "meta-llama/llama-4-maverick"), model("anthropic", "Anthropic", "claude-sonnet-5-6", true),
  ];
  const pick = (text: string, called = false) => namedModel(text, list, list, called)?.model ?? null;
  for (const said of [
    "Can you open it?", "Open that.", "Open.", "I'll Google it", "Can you Google that", "I'm free", "It's free", "I'm free for that", "I'd like a large", "That's so meta", "Free.", "Large.",
    "It's on the fifth", "I'm on the third", "Oh, it's the second.", "And the second", "I think the second", "That's my number one", "Number for you", "My number for you", "The first and the second",
    "Thanks, Quinn.", "Hey Gwen, can you do it", "Okay Quinn", "Quinn, can I go", "Could you do it for me?", "It's the cloud", "Use it, Quinn", "Go with it, Gwen", "I'll take the rock", "Use my code", "Try the code again",
  ]) expect(pick(said), said).toBeNull();
  expect([pick("Quinn."), pick("Let's use Quinn"), pick("DeepSeek"), pick("Use the free one"), pick("Use mistral large"), pick("Hey, can you use Claude", true), pick("Gemini 2.5 Flash")])
    .toEqual(["qwen3:8b", "qwen3:8b", "deepseek/deepseek-r1:free", "deepseek/deepseek-r1:free", "mistralai/mistral-large", "claude-sonnet-5-6", "google/gemini-2.5-flash"]);
  for (const said of ["بدي كلود", "نعم كلود", "أريد كلود من فضلك"]) expect(pick(said), said).toBe("claude-sonnet-5-6");
});

it("isn't held up by a long transcript", () => {
  const started = performance.now();
  for (const text of ["yes okay please ".repeat(4000), "approve it and ".repeat(4000), "the cloud number ".repeat(4000), "نعم ".repeat(8000)]) {
    approvalAnswer(text, true);
    namedModel(text, shown, all, true);
  }
  expect(performance.now() - started).toBeLessThan(1000);
});

it("knows a name that was taken apart or run together", () => {
  const list = [model("ollama", "Ollama", "deepseek-r1:14b", true), model("nim", "NVIDIA", "minimaxai/minimax-m3.1-flash", true), model("openai", "OpenAI", "gpt-6-luna", true), model("groq", "Groq", "llama-3.3-70b-versatile", true)];
  const pick = (text: string) => namedModel(text, list, list, false)?.provider ?? null;
  expect(["Deep Seek", "Use Deep Seek", "Mini Max", "GPT6", "Llama3.3"].map(pick)).toEqual(["ollama", "ollama", "nim", "openai", "groq"]);
});
