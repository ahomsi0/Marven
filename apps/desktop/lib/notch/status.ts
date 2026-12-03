// What the notch indicator shows while a voice request runs with Marven's
// window out of sight. Pure functions; hooks/useNotchStatus.ts feeds them.

export type NotchState = "idle" | "listening" | "transcribing" | "thinking" | "speaking" | "reply" | "error";

export interface NotchStatus {
  state: NotchState;
  /** One line: what Marven heard, the reply, or the error. Empty when there's nothing to say. */
  text: string;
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
  lastAssistant: { id: string; content: string } | null;
}

export function replyFor(session: VoiceSession, lastAssistant: NotchInputs["lastAssistant"]): string {
  if (!session.heard || !lastAssistant || lastAssistant.id === session.replyAfterId) return "";
  return notchLine(lastAssistant.content);
}

/** Blank session: the mic opened, nothing heard yet. */
export const NEW_SESSION: VoiceSession = { heard: "", replyAfterId: null, error: null };

export function deriveNotchStatus(session: VoiceSession | null, i: NotchInputs): NotchStatus {
  if (!session) return IDLE;
  if (session.error) return { state: "error", text: notchLine(session.error) };
  if (i.listening) return { state: "listening", text: "" };
  if (i.transcribing) return { state: "transcribing", text: "" };
  // The mic just closed and the transcript hasn't arrived yet.
  if (!session.heard) return { state: "transcribing", text: "" };
  const reply = replyFor(session, i.lastAssistant);
  if (i.speaking) return { state: "speaking", text: reply || notchLine(session.heard) };
  if (i.busy || !reply) return { state: "thinking", text: notchLine(session.heard) };
  return { state: "reply", text: reply };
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
