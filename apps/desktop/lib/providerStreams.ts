// One table of text-streaming providers, shared by /api/chat, inline edit and
// summarize. Each route used to keep its own copy of this dispatch, and the
// copies drifted: inline edit and summarize had no branch for LM Studio or
// llama-server (or, for summarize, Ollama), so those requests fell through to
// Groq and sent a local-only user's code and conversation to the cloud.

import { streamGroq, DEFAULT_MODEL as GROQ_DEFAULT_MODEL } from "@/lib/groq";
import { streamOllama, DEFAULT_MODEL as OLLAMA_DEFAULT_MODEL } from "@/lib/ollama";
import { streamNim, DEFAULT_MODEL as NIM_DEFAULT_MODEL } from "@/lib/nim";
import { streamOpenRouter, DEFAULT_MODEL as OPENROUTER_DEFAULT_MODEL } from "@/lib/openrouter";
import { streamOpenAI, DEFAULT_MODEL as OPENAI_DEFAULT_MODEL } from "@/lib/openai";
import { streamAnthropic, DEFAULT_MODEL as ANTHROPIC_DEFAULT_MODEL } from "@/lib/anthropic";
import { streamLMStudio, DEFAULT_MODEL as LMSTUDIO_DEFAULT_MODEL } from "@/lib/lmstudio";
import { streamLlamaServer, DEFAULT_MODEL as LLAMASERVER_DEFAULT_MODEL } from "@/lib/llamaserver";
import { streamClaudeCode, DEFAULT_MODEL as CLAUDECODE_DEFAULT_MODEL } from "@/lib/claudeCode";
import { parseChatStream } from "@/lib/chatStream";
import type { AIProvider, HistoryMessage } from "@/types";

export type StreamFn = (
  messages: HistoryMessage[],
  model: string,
  systemPrompt: string | undefined,
  signal?: AbortSignal,
) => ReadableStream<Uint8Array>;

export interface ProviderStreamer {
  start: StreamFn;
  defaultModel: string;
  /** What to tell the user when the request can't start (missing key, …). */
  failure: (msg: string) => string;
}

export const PROVIDER_STREAMERS: Record<AIProvider, ProviderStreamer> = {
  ollama:      { start: streamOllama,      defaultModel: OLLAMA_DEFAULT_MODEL,      failure: (m) => `Marven couldn't reach Ollama: ${m}` },
  nim:         { start: streamNim,         defaultModel: NIM_DEFAULT_MODEL,         failure: (m) => `Marven couldn't reach NVIDIA NIM: ${m}` },
  openrouter:  { start: streamOpenRouter,  defaultModel: OPENROUTER_DEFAULT_MODEL,  failure: (m) => `Marven couldn't reach OpenRouter: ${m}` },
  openai:      { start: streamOpenAI,      defaultModel: OPENAI_DEFAULT_MODEL,      failure: (m) => `Marven couldn't reach OpenAI: ${m}` },
  anthropic:   { start: streamAnthropic,   defaultModel: ANTHROPIC_DEFAULT_MODEL,   failure: (m) => `Marven couldn't reach Anthropic: ${m}` },
  lmstudio:    { start: streamLMStudio,    defaultModel: LMSTUDIO_DEFAULT_MODEL,    failure: (m) => `LM Studio is not running. Start it and try again. (${m})` },
  llamaserver: { start: streamLlamaServer, defaultModel: LLAMASERVER_DEFAULT_MODEL, failure: (m) => `llama-server is not running. Start it and try again. (${m})` },
  claudecode:  { start: streamClaudeCode,  defaultModel: CLAUDECODE_DEFAULT_MODEL,  failure: (m) => `Marven couldn't reach Claude Code: ${m}` },
  groq:        { start: streamGroq,        defaultModel: GROQ_DEFAULT_MODEL,        failure: (m) => `Marven couldn't reach Cloud models: ${m}` },
};

/**
 * The streamer for a provider name from a request body. Only a missing name
 * means Groq (the app's default); a name we don't know is refused rather than
 * quietly sent to the cloud.
 */
export function providerStreamer(provider: string | undefined): ProviderStreamer | null {
  if (provider === undefined || provider === "") return PROVIDER_STREAMERS.groq;
  const key = provider.toLowerCase();
  return Object.hasOwn(PROVIDER_STREAMERS, key) ? PROVIDER_STREAMERS[key as AIProvider] : null;
}

/**
 * Read a provider stream to the end and return its text. A provider failure
 * (the in-band error sentinel) is thrown, so callers never mistake an error
 * for a reply.
 */
export async function collectStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let raw = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += dec.decode(value, { stream: true });
  }
  const parsed = parseChatStream(raw + dec.decode(), true);
  if (parsed.error) {
    const { provider, status, message } = parsed.error;
    throw new Error(`${provider}${status ? ` (${status})` : ""}: ${message}`);
  }
  return parsed.text;
}
