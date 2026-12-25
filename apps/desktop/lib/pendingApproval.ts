import type { ToolCallState } from "@/types";

/** The call a running agent is waiting for the user to answer. (A plan ends its run, so it doesn't hold one up.) */
export function waitingCall(messages: { role: string; toolCalls?: ToolCallState[] }[], running: boolean): ToolCallState | undefined {
  const last = messages[messages.length - 1];
  return running && last?.role === "assistant" ? last.toolCalls?.find((c) => c.status === "awaiting_approval" && c.tool !== "__plan__") : undefined;
}

/** "write_file src/a.ts", "run_command npm test": what is waiting, in a few words. */
export function callSummary(call: ToolCallState): string {
  return `${call.tool} ${String(call.args?.command ?? call.args?.path ?? call.browserApproval?.host ?? "")}`.trim();
}
