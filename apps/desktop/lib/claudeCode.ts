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
// It can't change files or run commands: its own tools are off, no session is
// saved, and none of the user's settings, hooks or MCP servers are loaded. In
// Agent mode it's shown Marven's tools, but only to choose from: Marven runs
// them, with its own approvals.

import { spawn, execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { HistoryMessage } from "@/types";
import { providerStream, type StreamUsage } from "@/lib/chatStream";
import { sanitizedChildEnv } from "@/lib/agent/sanitizedEnv";
import { serveTools, TOOL_PREFIX, type ClaudeCodeTool } from "@/lib/claudeCodeTools";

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

/** A tool Claude asked for. Its input is null when it wasn't valid JSON. */
export interface ClaudeCodeCall {
  id: string;
  name: string;
  input: Record<string, unknown> | null;
}

export type ClaudeCodeEvent =
  | { kind: "init"; tools: string[] }
  | { kind: "calls"; calls: ClaudeCodeCall[] }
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

  if (obj.type === "system" && obj.subtype === "init") {
    return { kind: "init", tools: Array.isArray(obj.tools) ? obj.tools.map(String) : [] };
  }

  if (obj.type === "assistant") {
    const content = (obj.message as { content?: unknown } | undefined)?.content;
    const calls = (Array.isArray(content) ? content : [])
      .filter((b) => b?.type === "tool_use")
      .map((b): ClaudeCodeCall => {
        const valid = b.input && typeof b.input === "object" && !("__unparsedToolInput" in b.input);
        return { id: String(b.id), name: String(b.name), input: valid ? b.input : null };
      });
    return calls.length > 0 ? { kind: "calls", calls } : { kind: "other" };
  }

  if (obj.type === "result") {
    const u = obj.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined;
    const cacheReadTokens = u?.cache_read_input_tokens ?? 0;
    const cacheWriteTokens = u?.cache_creation_input_tokens ?? 0;
    const input = (u?.input_tokens ?? 0) + cacheReadTokens + cacheWriteTokens;
    const output = u?.output_tokens ?? 0;
    const usage = input || output ? { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, cacheReadTokens, cacheWriteTokens } : null;
    // Stopping after one turn is how a run ends when Claude asks for a tool.
    const isError = obj.subtype !== "error_max_turns" && (obj.is_error === true || (typeof obj.subtype === "string" && obj.subtype.startsWith("error")));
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
  calls: ClaudeCodeCall[];
}

/** How long Claude Code gets to fetch Marven's tools. Usually well under a second. */
const TOOL_LIST_TIMEOUT_MS = 15_000;
const NO_TOOLS_MESSAGE = "Claude Code couldn't load Marven's tools. Try again, or update it (`claude update`).";

/**
 * One run of Claude Code: a system prompt and a prompt in, text and the tools
 * Claude asked for out. Nothing is run here: that's up to the caller. Stopping
 * it is not an error.
 */
export async function askClaudeCode({ model, systemPrompt, prompt, tools = [], signal = new AbortController().signal, onText }: {
  model: string;
  systemPrompt: string;
  /** Several parts let Claude's cache reuse the ones it has already read. */
  prompt: string | string[];
  tools?: ClaudeCodeTool[];
  signal?: AbortSignal;
  onText: (text: string) => void;
}): Promise<ClaudeCodeReply> {
  // A private, empty folder: no project files or CLAUDE.md, and the system
  // prompt never appears in the process list.
  const dir = await mkdtemp(path.join(tmpdir(), "marven-claude-code-"));
  const toolServer = tools.length > 0 ? await serveTools(tools) : null;
  try {
    const systemPromptFile = path.join(dir, "system-prompt.txt");
    await writeFile(systemPromptFile, systemPrompt, { encoding: "utf8", mode: 0o600 });
    const args = claudeCodeArgs(model, systemPromptFile);
    let input = prompt as string;
    if (typeof prompt !== "string") {
      args.push("--input-format", "stream-json");
      input = JSON.stringify({ type: "user", message: { role: "user", content: prompt.map((text) => ({ type: "text", text })) } }) + "\n";
    }
    if (toolServer) {
      const configFile = path.join(dir, "tools.json");
      await writeFile(configFile, toolServer.config, { encoding: "utf8", mode: 0o600 });
      // One turn: stop when Claude asks for a tool. Low effort: its thinking
      // isn't kept between steps, and at the default it spends minutes drafting
      // whole files in it, again and again.
      args.push("--mcp-config", configFile, "--max-turns", "1", "--effort", "low");
    }
    return await runClaudeCode(args, input, dir, onText, signal, toolServer?.listed);
  } finally {
    toolServer?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function withoutProxy(env: NodeJS.ProcessEnv): Record<string, string> {
  const hosts = [env.NO_PROXY ?? env.no_proxy, "127.0.0.1"].filter(Boolean).join(",");
  return { NO_PROXY: hosts, no_proxy: hosts };
}

function runClaudeCode(
  args: string[],
  prompt: string,
  cwd: string,
  emit: (text: string) => void,
  signal: AbortSignal,
  /** Settles once Claude Code has the tools: asked sooner, Claude would answer without them. */
  toolsListed?: Promise<void>,
): Promise<ClaudeCodeReply> {
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_COMMAND, args, {
      cwd,
      // The tool list is on this computer, so it mustn't go through a proxy.
      env: sanitizedChildEnv(toolsListed ? { MCP_CONNECTION_NONBLOCKING: "0", ...withoutProxy(process.env) } : {}),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let buffer = "";
    let stderr = "";
    let result: Extract<ClaudeCodeEvent, { kind: "result" }> | null = null;
    const calls: ClaudeCodeCall[] = [];
    let settled = false;
    let toolTimer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(toolTimer);
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill();
      finish(() => resolve({ usage: null, calls: [] }));
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });

    const failWithoutTools = () => {
      child.kill();
      finish(() => reject(new Error(NO_TOOLS_MESSAGE)));
    };

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      const ev = parseClaudeCodeLine(line);
      if (ev.kind === "text") emit(ev.text);
      else if (ev.kind === "calls") calls.push(...ev.calls);
      else if (ev.kind === "result") result = ev;
      else if (ev.kind === "init" && toolsListed && !ev.tools.some((t) => t.startsWith(TOOL_PREFIX))) failWithoutTools();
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
      if (r && !r.isError) return finish(() => resolve({ usage: r.usage, stopReason: r.stopReason, calls }));
      const raw = r?.message || stderr.trim() || `Claude Code exited with code ${code}.`;
      finish(() => reject(new Error(describeClaudeCodeError(raw))));
    });

    child.stdin.on("error", () => {}); // the process may exit before reading it all
    if (!toolsListed) return void child.stdin.end(prompt);
    toolTimer = setTimeout(failWithoutTools, TOOL_LIST_TIMEOUT_MS);
    void toolsListed.then(() => {
      clearTimeout(toolTimer);
      if (!settled) child.stdin.end(prompt);
    });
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
