// The agent's task list: the `update_tasks` tool sends the whole list each
// time, and both sides read it from that call. The loop repeats it to the model
// once older steps are folded away, and the conversation shows it above the
// message box. No Node or React imports: runs in the browser too.

import type { AgentMessage } from "@/types";

export const TASK_LIST_TOOL = "update_tasks";

export type AgentTaskStatus = "pending" | "in_progress" | "done";

export interface AgentTask {
  title: string;
  status: AgentTaskStatus;
}

const MAX_TASKS = 40;
const MAX_TITLE_CHARS = 200;

// Models drift from the names they were given.
const STATUS_WORDS: Record<string, AgentTaskStatus> = {
  done: "done", completed: "done", complete: "done", finished: "done",
  in_progress: "in_progress", active: "in_progress", current: "in_progress", doing: "in_progress",
};

function parseTask(item: unknown): AgentTask | null {
  const row = typeof item === "string" ? { title: item } : item;
  if (!row || typeof row !== "object") return null;
  const { title: rawTitle, status: rawStatus } = row as { title?: unknown; status?: unknown };
  const title = typeof rawTitle === "string" ? rawTitle.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS) : "";
  if (!title) return null;
  const word = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  return { title, status: STATUS_WORDS[word] ?? "pending" };
}

/** The list in an `update_tasks` call, or null when it holds none. An empty list clears the old one. */
export function parseTaskList(args: Record<string, unknown> | null | undefined): AgentTask[] | null {
  let raw: unknown = args?.tasks;
  // Some models send the array as a JSON string.
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw)) return null;
  const tasks = raw.map(parseTask).filter((t): t is AgentTask => t !== null);
  if (raw.length > 0 && tasks.length === 0) return null;
  return tasks.slice(0, MAX_TASKS);
}

/** The list as the model reads it back. */
export function taskListText(tasks: AgentTask[]): string {
  return tasks.map((t) => `- [${t.status}] ${t.title}`).join("\n");
}

/** What `update_tasks` answers. */
export function taskListResult(args: Record<string, unknown>): string {
  const tasks = parseTaskList(args);
  if (!tasks) {
    return 'The task list was not changed: "tasks" must be a list of {"title": "...", "status": "pending" | "in_progress" | "done"}.';
  }
  if (tasks.length === 0) return "Task list cleared.";
  const done = tasks.filter((t) => t.status === "done").length;
  if (done === tasks.length) return `Task list updated: all ${done} done.`;
  const next = tasks.find((t) => t.status === "in_progress") ?? tasks.find((t) => t.status === "pending");
  return `Task list updated: ${done} of ${tasks.length} done. Next: ${next?.title}`;
}

/** The list a turn's calls left behind, or null when the turn never sent one. */
export function lastTaskList(toolCalls: AgentMessage["toolCalls"]): AgentTask[] | null {
  for (const call of [...(toolCalls ?? [])].reverse()) {
    const tasks = call.tool === TASK_LIST_TOOL ? parseTaskList(call.args) : null;
    if (tasks) return tasks;
  }
  return null;
}

/**
 * The list to show with a conversation: the latest turn's. While a new turn is
 * running, or if it was cut off before it gave an answer, an unfinished list
 * from the turn before stays, so "continue" doesn't make it vanish. After an
 * answer it's out of date. Turns that did nothing (say, stopped at once by a
 * used-up limit) don't count as the turn before.
 */
export function visibleTaskList(messages: AgentMessage[], running: boolean): AgentTask[] | null {
  const turns: AgentMessage[][] = [[]];
  for (const m of messages) {
    if (m.role === "user") turns.push([]);
    else turns[turns.length - 1].push(m);
  }
  const listIn = (turn: AgentMessage[]) => lastTaskList(turn.flatMap((m) => m.toolCalls ?? []));
  const turn = turns.pop()!;
  const current = listIn(turn);
  if (current) return current.length > 0 ? current : null;
  if (!running && turn.some((m) => m.content.trim())) return null;
  const before = turns.reverse().find((t) => t.some((m) => m.content.trim() || m.toolCalls?.length));
  const previous = before ? listIn(before) : null;
  return previous?.some((t) => t.status !== "done") ? previous : null;
}
