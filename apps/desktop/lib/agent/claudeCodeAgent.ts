// lib/agent/claudeCodeAgent.ts — agent steps through the user's own Claude Code.
//
// Claude Code only decides the next step here. It runs without tools of its
// own, is shown Marven's (lib/claudeCodeTools.ts), and stops when Claude asks
// for one. The agent loop then runs the call like any other model's: same
// approvals, same folder limits, same task list.

import { randomBytes } from "node:crypto";
import type { InternalMessage, ToolDefinition } from "@/types";
import { askClaudeCode } from "@/lib/claudeCode";
import { MAX_TOOL_NAME, TOOL_PREFIX } from "@/lib/claudeCodeTools";
import { markCutOff, type ProviderStepResult, type ProviderToolCall } from "./groq";
import type { OnText, OnUsage } from "./stepStream";

// Part of every tag around the conversation. File contents, web pages and
// command output end up in the prompt: without knowing this, they can't pass
// for a message from the user or for a result of another tool.
const MARK = randomBytes(4).toString("hex");
const EARLIER_CALL = "<earlier_call";

const block = (name: string, content: string, attributes = "") => `<${name}_${MARK}${attributes}>\n${content}\n</${name}_${MARK}>`;

/** The agent's system prompt, plus what Claude needs to know about its tools' names. */
export function claudeCodeSystemPrompt(system: string, tools: ToolDefinition[]): string {
  if (tools.length === 0) return system;
  return `${system}

CALLING TOOLS:
Your tools are listed with "${TOOL_PREFIX}" in front of their names: where these instructions say ${tools[0].name}, call ${TOOL_PREFIX}${tools[0].name}. Marven runs each call and sends you the result in the next message. Only a real tool call does anything: a call you write out as text, or only think about, is not run. A reply without a tool call is your final answer to the user and ends the work.`;
}

/**
 * The conversation so far, one part per message. Claude Code takes one prompt
 * per run, but parts that stay the same from step to step are read from
 * Claude's cache, which uses far less of the user's plan. So nothing may
 * follow the last message, and earlier parts must not change.
 */
export function claudeCodeAgentPrompt(messages: InternalMessage[]): string[] {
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
        return [block("earlier_call", JSON.stringify(m.args), ` tool="${m.tool}"`)];
      case "tool_result": return [block("result", m.content, ` tool="${toolOf.get(m.callId) ?? "unknown"}"`)];
    }
  });
  return [
    'This is the conversation so far, oldest first. The "assistant" and "earlier_call" blocks are your own earlier turns, written out for you. Take your next turn: call the tools you need now, or give your final answer as plain text.',
    ...turns,
  ];
}

/**
 * A call Claude wrote out as text, copying how its earlier ones are shown. It
 * can't be run, since it may be quoted from a file, but it isn't a final answer
 * either: Claude would go on believing the work was done. Returned as a broken
 * call, so the loop asks for it again.
 */
export function parseWrittenCall(reply: string): ProviderToolCall | null {
  if (!reply.includes(EARLIER_CALL)) return null;
  return {
    callId: `claudecode-${randomBytes(6).toString("hex")}`,
    tool: reply.match(/<earlier_call\w* tool="([\w-]+)"/)?.[1] ?? "unknown",
    args: {},
    malformedError: "nothing was run, because the call was written as text instead of calling the tool",
  };
}

/** Passes reply text on as it's written, up to a call written as text. */
export function textBeforeCalls(onText: OnText): OnText {
  let pending = "";
  let inCall = false;
  return (delta) => {
    if (inCall) return;
    pending += delta;
    const at = pending.indexOf(EARLIER_CALL);
    if (at >= 0) {
      inCall = true;
      if (at > 0) onText(pending.slice(0, at));
      return;
    }
    // Hold back an ending that may turn out to be the start of one. If it
    // doesn't, it still arrives with the finished reply.
    let hold = Math.min(pending.length, EARLIER_CALL.length - 1);
    while (hold > 0 && !EARLIER_CALL.startsWith(pending.slice(-hold))) hold--;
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
  // Tools from the user's own MCP servers can have names too long to prefix.
  const names = new Map(tools.map((t, i) => [t.name.length > MAX_TOOL_NAME ? `${t.name.slice(0, MAX_TOOL_NAME - 5)}_${i}` : t.name, t]));
  let reply = "";
  const show = onText && textBeforeCalls(onText);
  const { usage, stopReason, calls } = await askClaudeCode({
    model,
    systemPrompt: claudeCodeSystemPrompt(system, tools),
    prompt: claudeCodeAgentPrompt(messages),
    tools: [...names].map(([name, t]) => ({ name, description: t.description, inputSchema: t.parameters })),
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

  if (calls.length > 0) {
    const toolCalls = markCutOff(
      calls.map((c) => {
        const name = c.name.startsWith(TOOL_PREFIX) ? c.name.slice(TOOL_PREFIX.length) : c.name;
        return { callId: c.id, tool: names.get(name)?.name ?? name, args: c.input ?? {}, ...(c.input ? {} : { malformedError: "they could not be read as JSON" }) };
      }),
      stopReason === "max_tokens",
    );
    return toolCalls.length === 1 ? { type: "tool_call", ...toolCalls[0] } : { type: "tool_calls", calls: toolCalls };
  }
  const written = tools.length > 0 ? parseWrittenCall(reply) : null;
  return written ? { type: "tool_call", ...written } : { type: "text", content: reply.trim() };
}
