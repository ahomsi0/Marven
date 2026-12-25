import type { Dispatch, SetStateAction } from "react";
import type { AIProvider, DocAttachment, HistoryMessage, ImageAttachment, Message, TokenUsage } from "@/types";
import i18n from "@/lib/i18n";

/** Options for one chat send. Edit / retry pass the thread and the original turn's files. */
export interface ChatSendOptions {
  messagesOverride?: Message[];
  /** Answer this turn with another model, without changing the selected one. */
  modelOverride?: { provider: AIProvider; model: string };
  attachments?: ImageAttachment[];
  docs?: DocAttachment[];
}

// ─── Open URL (bypasses popup-blocker by simulating a real anchor click) ──────
export function openUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ─── Message helpers ──────────────────────────────────────────────────────────
export function createMessage(role: Message["role"], content: string, streaming = false): Message {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    role,
    content,
    timestamp: new Date(),
    isStreaming: streaming,
  };
}

/** Room for the text of documents attached earlier in the chat. The current message's own always go whole. */
export const EARLIER_DOCS_CHARS = 40_000;

const docText = (name: string, text: string) => `---\n[Document: ${name}]\n${text}\n---`;

/**
 * The last N messages as the model gets them, with the text of attached
 * documents. Earlier documents are sent again with every message, the newest
 * first while there is room: the chat still shows them attached, so follow-up
 * questions have to be able to use them. One that doesn't fit is named, so the
 * model can say it no longer has it.
 */
export function buildHistory(messages: Message[], maxTurns = 20): HistoryMessage[] {
  const from = Math.max(0, messages.length - maxTurns);
  const last = messages.length - 1;
  const blocks = new Map<number, string[]>(); // index of the message that carries them → documents
  const seen = new Set<string>();
  let room = EARLIER_DOCS_CHARS;
  for (let i = last; i >= 0; i--) {
    for (const doc of messages[i].docs ?? []) {
      const key = `${doc.name}\n${doc.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let block = docText(doc.name, doc.text);
      if (i !== last && doc.text.length > room) {
        block = room > 500
          ? docText(doc.name, `${doc.text.slice(0, room)}\n[The rest of this document is left out: the chat is too long to send all of it again.]`)
          : `[Document: ${doc.name} was attached earlier, but there is no room to send its text again. Say so if it's needed.]`;
      }
      if (i !== last) room = Math.max(0, room - doc.text.length);
      // Documents from before the window ride along with its first message.
      const at = Math.max(i, from);
      blocks.set(at, i < from ? [block, ...(blocks.get(at) ?? [])] : [...(blocks.get(at) ?? []), block]);
    }
  }
  return messages.slice(from).map((m, i) => ({
    role: m.role as "user" | "assistant",
    content: [m.content, ...(blocks.get(from + i) ?? [])].join("\n\n"),
    attachments: m.attachments,
  }));
}

export function zeroUsage(source: TokenUsage["source"] = "actual"): TokenUsage {
  return {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    source,
  };
}

export function mergeUsage(prev: TokenUsage | undefined, next: TokenUsage | undefined): TokenUsage {
  const base = prev ?? zeroUsage(next?.source ?? "actual");
  if (!next) return base;
  // Cost adds up only while every part of it is known.
  const costKnown = (base.totalTokens === 0 || base.costUsd !== undefined) && next.costUsd !== undefined;
  return {
    promptTokens: base.promptTokens + next.promptTokens,
    completionTokens: base.completionTokens + next.completionTokens,
    totalTokens: base.totalTokens + next.totalTokens,
    source: next.source ?? base.source ?? "actual",
    contextTokens: next.contextTokens ?? base.contextTokens,
    ...(costKnown ? { costUsd: (base.costUsd ?? 0) + (next.costUsd ?? 0) } : {}),
  };
}

// ─── Time-of-day greeting ─────────────────────────────────────────────────────
// Read at call time, so the greeting follows the app language.
export function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return i18n.t("chat.greetingMorning");
  if (hour >= 12 && hour < 18) return i18n.t("chat.greetingAfternoon");
  return i18n.t("chat.greetingEvening");
}

export function greetingLine(timeOfDay: string, name: string): string {
  return i18n.t("chat.greeting", { timeOfDay, name });
}

// ─── Screen awareness regex ───────────────────────────────────────────────────
// The whole message has to be the request, or go on after a comma, a full stop
// or "and": "describe screen reader support" is not about the user's screen.
export const SCREEN_RE =
  /^(?:(?:what(?:['’]s| is) on|analy[sz]e|look at|describe) (?:my |the )?(?:screen|display)(?: right now| now| please)?[\s.?!]*$|(?:what(?:['’]s| is) on|analy[sz]e|look at|describe) my (?:screen|display)(?:[,.:?!]\s*| and )\S)/i;

/** How long a Mini Me hand-off waits for its conversation to settle before falling back to filling in the input. */
export const AUTOSTART_TIMEOUT_MS = 15_000;
// While a reply streams, write conversations to localStorage at most this often.
export const STREAMING_LOCAL_SAVE_MS = 1_000;

// ─── Weather detection regex ──────────────────────────────────────────────────
export const WEATHER_RE = /what(?:'s| is) the weather|how(?:'s| is) the weather|weather today/i;

/** Current weather, as /api/weather returns it. */
export type WeatherInfo = { city: string; temp: number; description: string; unit?: "C" | "F" };

/** A React state setter. */
export type Setter<T> = Dispatch<SetStateAction<T>>;
