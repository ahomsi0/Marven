// lib/claudeCode.ts — server-side only. Runs the user's own Claude Code, for
// chat and for agent steps (lib/agent/claudeCodeAgent.ts).
//
// Marven runs the user's installed, unmodified `claude` command in
// non-interactive mode (`claude -p`). Claude Code does the sign-in and the
// requests itself, so it uses whatever account the user signed in to it with
// (their Claude subscription, or their own key). Marven never reads, stores or
// forwards those credentials. It also strips the API keys Marven itself put in
// the environment (sanitizedChildEnv), so Claude Code doesn't silently use the
// key from Marven's Anthropic settings instead of the user's own sign-in.
//
// It only ever writes text: no tools are enabled, no session is saved, and no
// settings, hooks or MCP servers are loaded, so Claude Code itself can't change
// files or run commands. In Agent mode Marven does that, with its own approvals.

import { spawn, execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { HistoryMessage } from "@/types";
import { providerStream, type StreamUsage } from "@/lib/chatStream";
import { sanitizedChildEnv } from "@/lib/agent/sanitizedEnv";

export const DEFAULT_MODEL = "sonnet";

// Claude Code's own aliases: each resolves to the newest model of that family
// the user's account can use, so this list never goes stale.
export const CLAUDE_CODE_MODELS = [
  { name: "sonnet", size: 0 },
  { name: "opus", size: 0 },
  { name: "haiku", size: 0 },
];

const SYSTEM_PROMPT =
  "You are Marven, a sophisticated AI assistant. You are intelligent, precise, and occasionally witty. You give complete but concise answers. You address the user by name when known. Never say you're just an AI — you are Marven.";

/**
 * The command Marven runs. Electron's PATH is fixed at startup, so a bare name
 * finds Homebrew, npm and native installs (on Windows it finds claude.exe from
 * the native installer; an npm `claude.cmd` shim can't be run without a shell).
 */
export const CLAUDE_COMMAND = "claude";

/** Arguments for one turn. The prompt goes in on stdin, the system prompt in a file. */
export function claudeCodeArgs(model: string, systemPromptFile: string): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--model", model || DEFAULT_MODEL,
    "--system-prompt-file", systemPromptFile,
    // No tools: Claude Code can't touch files or run commands.
    "--tools", "",
    // Don't load the user's settings, hooks or MCP servers, and don't save the session.
    "--setting-sources", "",
    "--strict-mcp-config",
    "--no-session-persistence",
  ];
}

/**
 * Claude Code takes one prompt per run, so earlier turns go in as a transcript.
 * A single user message is sent as is. Image attachments are not sent.
 */
export function buildClaudeCodePrompt(messages: HistoryMessage[]): string {
  const turns = messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.content?.trim());
  if (turns.length === 0) return "";
  const last = turns[turns.length - 1];
  if (turns.length === 1) return last.content;
  const earlier = turns
    .slice(0, -1)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
    .join("\n\n");
  return (
    `<conversation_so_far>\n${earlier}\n</conversation_so_far>\n\n` +
    `Reply to the user's latest message:\n\n${last.content}`
  );
}

/** Token counts for one run. prompt_tokens includes the cached parts. */
export type ClaudeCodeUsage = StreamUsage & { cacheReadTokens?: number; cacheWriteTokens?: number };

export type ClaudeCodeEvent =
  | { kind: "text"; text: string }
  | { kind: "result"; isError: boolean; message: string; usage: ClaudeCodeUsage | null; stopReason?: string }
  | { kind: "other" };

/** Parse one line of `--output-format stream-json`. */
export function parseClaudeCodeLine(line: string): ClaudeCodeEvent {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line);
  } catch {
    return { kind: "other" };
  }
  if (!obj || typeof obj !== "object") return { kind: "other" };

  if (obj.type === "stream_event") {
    const event = obj.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
    if (event?.type === "content_block_delta" && event.delta?.type === "text_delta" && typeof event.delta.text === "string") {
      return { kind: "text", text: event.delta.text };
    }
    return { kind: "other" };
  }

  if (obj.type === "result") {
    const u = obj.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined;
    const cacheReadTokens = u?.cache_read_input_tokens ?? 0;
    const cacheWriteTokens = u?.cache_creation_input_tokens ?? 0;
    const input = (u?.input_tokens ?? 0) + cacheReadTokens + cacheWriteTokens;
    const output = u?.output_tokens ?? 0;
    const usage = input || output ? { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, cacheReadTokens, cacheWriteTokens } : null;
    const isError = obj.is_error === true || (typeof obj.subtype === "string" && obj.subtype.startsWith("error"));
    const message = typeof obj.result === "string" ? obj.result : "";
    return { kind: "result", isError, message, usage, ...(typeof obj.stop_reason === "string" ? { stopReason: obj.stop_reason } : {}) };
  }

  return { kind: "other" };
}

/** Turn Claude Code's own error text into advice the user can act on. */
export function describeClaudeCodeError(message: string): string {
  const m = message.toLowerCase();
  if (/oauth|log ?in|logged out|not authenticated|authenticat|invalid api key|\/login/.test(m)) {
    return "Claude Code isn't signed in. Open a terminal, run `claude`, and sign in, then try again.";
  }
  if (/unknown option/.test(m)) {
    return "Your Claude Code is too old for Marven. Update it (`claude update`) and try again.";
  }
  if (/usage limit|rate limit|limit reached|5-hour|weekly limit/.test(m)) {
    return `Claude Code hit your plan's usage limit: ${message}`;
  }
  return message || "Claude Code stopped without a reply.";
}

export const NOT_INSTALLED_MESSAGE =
  "Claude Code isn't installed, or Marven can't find the `claude` command. Install Claude Code and sign in to it, then try again.";

/** Streams one chat reply from the user's own Claude Code. */
export function streamClaudeCode(
  messages: HistoryMessage[],
  model: string,
  systemPrompt?: string,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  return providerStream({ provider: "Claude Code", model, signal }, async (emit, signal) => {
    const prompt = buildClaudeCodePrompt(messages);
    if (!prompt) throw new Error("Nothing to send.");

    const { usage } = await askClaudeCode({ model, systemPrompt: systemPrompt ?? SYSTEM_PROMPT, prompt, signal, onText: emit });
    return usage && { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens, total_tokens: usage.total_tokens };
  });
}

export interface ClaudeCodeReply {
  usage: ClaudeCodeUsage | null;
  /** Why the reply ended, e.g. "end_turn" or "max_tokens". */
  stopReason?: string;
}

/** One run of Claude Code: a system prompt and a prompt in, text out. Stopping it is not an error. */
export async function askClaudeCode({ model, systemPrompt, prompt, signal, onText }: {
  model: string;
  systemPrompt: string;
  prompt: string;
  signal?: AbortSignal;
  onText: (text: string) => void;
}): Promise<ClaudeCodeReply> {
  // A private, empty folder: no project files or CLAUDE.md, and the system
  // prompt never appears in the process list.
  const dir = await mkdtemp(path.join(tmpdir(), "marven-claude-code-"));
  try {
    const systemPromptFile = path.join(dir, "system-prompt.txt");
    await writeFile(systemPromptFile, systemPrompt, { encoding: "utf8", mode: 0o600 });
    return await runClaudeCode(claudeCodeArgs(model, systemPromptFile), prompt, dir, onText, signal ?? new AbortController().signal);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function runClaudeCode(
  args: string[],
  prompt: string,
  cwd: string,
  emit: (text: string) => void,
  signal: AbortSignal,
): Promise<ClaudeCodeReply> {
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_COMMAND, args, {
      cwd,
      env: sanitizedChildEnv(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let buffer = "";
    let stderr = "";
    let result: Extract<ClaudeCodeEvent, { kind: "result" }> | null = null;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill();
      finish(() => resolve({ usage: null }));
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      const ev = parseClaudeCodeLine(line);
      if (ev.kind === "text") emit(ev.text);
      else if (ev.kind === "result") result = ev;
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        handleLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 8_000) stderr += chunk;
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      finish(() => reject(new Error(err.code === "ENOENT" ? NOT_INSTALLED_MESSAGE : err.message)));
    });
    child.on("close", (code) => {
      handleLine(buffer);
      const r = result as Extract<ClaudeCodeEvent, { kind: "result" }> | null;
      if (r && !r.isError) return finish(() => resolve({ usage: r.usage, stopReason: r.stopReason }));
      const raw = r?.message || stderr.trim() || `Claude Code exited with code ${code}.`;
      finish(() => reject(new Error(describeClaudeCodeError(raw))));
    });

    child.stdin.on("error", () => {}); // the process may exit before reading it all
    child.stdin.end(prompt);
  });
}

export interface ClaudeCodeStatus {
  installed: boolean;
  loggedIn: boolean;
  error?: string;
}

/** Parse `claude auth status` output. Only the sign-in state is kept, never the account details. */
export function parseAuthStatus(stdout: string): ClaudeCodeStatus {
  try {
    const obj = JSON.parse(stdout) as { loggedIn?: unknown };
    return { installed: true, loggedIn: obj.loggedIn === true };
  } catch {
    return { installed: true, loggedIn: false, error: "Couldn't read Claude Code's sign-in status." };
  }
}

/** Is Claude Code installed, and signed in? */
export function claudeCodeStatus(timeoutMs = 10_000): Promise<ClaudeCodeStatus> {
  return new Promise((resolve) => {
    execFile(
      CLAUDE_COMMAND,
      ["auth", "status"],
      { env: sanitizedChildEnv(), timeout: timeoutMs, windowsHide: true, encoding: "utf8" },
      (err, stdout) => {
        const code = (err as NodeJS.ErrnoException | null)?.code;
        if (code === "ENOENT") return resolve({ installed: false, loggedIn: false, error: NOT_INSTALLED_MESSAGE });
        // `auth status` exits non-zero when signed out but still prints the JSON.
        if (stdout && stdout.trim().startsWith("{")) return resolve(parseAuthStatus(stdout));
        resolve({ installed: true, loggedIn: false, error: err ? err.message : "Couldn't check Claude Code's sign-in." });
      },
    );
  });
}
