// lib/agent/thread.ts — pure helpers for the client-side agent message thread
// (used by hooks/useAgentStream). No Node or React imports: runs in the browser.

import type { AgentMessage, ImageAttachment, ToolCallState } from "@/types";
import { TASK_LIST_TOOL, lastTaskList, taskListText } from "./taskList";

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
        : withRecord(m, turnRecord(m.toolCalls)),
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

/** Room for the record of one turn, and for all of them together. */
const TURN_RECORD_CHARS = 4_000;
const ALL_RECORDS_CHARS = 20_000;
/** Text from a page or another service: untrusted, so it isn't carried into later turns. */
const OUTSIDE_TEXT = /^(?:browser_|fetch_url$|web_search$)|__/;

function callSubject(tc: ToolCallState): string {
  const a = tc.args ?? {};
  const value = a.path ?? a.command ?? a.query ?? a.url ?? a.message;
  const text = typeof value === "string" ? value : Object.keys(a).length ? JSON.stringify(a) : "";
  return text.replace(/\s+/g, " ").trim().slice(0, 200);
}

function callOutcome(tc: ToolCallState): string {
  if (tc.status === "rejected") return "the user said no";
  const output = (tc.output ?? "").trim();
  const commandFailed = tc.tool === "run_command" && /\[(?:exit code|killed):/.test(output.slice(-80));
  const failed = tc.status === "error" || commandFailed;
  if (OUTSIDE_TEXT.test(tc.tool) || !output) return failed ? "failed" : "done";
  // A command's result is at the end; a tool's own message is its first line.
  if (tc.tool === "run_command") return `${failed ? "failed" : "done"}, output ended: ${output.slice(-400)}`;
  if (failed || /^(?:write_file|apply_patch|delete_file|git_)/.test(tc.tool)) {
    return `${failed ? "failed: " : ""}${output.split("\n")[0].slice(0, 200)}`;
  }
  return "done";
}

/**
 * What the agent did in an earlier turn: every call with its target and how it
 * went. Without it, "continue" starts from a list of tool names.
 */
export function turnRecord(toolCalls: ToolCallState[] | undefined, limit = TURN_RECORD_CHARS): string {
  const lines = (toolCalls ?? [])
    .filter((tc) => tc.tool !== "__plan__" && tc.tool !== TASK_LIST_TOOL)
    .map(callRecord);
  // Every update sends the whole list, so only the last one says anything.
  const tasks = lastTaskList(toolCalls);
  return [stepsRecord(lines, limit), tasks?.length ? `[Your task list at the end of that turn:\n${taskListText(tasks)}]` : ""]
    .filter(Boolean)
    .join("\n");
}

/** One call in a record: its target and how it went. */
export function callRecord(tc: ToolCallState): string {
  return `- ${[tc.tool, callSubject(tc)].filter(Boolean).join(" ")}: ${callOutcome(tc)}`;
}

/** The record of a series of calls, one line each (see callRecord), cut to `limit` characters. */
export function stepsRecord(lines: string[], limit = TURN_RECORD_CHARS): string {
  if (lines.length === 0) return "";
  // The latest steps matter most: drop the oldest until it fits.
  let from = 0;
  let size = lines.reduce((n, l) => n + l.length + 1, 0);
  while (size > limit && from < lines.length - 1) size -= lines[from++].length + 1;
  const skipped = from > 0 ? `\n- (${from} earlier steps not listed)` : "";
  return `[Record of the tools you used in this turn. File contents are not included: read a file again before changing it.${skipped}\n${lines.slice(from).join("\n")}]`;
}

function withRecord(m: AgentMessage, record: string): string {
  return [m.content, record].filter((s) => s?.trim()).join("\n\n");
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
  const earlier = activeMessages.slice(0, Math.max(0, activeMessages.length - 2));
  // Newest turns first, so a long thread keeps the records that matter now.
  const records = new Map<AgentMessage, string>();
  let room = ALL_RECORDS_CHARS;
  for (const m of [...earlier].reverse()) {
    const record = m.role === "assistant" ? turnRecord(m.toolCalls, Math.min(TURN_RECORD_CHARS, Math.max(0, room))) : "";
    room -= record.length;
    if (record) records.set(m, room > 0 ? record : `[Used tools: ${m.toolCalls!.map((tc) => tc.tool).join(", ")}]`);
  }
  return earlier
    .map((m) => {
      const content = withRecord(m, records.get(m) ?? "");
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
