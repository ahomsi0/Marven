// What the notch indicator shows while a voice request runs with Marven's
// window out of sight. Pure functions; hooks/useNotchStatus.ts feeds them.

export type NotchState = "idle" | "listening" | "transcribing" | "thinking" | "speaking" | "reply" | "error" | "approval" | "choose";

export interface NotchStatus {
  state: NotchState;
  /** What Marven is doing, the reply, the error, or what it wants to do. Empty when there's nothing to say. */
  text: string;
  /** Beside the logo, in place of the state's own word. */
  title?: string;
  /** A fainter line below: the request, or the model. */
  note?: string;
  /** What can be said now. */
  hint?: string;
  /** How far it is: "3 of 7". */
  step?: string;
  /** The microphone is open for the answer. */
  listening?: boolean;
  /** approval, choose: the question an answer is for. */
  id?: string;
  /** approval: all of it is shown, so it can be answered here. */
  answerable?: boolean;
  /** choose: the models. */
  options?: NotchOption[];
  /** choose: there are more than these. */
  more?: boolean;
}

export interface NotchOption {
  id: string;
  label: string;
  hint: string;
}

export const IDLE: NotchStatus = { state: "idle", text: "" };

/** A voice request from the moment the mic opens until its reply has been shown. */
export interface VoiceSession {
  /** What was sent to the model, once a command was heard. */
  heard: string;
  /** The last assistant message id when the command was sent; a newer one is the reply. */
  replyAfterId: string | null;
  /** A voice error that ended the session. */
  error: string | null;
}

export interface NotchInputs {
  listening: boolean;
  transcribing: boolean;
  /** The model is working on the request (chat loading or the agent running). */
  busy: boolean;
  speaking: boolean;
  /** `failed`: it says what went wrong. */
  lastAssistant: { id: string; content: string; failed?: boolean } | null;
  /** Why the agent stopped without an answer. */
  failed?: string | null;
  /** The words as they are recognized. */
  interim?: string;
  /** What is being done for the request, while `busy`. */
  work?: { title: string; text?: string; step?: string; note?: string } | null;
  /** Marven needs an answer. Comes before everything else, and without a voice request too. */
  ask?: NotchStatus | null;
}

export function replyFor(session: VoiceSession, lastAssistant: NotchInputs["lastAssistant"]): string {
  if (!session.heard || !lastAssistant || lastAssistant.id === session.replyAfterId) return "";
  return notchText(lastAssistant.content);
}

/** Blank session: the mic opened, nothing heard yet. */
export const NEW_SESSION: VoiceSession = { heard: "", replyAfterId: null, error: null };

export function deriveNotchStatus(session: VoiceSession | null, i: NotchInputs): NotchStatus {
  if (i.ask) return { ...i.ask, listening: i.listening };
  if (!session) return IDLE;
  if (session.error) return { state: "error", text: notchLine(session.error) };
  if (i.listening) return { state: "listening", text: notchLine(i.interim ?? "") };
  if (i.transcribing) return { state: "transcribing", text: "" };
  // The mic just closed and the transcript hasn't arrived yet.
  if (!session.heard) return { state: "transcribing", text: "" };
  const reply = replyFor(session, i.lastAssistant);
  const heard = `“${notchLine(session.heard, 120)}”`;
  if (i.speaking) return { state: "speaking", text: reply || heard };
  if (i.busy && i.work) {
    const { title, text, step, note } = i.work;
    // The answer as it is written, or the step the agent is on; until then the request itself.
    const doing = text || reply;
    return { state: "thinking", title, text: doing || heard, note: doing ? (text && note) || heard : note, step };
  }
  if (i.busy) return { state: "thinking", text: heard };
  if (i.failed) return { state: "error", text: notchLine(i.failed, 260), note: heard };
  if (!reply) return { state: "thinking", text: heard };
  if (i.lastAssistant?.failed) return { state: "error", text: reply, note: heard };
  return { state: "reply", text: reply };
}

/** Markdown to a few plain lines' worth of text. */
export function notchText(markdown: string, max = 260): string {
  let text = "";
  for (const line of markdown.replace(/```[\s\S]*?(?:```|$)/g, "\n").split("\n")) {
    const plain = notchLine(line, max);
    if (plain) text += (text ? (/[.!?:;,،؟]$/.test(text) ? " " : " · ") : "") + plain;
    if (text.length > max) return `${text.slice(0, max - 1).trimEnd()}…`;
  }
  return text;
}

/** Markdown to one short plain line: the first non-empty line, without formatting. */
export function notchLine(markdown: string, max = 160): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((l) => l.replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, "").replace(/[*_~]{1,3}/g, "").trim())
    .find((l) => l.length > 0) ?? "";
  const line = plain.replace(/\s+/g, " ");
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
