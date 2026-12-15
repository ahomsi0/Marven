// /api/agent/inline-edit — POST endpoint that streams an AI rewrite for a
// selected chunk of code. The system prompt forces the model to return ONLY
// the replacement code (no markdown fences, no commentary). The same provider
// stream helpers used by /api/chat are reused so the active editor provider
// drives the rewrite: a local provider stays on this computer.

import { NextRequest, NextResponse } from "next/server";
import { providerStreamer } from "@/lib/providerStreams";
import type { AIProvider, HistoryMessage } from "@/types";

interface InlineEditBody {
  selection?: string;
  instruction?: string;
  language?: string;
  provider?: AIProvider;
  model?: string;
}

const SYSTEM_PROMPT = [
  "You are an expert code rewriter. The user has selected a code range and asked for a change.",
  "Return ONLY the replacement code — no explanation, no markdown fences, no commentary.",
  "Do not include text outside the requested change.",
  "Preserve the file's existing indentation and style.",
  "If the user's request is ambiguous, make a reasonable choice rather than asking.",
].join("\n");

export async function POST(req: NextRequest) {
  let body: InlineEditBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const selection = body.selection ?? "";
  const instruction = body.instruction?.trim() ?? "";
  const language = body.language?.trim() || "auto-detect";

  if (!instruction) {
    return NextResponse.json({ error: "instruction is required" }, { status: 400 });
  }
  if (!selection) {
    return NextResponse.json({ error: "selection is required" }, { status: 400 });
  }

  const streamer = providerStreamer(body.provider);
  if (!streamer) {
    return NextResponse.json({ error: `Unknown provider: ${body.provider}` }, { status: 400 });
  }
  const model = body.model?.trim() || streamer.defaultModel;

  const userMessage = `Language: ${language}\nInstruction: ${instruction}\n\nCurrent code:\n${selection}`;
  const messages: HistoryMessage[] = [{ role: "user", content: userMessage }];

  try {
    const stream = streamer.start(messages, model, SYSTEM_PROMPT, req.signal);
    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache",
        "Transfer-Encoding": "chunked",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: streamer.failure(msg) }, { status: 503 });
  }
}
