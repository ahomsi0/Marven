// lib/agent/thread.ts — pure helpers for the client-side agent message thread
// (used by hooks/useAgentStream). No Node or React imports: runs in the browser.

import type { AgentMessage, ImageAttachment } from "@/types";

export const SUMMARIZE_THRESHOLD = 30; // auto-summarize when thread exceeds this many messages
export const KEEP_RECENT = 10; // always keep this many recent messages uncompressed

/**
 * Split a thread (already including the new user + empty assistant turn) into
 * the part to summarize and the recent window to keep, or null when it's
 * short enough to send as-is. Works only on the thread it's given, so a caller
 * that truncated the thread (message edit) can't get removed turns back.
 */
/** About 15k tokens of text: past this, older turns are summarized. */
export const SUMMARIZE_CHAR_LIMIT = 60_000;

/**
 * The rows sent to /api/agent/summarize for the messages being condensed. An
 * earlier summary is kept (labelled) so a second condensation folds it in
 * rather than losing everything it covered.
 */
export function summarizeInput(oldMessages: AgentMessage[]): Array<{ role: "user" | "assistant"; content: string }> {
  return oldMessages
    .map((m) => ({
      role: m.role,
      content: m.isSummary
        ? `[Summary of the conversation before this point]\n${m.content}`
        : m.content || (m.toolCalls?.length ? `[Used tools: ${m.toolCalls.map((tc) => tc.tool).join(", ")}]` : ""),
    }))
    .filter((m) => m.content);
}

export function condenseWindow(
  threadWithTurn: AgentMessage[],
): { oldMessages: AgentMessage[]; recentMessages: AgentMessage[] } | null {
  // Condense on length (many turns) or on size (a few huge turns, which the
  // message count alone never caught).
  const chars = threadWithTurn.reduce((n, m) => n + (m.content?.length ?? 0), 0);
  const tooLong = threadWithTurn.length > SUMMARIZE_THRESHOLD;
  const tooBig = chars > SUMMARIZE_CHAR_LIMIT && threadWithTurn.length > KEEP_RECENT;
  if (!tooLong && !tooBig) return null;
  return {
    oldMessages: threadWithTurn.slice(0, threadWithTurn.length - KEEP_RECENT),
    recentMessages: threadWithTurn.slice(threadWithTurn.length - KEEP_RECENT),
  };
}

export interface WireHistoryRow {
  role: "user" | "assistant";
  content: string;
  attachments?: ImageAttachment[];
}

/**
 * History sent to /api/agent/stream. Excludes the trailing user + assistant
 * pair of the current turn — the stream route appends the prompt itself.
 */
export function buildWireHistory(activeMessages: AgentMessage[]): WireHistoryRow[] {
  return activeMessages
    .slice(0, Math.max(0, activeMessages.length - 2))
    .map((m) => {
      const content =
        m.role === "assistant"
          ? (m.content || (m.toolCalls?.length
            ? `[Used tools: ${m.toolCalls.map((tc) => tc.tool).join(", ")}]`
            : ""))
          : (m.content || "");
      const row: WireHistoryRow = { role: m.role, content };
      if (m.role === "user" && m.attachments?.length) {
        row.attachments = m.attachments;
      }
      return row;
    })
    .filter(
      (m) =>
        m.content.trim().length > 0
        || (m.role === "user" && (m.attachments?.length ?? 0) > 0),
    );
}

export const SWITCH_CANCEL_NOTE =
  "Cancelled — you switched to another conversation while this was running.";

/**
 * Mark every tool call still in flight as ended, with a short note, so an
 * interrupted run never stays "running" (or waiting on an approval that no
 * longer exists) forever — including after it is saved and reloaded.
 * Plan approvals are client-side and still valid, so they're left alone.
 * Returns the same array when nothing needed changing.
 */
export function cancelInFlightToolCalls(messages: AgentMessage[], note: string): AgentMessage[] {
  let changed = false;
  const next = messages.map((m) => {
    if (!m.toolCalls?.length) return m;
    let msgChanged = false;
    const toolCalls = m.toolCalls.map((tc) => {
      const inFlight =
        tc.status === "running" ||
        tc.status === "pending" ||
        (tc.status === "awaiting_approval" && tc.tool !== "__plan__");
      if (!inFlight) return tc;
      msgChanged = true;
      const partial = tc.output ?? tc.liveOutput ?? "";
      return {
        ...tc,
        status: "error" as const,
        output: partial ? `${partial.replace(/\s+$/, "")}\n\n${note}` : note,
      };
    });
    if (!msgChanged) return m;
    changed = true;
    return { ...m, toolCalls };
  });
  return changed ? next : messages;
}
