// lib/agent/claudeCodeAgent.ts — agent steps through the user's own Claude Code.
//
// Claude Code only decides the next step here. It runs with no tools of its own
// (see claudeCodeArgs), gets Marven's tools described in the system prompt, and
// answers with the calls it wants as marked text. The agent loop then runs them
// like any other model's: same approvals, same folder limits, same task list.

import { randomBytes } from "node:crypto";
import type { InternalMessage, ToolDefinition } from "@/types";
import { askClaudeCode } from "@/lib/claudeCode";
import type { ProviderStepResult, ProviderToolCall } from "./groq";
import type { OnText, OnUsage } from "./stepStream";

// Part of every marker. File contents, web pages and command output end up in
// the prompt and may be quoted in a reply: without knowing this, they can't
// pass for a tool call, a tool result or a message from the user.
const MARK = randomBytes(4).toString("hex");
const tag = (name: string) => `${name}_${MARK}`;
const CALL_OPEN = `<${tag("tool_call")}>`;
const CALL_CLOSE = `</${tag("tool_call")}>`;

const block = (name: string, content: string, attributes = "") => `<${tag(name)}${attributes}>\n${content}\n</${tag(name)}>`;
const callBlock = (tool: string, args: Record<string, unknown>) => block("tool_call", JSON.stringify({ name: tool, arguments: args }));

/** The agent's system prompt with Marven's tools and how to call them. */
export function claudeCodeSystemPrompt(system: string, tools: ToolDefinition[]): string {
  if (tools.length === 0) return system;
  const list = tools.map((t) => `### ${t.name}\n${t.description}\nArguments (JSON Schema): ${JSON.stringify(t.parameters)}`).join("\n\n");
  return `${system}

CALLING TOOLS:
Marven runs the tools below for you. They are the only tools you have. To call one, write a block exactly like this:
${CALL_OPEN}
{"name": "tool_name", "arguments": {"key": "value"}}
${CALL_CLOSE}
- The block holds one valid JSON object. Escape line breaks and quotes inside strings.
- To make several independent calls at once, write several blocks one after the other.
- End your reply right after the last block. Marven runs the calls and sends you the results in the next message. Never write a result yourself.
- A reply without such a block is your final answer to the user and ends the work.

TOOLS:

${list}`;
}

/** The conversation so far as one prompt: Claude Code takes one per run. */
export function claudeCodeAgentPrompt(messages: InternalMessage[]): string {
  const toolOf = new Map<string, string>();
  const turns = messages.flatMap((m): string[] => {
    switch (m.role) {
      case "system": return [];
      case "user": {
        const images = m.attachments?.length
          ? "\n[The user attached an image here. You can't see images when running through Claude Code in Marven: tell them so if it matters.]"
          : "";
        return [block("user", m.content + images)];
      }
      case "assistant": return m.content.trim() ? [block("assistant", m.content)] : [];
      case "assistant_tool_call":
        toolOf.set(m.callId, m.tool);
        return [callBlock(m.tool, m.args)];
      case "tool_result": return [block("tool_result", m.content, ` tool="${toolOf.get(m.callId) ?? "unknown"}"`)];
    }
  });
  return `This is the conversation so far, oldest first. "assistant" and "tool_call" blocks are your own earlier turns.\n\n${turns.join("\n\n")}\n\nWrite your next turn: either the tool call blocks you want to make, or your final answer as plain text without any surrounding tag.`;
}

/** Reads the calls out of a reply. Null when it's a plain answer. */
export function parseClaudeCodeCalls(reply: string, cutOff = false): ProviderToolCall[] | null {
  const calls: ProviderToolCall[] = [];
  let at = reply.indexOf(CALL_OPEN);
  while (at >= 0) {
    const start = at + CALL_OPEN.length;
    const close = reply.indexOf(CALL_CLOSE, start);
    const body = reply.slice(start, close < 0 ? undefined : close).trim();
    const call: ProviderToolCall = { callId: `claudecode-${randomBytes(6).toString("hex")}`, tool: "", args: {} };
    try {
      const parsed = JSON.parse(body) as { name?: unknown; arguments?: unknown };
      if (typeof parsed?.name === "string") call.tool = parsed.name;
      const args = parsed?.arguments ?? {};
      if (typeof args === "object" && !Array.isArray(args)) call.args = args as Record<string, unknown>;
      else call.malformedError = "arguments decoded to a non-object";
    } catch (err) {
      call.tool = body.match(/"name"\s*:\s*"([\w-]+)"/)?.[1] ?? "";
      call.malformedError = err instanceof Error ? err.message : "the call was not valid JSON";
    }
    if (close < 0 && cutOff) call.cutOff = true;
    if (!call.tool) call.tool = "unknown";
    calls.push(call);
    if (close < 0) break;
    // Only calls that follow each other directly. Text in between means the
    // model went on without waiting, perhaps making up the result.
    const next = reply.indexOf(CALL_OPEN, close);
    at = next >= 0 && !reply.slice(close + CALL_CLOSE.length, next).trim() ? next : -1;
  }
  return calls.length ? calls : null;
}

/** Passes reply text on as it's written, up to the first tool call. */
export function textBeforeCalls(onText: OnText): OnText {
  let pending = "";
  let inCall = false;
  return (delta) => {
    if (inCall) return;
    pending += delta;
    const at = pending.indexOf(CALL_OPEN);
    if (at >= 0) {
      inCall = true;
      if (at > 0) onText(pending.slice(0, at));
      return;
    }
    // Hold back an ending that may turn out to be the start of the marker.
    let hold = Math.min(pending.length, CALL_OPEN.length - 1);
    while (hold > 0 && !CALL_OPEN.startsWith(pending.slice(-hold))) hold--;
    const ready = pending.slice(0, pending.length - hold);
    pending = pending.slice(pending.length - hold);
    if (ready) onText(ready);
  };
}

export async function claudeCodeAgentStep(
  messages: InternalMessage[],
  tools: ToolDefinition[],
  model: string,
  /** Stop: ends the Claude Code process. */
  signal?: AbortSignal,
  onText?: OnText,
  onUsage?: OnUsage,
): Promise<ProviderStepResult> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  let reply = "";
  const show = onText && textBeforeCalls(onText);
  const { usage, stopReason } = await askClaudeCode({
    model,
    systemPrompt: claudeCodeSystemPrompt(system, tools),
    prompt: claudeCodeAgentPrompt(messages),
    signal,
    onText: (delta) => {
      reply += delta;
      show?.(delta);
    },
  });
  signal?.throwIfAborted();
  if (usage) {
    onUsage?.({
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      ...(usage.cacheReadTokens ? { cacheReadTokens: usage.cacheReadTokens } : {}),
      ...(usage.cacheWriteTokens ? { cacheWriteTokens: usage.cacheWriteTokens } : {}),
    });
  }

  const calls = tools.length > 0 ? parseClaudeCodeCalls(reply, stopReason === "max_tokens") : null;
  if (!calls) return { type: "text", content: reply.trim() };
  return calls.length === 1 ? { type: "tool_call", ...calls[0] } : { type: "tool_calls", calls };
}
