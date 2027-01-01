// What the agent is doing and what it wants to do, for the pill. Pure.

import { taskProgress, approvalSummary, progressLabel, type ApprovalKind, type ProgressLabel, type TaskProgress } from "@/lib/companion/buildRun";
import { hasHidden } from "@/lib/hiddenChars";
import { TASK_LIST_TOOL } from "@/lib/agent/taskList";
import type { AgentEvent, ToolCallState } from "@/types";

const asEvent = (call: ToolCallState) => ({ type: "tool_call", callId: call.callId, tool: call.tool, args: call.args }) as AgentEvent;

/** The step it is on, and how far it is through its own list of tasks. */
export function agentWork(calls: ToolCallState[] | undefined, writing: boolean): { label: ProgressLabel | null; tasks: TaskProgress | null } {
  const list = calls ?? [];
  const planned = list.findLast((c) => c.tool === TASK_LIST_TOOL);
  const tasks = planned ? taskProgress(asEvent(planned)) : null;
  const last = list.findLast((c) => c.tool !== TASK_LIST_TOOL);
  if (last && (last.status === "running" || last.status === "pending")) return { label: progressLabel(asEvent(last)), tasks };
  // Its own words are shown then.
  if (writing) return { label: null, tasks };
  return { label: { key: list.length ? "companion.build.step.next" : "companion.build.planning" }, tasks };
}

/** Longer than this, or on several lines, it has to be read in Marven itself. */
const DETAIL_MAX = 160;
const SHOWN_WHOLE: ReadonlySet<ApprovalKind> = new Set<ApprovalKind>(["command", "fetch", "git", "write"]);

export interface ApprovalAsk {
  id: string;
  kind: ApprovalKind;
  detail: string;
  /** `detail` says all there is to it, so it can be answered by voice or in the pill. */
  whole: boolean;
}

export function approvalAsk(call: ToolCallState): ApprovalAsk {
  if (call.browserApproval) return { id: call.callId, kind: "other", detail: call.browserApproval.host, whole: false };
  const { kind, detail } = approvalSummary({ type: "pending_approval", callId: call.callId, tool: call.tool, args: call.args, preview: call.preview } as Extract<AgentEvent, { type: "pending_approval" }>);
  return { id: call.callId, kind, detail, whole: isWhole(kind, detail, call.args) };
}

/** Whether `detail` alone says what a yes would do. A command in a folder inside the project needs that said too. */
export function isWhole(kind: ApprovalKind, detail: string, args?: Record<string, unknown>): boolean {
  const folder = typeof args?.cwd === "string" ? args.cwd.trim() : "";
  return SHOWN_WHOLE.has(kind) && !!detail.trim() && detail.length <= DETAIL_MAX && !hasHidden(detail) && (folder === "" || folder === ".");
}
