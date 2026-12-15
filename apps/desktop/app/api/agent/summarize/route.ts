import { NextRequest, NextResponse } from "next/server";
import type { AIProvider } from "@/types";
import { collectStreamText, providerStreamer } from "@/lib/providerStreams";

interface SummarizeRequest {
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  provider?: AIProvider;
  model?: string;
}

// A cheaper model is enough when the client didn't name one.
const CHEAP_SUMMARY_MODEL: Partial<Record<AIProvider, string>> = {
  anthropic: "claude-haiku-5-5",
};

const SYSTEM_PROMPT = "You are a summarizer. Given a conversation between a user and an AI assistant, produce a concise factual summary (3-8 bullet points) capturing: what was asked, what was discovered, what files/code were created or changed, and what decisions were made. Be specific about file paths and key outcomes. Format as bullet points starting with •.";

/**
 * Condenses an Agent thread with the provider the thread already uses, so a
 * local provider's conversation never leaves the computer. (Every provider but
 * OpenAI and Anthropic used to fall through to Groq here.)
 */
export async function POST(req: NextRequest) {
  let body: SummarizeRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const streamer = providerStreamer(body.provider);
  if (!streamer) {
    return NextResponse.json({ error: `Unknown provider: ${body.provider}` }, { status: 400 });
  }
  const model =
    body.model?.trim() ||
    (body.provider && CHEAP_SUMMARY_MODEL[body.provider]) ||
    streamer.defaultModel;

  const conversationText = (body.messages ?? [])
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
    .join("\n\n");

  try {
    const summary = await collectStreamText(
      streamer.start(
        [{ role: "user", content: `Summarize this conversation:\n\n${conversationText}` }],
        model,
        SYSTEM_PROMPT,
        req.signal,
      ),
    );
    // An error must not come back as a 200 with an empty summary: the client
    // would persist it and permanently truncate the thread's memory.
    return NextResponse.json({ summary: summary.trim() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Summarize failed" }, { status: 500 });
  }
}
