import { NextRequest, NextResponse } from "next/server";
import { parseCommand } from "@/lib/commandParser";
import { executeCommand } from "@/lib/executeCommand";
import { providerStreamer } from "@/lib/providerStreams";
import type { ChatRequest, ChatResponse, HistoryMessage } from "@/types";

export async function POST(req: NextRequest) {
  let body: ChatRequest;

  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { reply: "Invalid request body." },
      { status: 400 }
    );
  }

  const messages: HistoryMessage[] = body.messages ?? [];
  const streamer = providerStreamer(body.provider);
  if (!streamer) {
    return NextResponse.json({ reply: `Unknown provider: ${body.provider}` }, { status: 400 });
  }
  const model = body.model?.trim() || streamer.defaultModel;

  // The latest user message is the last one in history
  const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
  const messageText = lastUserMessage?.content?.trim() ?? "";

  if (!messageText) {
    return NextResponse.json(
      { reply: "Please send a message." },
      { status: 400 }
    );
  }

  // 1. Local commands run only when the client opted in (it skips them when a
  // custom system prompt is set) and only on the text the user typed — never
  // on the history content, which carries attached document text. No custom
  // shortcuts here: those are matched and opened client-side.
  const commandText =
    body.allowCommands === true && typeof body.commandText === "string"
      ? body.commandText.trim()
      : "";
  const command = commandText ? parseCommand(commandText) : { type: null, payload: "" };

  if (command.type !== null) {
    // 2. Execute the local macOS command — return JSON (not streamed)
    try {
      const reply = await executeCommand(command);
      const response: ChatResponse = { reply, commandExecuted: true };
      return NextResponse.json(response, {
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Command failed.";
      return NextResponse.json(
        { reply: `Sorry, I couldn't do that: ${msg}` },
        { status: 500 }
      );
    }
  }

  // 3. No command matched — stream from the selected provider, with the last
  // 20 messages for context. `req.signal` aborts when the client goes away
  // (Stop button, closed window), so the provider request is cancelled instead
  // of streaming into the void. A synchronous throw (missing API key, …)
  // becomes a JSON `{ reply }`.
  const history = messages.slice(-20);
  try {
    const stream = streamer.start(history, model, body.systemPrompt, req.signal);
    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache",
        "Transfer-Encoding": "chunked",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error.";
    return NextResponse.json({ reply: streamer.failure(msg) }, { status: 503 });
  }
}
