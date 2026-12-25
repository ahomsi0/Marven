import { exec, execFile, spawn } from "child_process";
import { promisify } from "util";
import net from "net";
import fs from "fs/promises";
import path from "path";
import type { ToolDefinition } from "@/types";
import { appendScopedMemory, type MemoryContext, type MemoryScope } from "@/lib/memoryClient";
import { formatRememberToolResult } from "@/lib/memoryEvents";
import { gitFailed, runGit } from "./git";
import { RedirectNotFollowedError, safeFetch } from "@/lib/ssrfGuard";
import { assertRealpathInsideWorkspace } from "@/lib/workspacePaths";
import { sanitizedChildEnv } from "./sanitizedEnv";
import { untrustedBlock } from "./untrusted";
import { searchText } from "@/lib/textSearch";
import { isLongRunningServerCommand, killProcessTree, registerAgentProcess } from "./agentProcesses";
import { shellInvocation } from "@/lib/shellInvocation";
import { TASK_LIST_TOOL, taskListResult } from "./taskList";
import { PATCH_EDITS_INVALID, parsePatchEdits, planApplyPatch, unescapeModelString } from "./applyPatch";

const GIT_MUTATION_TOOLS = new Set(["git_commit", "git_branch", "git_checkout"]);
export function isGitMutation(toolName: string): boolean {
  return GIT_MUTATION_TOOLS.has(toolName);
}

export { unescapeModelString };

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "list_files",
    description: "List files and directories in the workspace or a subdirectory.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path within workspace. Defaults to root." },
      },
      required: [],
    },
  },
  {
    name: "read_file",
    description: "Read a file in the workspace. Returns the whole file when it fits in one result (about 8,000 characters); otherwise returns the first part followed by a note saying which lines were shown and the startLine to pass to read the next part. Use startLine/endLine (1-based, inclusive) to read a specific range. write_file can only replace an existing file that you have read whole in a single call; for partial changes use apply_patch.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path to the file." },
        startLine: { type: "number", description: "Optional first line to return (1-based). Defaults to 1." },
        endLine: { type: "number", description: "Optional last line to return (1-based, inclusive). Defaults to the end of the file." },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Write or overwrite a file. Creates parent directories if needed. PREFER apply_patch for small/medium edits to existing files — it's faster, cheaper, and safer than re-sending the whole file.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path to the file." },
        content: { type: "string", description: "Full file contents to write." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "apply_patch",
    description: "Apply surgical search-and-replace edits to an EXISTING file. Strongly preferred over write_file for small/medium changes — it only sends the snippets that change, not the whole file. Each edit's 'search' text must match exactly (whitespace-sensitive) and must be unique within the file. If a snippet appears more than once, include enough surrounding context to make it unique. To delete code, set 'replace' to an empty string. Edits apply in order.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path to the file. The file must already exist." },
        edits: {
          type: "array",
          description: "Ordered list of search/replace edits.",
          items: {
            type: "object",
            properties: {
              search:  { type: "string", description: "Exact text to find in the file. Whitespace-sensitive. Must be unique (use surrounding context if not)." },
              replace: { type: "string", description: "Text to substitute. Empty string to delete." },
            },
            required: ["search", "replace"],
          },
        },
      },
      required: ["path", "edits"],
    },
  },
  {
    name: "run_command",
    description: "Run a shell command inside the workspace. Use for npm install, git, tests, builds, etc. Commands run with a 30-second timeout and return their output. Dev-server commands (npm run dev, npm start, next dev, vite, python -m http.server, rails s, etc.) are automatically run in the background and return the local URL instead.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run." },
        cwd: { type: "string", description: "Optional relative subdirectory to run in." },
      },
      required: ["command"],
    },
  },
  {
    name: "search_files",
    description: "Search for a string across workspace source files.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "String to search for." },
        path: { type: "string", description: "Optional subdirectory to scope the search." },
      },
      required: ["query"],
    },
  },
  {
    name: "web_search",
    description: "Search the web for information using DuckDuckGo. Returns abstracts and top related results.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "The search query." },
      },
      required: ["query"],
    },
  },
  {
    name: "fetch_url",
    description: "Fetch the content of a URL and return it as plain text (HTML stripped). Useful for reading documentation, GitHub files, or API responses.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "The URL to fetch." },
      },
      required: ["url"],
    },
  },
  {
    name: "remember",
    description: "Save information to persistent memory for future sessions. Use scope='global' for durable user preferences, scope='project' for repo-specific context, and scope='conversation' for task-local notes. If scope is omitted, default is project when a workspace exists, otherwise global.",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "The information to save to memory." },
        scope: { type: "string", description: "Optional memory scope: global, project, or conversation." },
      },
      required: ["content"],
    },
  },
  {
    name: TASK_LIST_TOOL,
    description: "Show the user your task list for a job with three or more steps, and keep it current. Send the WHOLE list every time: it replaces the last one. Call it once before starting, then each time a task is finished or the plan changes. Skip it for small jobs.",
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          description: "Every task, in order. Exactly one is in_progress while you work.",
          items: {
            type: "object",
            properties: {
              title: { type: "string", description: "What this task does, in a few words." },
              status: { type: "string", description: "pending, in_progress or done." },
            },
            required: ["title", "status"],
          },
        },
      },
      required: ["tasks"],
    },
  },
  {
    name: "git_status",
    description: "Show the working tree status of the current workspace (porcelain v1 format).",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "git_diff",
    description: "Show unstaged changes. If `path` is provided, diff only that file.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Optional file path relative to workspace root" },
      },
      required: [],
    },
  },
  {
    name: "git_log",
    description: "Show the last 10 commits as a one-line summary.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "git_commit",
    description: "Stage all changes and create a commit with the given message. Requires user approval.",
    parameters: {
      type: "object",
      properties: {
        message: { type: "string", description: "The commit message" },
      },
      required: ["message"],
    },
  },
  {
    name: "git_branch",
    description: "Create a new branch (if create=true) or switch to an existing one. Requires user approval.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The branch name" },
        create: { type: "boolean", description: "If true, create the branch before switching" },
      },
      required: ["name"],
    },
  },
  {
    name: "git_checkout",
    description: "Restore a file from HEAD or switch to a branch. Requires user approval.",
    parameters: {
      type: "object",
      properties: {
        target: { type: "string", description: "A branch name or file path" },
      },
      required: ["target"],
    },
  },
  {
    name: "search_codebase",
    description:
      "Semantic search across the workspace. Returns code chunks ranked by meaning, not just keywords. Use this BEFORE search_files when looking for concepts, patterns, or 'where do we do X' questions.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language search query." },
        limit: {
          type: "number",
          description: "Number of chunks to return. Default 8, max 20.",
        },
      },
      required: ["query"],
    },
  },
];

// Defense-in-depth only — the real safety boundary is the human approval gate
// in loop.ts (every run_command is gated). These patterns short-circuit
// obviously-catastrophic commands so they never even reach the approval prompt.
const BLOCKED = [
  /\bsudo\b/,
  /\bmkfs\b/,
  /\bdd\s+if=/,
  // writing to a raw disk device (but NOT /dev/null, /dev/stdout, etc.)
  />\s*\/dev\/(?:[sh]d[a-z]|disk\d|rdisk\d|nvme)/,
  // classic fork bomb :(){ :|:& };:
  /:\s*\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
  // pipe a fetched script straight into a shell (curl … | sh)
  /\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash)\b/,
  // rm with a recursive flag pointed at a filesystem-root-level target
  // (/, /*, ~, $HOME) — catches -rf, -fr, -r -f, --recursive, etc.
  /\brm\s+(?:-\S+\s+)*-\S*r\S*\s+(?:-\S+\s+)*(?:\/\*?|~|\$HOME)(?:\s|$)/,
];

/** The memory scope a remember call writes to (the loop asks before "global"). */
export function rememberScope(args: Record<string, unknown>, workspaceRoot: string): MemoryScope {
  const requested = typeof args.scope === "string" ? args.scope.trim() : undefined;
  return requested === "global" || requested === "project" || requested === "conversation"
    ? requested
    : workspaceRoot ? "project" : "global";
}

/**
 * Whether a path looks like a file holding secrets (keys, credentials, env
 * files). Used to keep git_commit from committing them by accident.
 */
export function looksLikeSecretFile(file: string): boolean {
  const base = file.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (/^\.env(\..+)?$/.test(base) && !/\.(example|sample|template|dist)$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg)$/.test(base)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(base)) return true;
  if (/^(credentials|secrets?)(\.(json|ya?ml|toml|txt))?$/.test(base)) return true;
  if (base === ".npmrc" || base === ".pypirc" || base === ".netrc" || base === ".htpasswd") return true;
  return false;
}

/** Most of a web response the agent reads; the text sent to the model is cut far shorter. */
const FETCH_BODY_CAP_BYTES = 2 * 1024 * 1024;

/**
 * Reads at most `maxBytes` of a response body, then cancels the rest, so a
 * huge or endless response can't fill memory.
 */
export async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - size;
    chunks.push(value.byteLength > room ? value.subarray(0, room) : value);
    size += Math.min(value.byteLength, room);
    if (size >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function formatWebSearchResult(data: {
  AbstractText?: string;
  AbstractURL?: string;
  RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: unknown[] }>;
}): string {
  const lines: string[] = [];
  if (data.AbstractText) {
    lines.push(data.AbstractText);
    if (data.AbstractURL) lines.push(`Source: ${data.AbstractURL}`);
    lines.push("");
  }
  const topics = (data.RelatedTopics ?? [])
    .filter((t) => t.Text && !t.Topics)
    .slice(0, 5);
  if (topics.length > 0) {
    lines.push("Related:");
    for (const t of topics) {
      lines.push(`- ${t.Text}${t.FirstURL ? ` (${t.FirstURL})` : ""}`);
    }
  }
  return lines.join("\n").trim() || "No results found.";
}

export function assertSafePath(workspaceRoot: string, relPath: string): string {
  // Normalize the root before comparing. On Windows, path.resolve("/tmp", ...)
  // yields a drive-qualified path while the raw test/config value may remain
  // slash-prefixed; comparing those two forms incorrectly rejects safe paths.
  const normalizedRoot = path.resolve(workspaceRoot);
  const resolved = path.resolve(normalizedRoot, relPath);
  if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
    throw new Error(`Path "${relPath}" escapes the workspace`);
  }
  // Re-check after resolving symlinks so a symlink inside the workspace can't
  // redirect a lexically-safe path outside it.
  assertRealpathInsideWorkspace(normalizedRoot, resolved);
  return resolved;
}

const FIND_IGNORED = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  ".turbo",
  ".cache",
  "coverage",
  ".worktrees",
  ".vercel",
]);

/**
 * Search the workspace (up to two levels deep) for files whose basename
 * exactly matches `basename`. Used by the write_file phantom-directory guard
 * to suggest real paths when the model invents a non-existent parent folder.
 */
async function findFilesByBasename(
  workspaceRoot: string,
  basename: string,
  maxResults: number,
): Promise<string[]> {
  const matches: string[] = [];

  async function scan(dir: string, depth: number): Promise<void> {
    if (matches.length >= maxResults || depth > 2) return;
    let entries: import("fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxResults) return;
      if (FIND_IGNORED.has(entry.name) || entry.name.startsWith(".")) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await scan(abs, depth + 1);
      } else if (entry.name === basename) {
        matches.push(path.relative(workspaceRoot, abs));
      }
    }
  }

  await scan(workspaceRoot, 0);
  return matches;
}

/**
 * Upper bound on one read_file result, note included. The loop passes
 * read_file results through uncut up to this size, so nothing is cut twice.
 */
export const READ_FILE_OUTPUT_CAP = 8_000;
// Room kept for the note that ends a partial read.
const READ_NOTE_RESERVE = 400;

function lineArg(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
}

/**
 * What read_file returns for `content`: the whole file when it fits and no
 * range was asked for, else whole lines from the requested range up to the
 * cap, ending with a note on what was shown and how to read on. `complete`
 * is true only when the model got the entire file in this one result.
 */
export function readFileWindow(
  content: string,
  startLine?: unknown,
  endLine?: unknown,
): { text: string; complete: boolean } {
  const lines = content.split("\n");
  // A trailing newline ends the last line; it doesn't start another.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const total = content === "" ? 0 : lines.length;
  const from = lineArg(startLine) ?? 1;
  const to = Math.min(lineArg(endLine) ?? total, total);

  if (from === 1 && to === total && content.length <= READ_FILE_OUTPUT_CAP) {
    return { text: content, complete: true };
  }
  if (from > total) {
    return { text: `read_file: startLine ${from} is past the end of the file (${total} lines).`, complete: false };
  }
  if (to < from) {
    return { text: `read_file: endLine ${to} is before startLine ${from}.`, complete: false };
  }

  const budget = READ_FILE_OUTPUT_CAP - READ_NOTE_RESERVE;
  let text = "";
  let last = from - 1;
  for (let n = from; n <= to; n++) {
    const piece = (n === from ? "" : "\n") + lines[n - 1];
    if (text.length + piece.length > budget) break;
    text += piece;
    last = n;
  }

  const partHint = "This is only part of the file: change it with apply_patch, not write_file.";
  let note: string;
  if (last < from) {
    // One line longer than a whole result (minified code, data blobs).
    text = lines[from - 1].slice(0, budget);
    note = `[truncated: line ${from} of ${total} is longer than ${budget} characters; only its start is shown and read_file can't show the rest. Use search_files to look inside it.${from < total ? ` To read on, call read_file again with startLine: ${from + 1}.` : ""} ${partHint}]`;
  } else if (last < to) {
    note = `[truncated: showing lines ${from}-${last} of ${total}. To read the next part, call read_file again with the same path and startLine: ${last + 1}. ${partHint}]`;
  } else {
    const more = last < total ? `To read on, call read_file again with startLine: ${last + 1}.` : "End of file.";
    note = `[showing lines ${from}-${last} of ${total}. ${more} ${partHint}]`;
  }
  return { text: `${text}\n\n${note}`, complete: false };
}

function findFreePort(start: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(start, () => {
      const addr = server.address() as net.AddressInfo;
      server.close(() => resolve(addr.port));
    });
    server.on("error", () => {
      findFreePort(start + 1).then(resolve, reject);
    });
  });
}

function waitForFirstPort(ports: number[], timeoutMs: number): Promise<number | null> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    let resolved = false;
    function attempt() {
      if (resolved) return;
      if (Date.now() >= deadline) { resolve(null); return; }
      let pending = ports.length;
      for (const port of ports) {
        const sock = net.createConnection({ port, host: "127.0.0.1" });
        sock.once("connect", () => {
          if (!resolved) { resolved = true; sock.destroy(); resolve(port); }
          else sock.destroy();
        });
        sock.once("error", () => {
          sock.destroy();
          if (--pending === 0) setTimeout(attempt, 250);
        });
      }
    }
    attempt();
  });
}

function waitForPort(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    function attempt() {
      const sock = net.createConnection({ port, host: "127.0.0.1" });
      sock.once("connect", () => { sock.destroy(); resolve(true); });
      sock.once("error", () => {
        sock.destroy();
        if (Date.now() < deadline) setTimeout(attempt, 200);
        else resolve(false);
      });
    }
    attempt();
  });
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port, host: "127.0.0.1" });
    const finish = (open: boolean) => { sock.destroy(); resolve(open); };
    sock.once("connect", () => finish(true));
    sock.once("error", () => finish(false));
    setTimeout(() => finish(false), 250);
  });
}

async function snapshotOpenPorts(ports: number[]): Promise<Set<number>> {
  const results = await Promise.all(ports.map(async (p) => ({ p, open: await isPortOpen(p) })));
  return new Set(results.filter((r) => r.open).map((r) => r.p));
}

const COMMAND_HEAD_LIMIT = 3000;
const COMMAND_TAIL_LIMIT = 5000;
// After the shell exits, wait this long for 'close' (pipes drained). If a
// background grandchild that escaped the process group still holds the pipes,
// 'close' never comes — resolve anyway instead of hanging the agent.
const EXIT_CLOSE_GRACE_MS = 500;
// After a timeout kill, never wait longer than this for exit/close.
const KILL_SETTLE_MS = 3000;

/** @internal exported for tests */
export async function streamShellCommand(
  command: string,
  cwd: string,
  onChunk: (chunk: string) => void,
  timeoutMs = 30_000,
  /** Kills the command when it aborts (Stop). */
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve("[stopped before it started]");
      return;
    }
    // The start and the end of the output; the middle of a long one is dropped
    // as it comes, so a chatty command can't grow memory without bound.
    let head = "";
    let tail = "";
    let dropped = 0;
    let killed = false;
    let stoppedByUser = false;
    let settled = false;
    let exitCode: number | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const { shell, args, options } = shellInvocation(command);
    // detached → own process group (Unix), so a timeout can kill the shell
    // AND everything it spawned. We still wait for it; it isn't unref'd.
    const child = spawn(shell, args, {
      ...options,
      cwd,
      windowsHide: true,
      env: sanitizedChildEnv(),
      detached: process.platform !== "win32",
    });
    registerAgentProcess(child);

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      // Stop listening to pipes a stray grandchild may still hold open.
      child.stdout?.destroy();
      child.stderr?.destroy();
      signal?.removeEventListener("abort", onAbort);
      const suffix = stoppedByUser
        ? "\n[killed: stopped by the user]"
        : killed
        ? `\n[killed: timed out after ${timeoutMs}ms]`
        : code === 0 ? "" : `\n[exit code: ${code}]`;
      const middle = dropped > 0 ? `\n[… ${dropped} characters left out …]\n` : "";
      resolve(head + middle + tail + suffix);
    };

    const kill = () => {
      if (killed || settled) return;
      killed = true;
      killProcessTree(child, "SIGKILL");
      graceTimer = setTimeout(() => finish(exitCode), KILL_SETTLE_MS);
    };
    const timer = setTimeout(kill, timeoutMs);
    const onAbort = () => {
      stoppedByUser = true;
      kill();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const handle = (buf: Buffer) => {
      const chunk = buf.toString("utf8");
      const room = COMMAND_HEAD_LIMIT - head.length;
      head += chunk.slice(0, room);
      tail += chunk.slice(room);
      if (tail.length > COMMAND_TAIL_LIMIT) {
        dropped += tail.length - COMMAND_TAIL_LIMIT;
        tail = tail.slice(-COMMAND_TAIL_LIMIT);
      }
      onChunk(chunk);
    };
    child.stdout?.on("data", handle);
    child.stderr?.on("data", handle);

    child.on("exit", (code) => {
      exitCode = code;
      if (graceTimer) clearTimeout(graceTimer);
      graceTimer = setTimeout(() => finish(code), EXIT_CLOSE_GRACE_MS);
    });

    child.on("close", (code) => finish(code ?? exitCode));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve(`Command failed to start: ${err.message}`);
    });
  });
}

/**
 * Why write_file would refuse this write, or null if it may go ahead. The
 * executor runs it before writing, and the loop runs it before asking the
 * user, so nobody approves a write that is then refused. `content` is the
 * already-unescaped text to write.
 */
export async function writeFileRefusal(
  workspaceRoot: string,
  abs: string,
  displayPath: string,
  content: string,
  recentReads?: Set<string>,
): Promise<string | null> {
  const parentDir = path.dirname(abs);
  // Phantom-directory guard: if the parent directory doesn't exist AND a
  // file with the same basename already lives somewhere in the workspace,
  // refuse the write and suggest the real location. Catches the common
  // weak-model failure of writing `public/style.css` when only `style.css`
  // exists at the root.
  if (parentDir !== workspaceRoot) {
    let parentExists = true;
    try {
      await fs.stat(parentDir);
    } catch {
      parentExists = false;
    }
    if (!parentExists) {
      const basename = path.basename(abs);
      const matches = await findFilesByBasename(workspaceRoot, basename, 5);
      if (matches.length > 0) {
        const rel = path.relative(workspaceRoot, parentDir);
        const list = matches.map((m) => `- ${m}`).join("\n");
        return `write_file refused: directory "${rel}/" does not exist in the workspace, but a file named "${basename}" already exists here:\n${list}\nDid you mean one of those paths? Re-call write_file with the correct path.`;
      }
    }
  }

  // Determine if the target file already exists and grab its size for
  // the read-before-write + size-shrink guards.
  let existingSize: number | null = null;
  try {
    const st = await fs.stat(abs);
    if (st.isFile()) existingSize = st.size;
  } catch {
    existingSize = null;
  }

  // Guards only apply when the file already exists AND we have read-set
  // tracking enabled (i.e. running inside the agent loop). In tests and
  // CLI usage where recentReads is undefined we leave behavior unchanged.
  if (existingSize !== null && recentReads) {
    const wasRead = recentReads.has(abs);

    // Read-before-write guard — the model is about to overwrite content
    // it hasn't seen in full this session (never read, or only part of
    // it). Refuse and point it at apply_patch or a full read.
    if (!wasRead) {
      return `write_file refused: "${displayPath}" already exists (${existingSize} bytes) but you have NOT read the whole file with read_file in this conversation, so rewriting it would erase content you haven't seen. To change part of it, use apply_patch. To replace it entirely, call read_file("${displayPath}") with no startLine/endLine first and check the result isn't truncated; if the file is too large for one read, use apply_patch instead.`;
    }

    // Size-shrink sanity guard — even after a read, if the model is
    // dumping back <30% of what it read, that's almost certainly an
    // accidental wipe. Refuse and ask for the full content.
    // Compare byte-to-byte: content.length counts UTF-16 code units, so
    // multibyte files (CJK, Arabic, emoji) would otherwise trip a false
    // positive on identical-content rewrites.
    const SHRINK_THRESHOLD = 0.3;
    const newContentBytes = Buffer.byteLength(content, "utf8");
    if (
      existingSize >= 500 &&
      newContentBytes < existingSize * SHRINK_THRESHOLD
    ) {
      return `write_file refused: new content is ${newContentBytes} bytes but the existing "${displayPath}" is ${existingSize} bytes — that's a ${Math.round((1 - newContentBytes / existingSize) * 100)}% reduction. This usually means you forgot to include the existing content. Re-call write_file with the FULL file (existing content + your additions/changes). If you genuinely intend to shrink the file, delete it first or rewrite it explicitly.`;
    }
  }
  return null;
}

export interface ToolRunOptions {
  /**
   * Let fetch_url follow redirects to other hosts. Off by default: the loop
   * approves (or exempts, for loopback) only the host the model asked for,
   * so a redirect elsewhere could carry data out unapproved. The loop turns
   * it on in the "trusted" profile.
   */
  followCrossHostRedirects?: boolean;
  /** Stop: kills a running command. */
  signal?: AbortSignal;
}

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  workspaceRoot: string,
  onProgress?: (chunk: string) => void,
  /**
   * Set of absolute paths the agent has read in the current loop run.
   * Populated by the `read_file` case and consulted by the `write_file` case
   * to enforce read-before-write on existing files and guard against
   * catastrophic shrink-overwrites. Optional — when omitted, guards are skipped
   * (preserves existing test/CLI behavior).
   */
  recentReads?: Set<string>,
  memoryContext?: MemoryContext,
  options: ToolRunOptions = {},
): Promise<string> {
  switch (name) {
    case "list_files": {
      const rel = (args.path as string | undefined) ?? ".";
      const resolved = assertSafePath(workspaceRoot, rel);
      const stat = await fs.stat(resolved).catch(() => null);
      const dir = stat?.isFile() ? path.dirname(resolved) : resolved;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      return (
        entries
          .map((e) => `${e.isDirectory() ? "[dir]" : "[file]"} ${e.name}`)
          .join("\n") || "(empty directory)"
      );
    }

    case "read_file": {
      const abs = assertSafePath(workspaceRoot, args.path as string);
      const content = await fs.readFile(abs, "utf-8");
      const { text, complete } = readFileWindow(content, args.startLine, args.endLine);
      // Record only a read that showed the whole file: write_file may then
      // replace it. A partial read must not unlock a rewrite, or writing back
      // what was shown would silently delete the rest.
      if (complete) recentReads?.add(abs);
      return text;
    }

    case "write_file": {
      const abs = assertSafePath(workspaceRoot, args.path as string);
      const parentDir = path.dirname(abs);
      // Unescape literal \n / \t / \r the way the file expects them (only when
      // the payload has no real newlines — see unescapeModelString).
      const content = unescapeModelString(args.content as string);
      const refusal = await writeFileRefusal(workspaceRoot, abs, String(args.path), content, recentReads);
      if (refusal) return refusal;

      await fs.mkdir(parentDir, { recursive: true });
      // Re-check symlinks right before writing (the awaits above leave a
      // window for a link to appear): writeFile follows a symlink at `abs`,
      // even a dangling one, so it must not point outside the workspace.
      assertRealpathInsideWorkspace(path.resolve(workspaceRoot), abs);
      await fs.writeFile(abs, content, "utf-8");
      // The model has the whole new file in its own call, so it may rewrite
      // it later without reading it back.
      recentReads?.add(abs);
      return `Written: ${args.path}`;
    }

    case "apply_patch": {
      const abs = assertSafePath(workspaceRoot, args.path as string);
      // Unescapes literal \n / \t / \r the same way write_file does.
      const edits = parsePatchEdits(args.edits);
      if (!edits) return PATCH_EDITS_INVALID;

      // Validate before touching disk — bail with a clear message rather
      // than half-applying.
      let original: string;
      try {
        original = await fs.readFile(abs, "utf-8");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return `apply_patch failed: could not read ${args.path}. ${msg}`;
      }

      const plan = planApplyPatch(original, edits, String(args.path));
      if (!plan.ok) return plan.error;
      const { content: next, summaries } = plan;

      if (next === original) {
        return `apply_patch ok — no net change (all edits were no-ops).`;
      }

      assertRealpathInsideWorkspace(path.resolve(workspaceRoot), abs);
      await fs.writeFile(abs, next, "utf-8");
      return `apply_patch ok — ${edits.length} edit(s) applied to ${args.path}\n${summaries.join("\n")}`;
    }

    case "run_command": {
      const cmd = args.command as string;
      for (const pattern of BLOCKED) {
        if (pattern.test(cmd)) {
          return `Blocked: command matches unsafe pattern "${pattern.source}"`;
        }
      }
      const cwd = args.cwd
        ? assertSafePath(workspaceRoot, args.cwd as string)
        : workspaceRoot;

      // Detect clear long-running dev servers — run them in the background
      // and return the URL. Everything else runs normally (with a timeout)
      // so its output reaches the model.
      const explicitPort = cmd.match(/\b(3\d{3}|4\d{3}|5\d{3}|8\d{3}|9\d{3})\b/);
      if (isLongRunningServerCommand(cmd)) {
        // Snapshot which ports are ALREADY open (Marven itself runs on 3000 in dev,
        // and other services may be running) — so we only pick a NEW port that
        // appears after we spawn the child.
        const COMMON_PORTS = [3000, 3001, 5173, 4200, 8080, 8000, 4000, 4321, 4173];
        const portsToWatch = explicitPort ? [parseInt(explicitPort[1])] : COMMON_PORTS;
        const alreadyOpen = explicitPort ? new Set<number>() : await snapshotOpenPorts(portsToWatch);

        // Pipe stdio so we can read the URL the server prints. Detached + unref
        // means the child survives this request handler returning. Pick a shell
        // that actually exists on the host (sh on Unix, cmd.exe on Windows) —
        // hardcoding "sh" used to silently fail on Windows so npm start never
        // ran and the user got an empty localhost page.
        const { shell, args: shellArgs, options } = shellInvocation(cmd);
        const child = spawn(shell, shellArgs, {
        ...options,
        cwd,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: sanitizedChildEnv(),
      });
        child.unref();
        // Tracked so the whole server tree can be killed when the app quits.
        registerAgentProcess(child);

        const urlFromOutput = new Promise<string | null>((resolve) => {
          const matcher = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::(\d+))?(?:\/\S*)?/i;
          // After detection ends we must KEEP draining the pipes (a stalled
          // dev server blocks once its stdout buffer fills) — but detach the
          // matching handler and unref the streams so a long-lived server
          // doesn't hold the event loop open forever.
          let settled = false;
          const handle = (buf: Buffer) => {
            const m = buf.toString().match(matcher);
            if (m) finish(m[0].replace("0.0.0.0", "localhost").replace(/\/$/, ""));
          };
          const finish = (value: string | null) => {
            if (settled) return;
            settled = true;
            for (const stream of [child.stdout, child.stderr]) {
              if (!stream) continue;
              stream.off("data", handle);
              stream.on("data", () => {});
              (stream as unknown as { unref?: () => void }).unref?.();
            }
            resolve(value);
          };
          child.stdout?.on("data", handle);
          child.stderr?.on("data", handle);
          setTimeout(() => finish(null), 20_000);
        });

        const newPort = (async () => {
          const deadline = Date.now() + 20_000;
          while (Date.now() < deadline) {
            for (const p of portsToWatch) {
              if (alreadyOpen.has(p)) continue;
              if (await isPortOpen(p)) return p;
            }
            await new Promise((r) => setTimeout(r, 400));
          }
          return null;
        })();

        const winner = await Promise.race([
          urlFromOutput.then((u) => (u ? { kind: "url" as const, value: u } : null)),
          newPort.then((p) => (p ? { kind: "port" as const, value: p } : null)),
        ]);

        let resolvedUrl: string | null = null;
        if (winner?.kind === "url") resolvedUrl = winner.value;
        else if (winner?.kind === "port") resolvedUrl = `http://localhost:${winner.value}`;
        // Race-loser fallbacks — wait a beat more on whichever didn't win.
        if (!resolvedUrl) {
          const p = await newPort;
          if (p) resolvedUrl = `http://localhost:${p}`;
        }
        if (!resolvedUrl) {
          const u = await urlFromOutput;
          if (u) resolvedUrl = u;
        }

        if (resolvedUrl) {
          return `SERVER READY at ${resolvedUrl}\n\nTell the user the URL is ${resolvedUrl}. Format it as a clickable link.\n\nLive URL: ${resolvedUrl}`;
        }
        return `SERVER LAUNCHING but no URL detected within 20s. Tell the user the server is starting in the background — they can try http://localhost:3000 or http://localhost:5173 once it's ready.`;
      }

      const output = await streamShellCommand(cmd, cwd, (chunk) => onProgress?.(chunk), undefined, options.signal);
      return output || "(no output)";
    }

    case "search_files": {
      const query = args.query as string;
      const searchPath = args.path
        ? assertSafePath(workspaceRoot, args.path as string)
        : workspaceRoot;

      if (typeof query !== "string" || !query) return "Search failed: query is required.";
      // Every text file, skipping dependency and build folders (lib/textSearch.ts).
      // Pure Node, so it also works on Windows, which has no grep.
      const { matches, truncated } = await searchText(searchPath, query, { caseSensitive: true, maxMatches: 200 });
      if (matches.length === 0) return "No matches found";
      const lines = matches.map((m) => `./${m.path}:${m.line}:${m.text.length > 300 ? m.text.slice(0, 300) + "…" : m.text}`);
      if (truncated) lines.push("[More matches not shown: narrow the query or pass a path.]");
      return lines.join("\n");
    }

    case "web_search": {
      const query = args.query as string;
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
      try {
        if (!query.trim()) {
          return "Search failed: query must not be empty.";
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        const data = JSON.parse(await readBodyCapped(res, FETCH_BODY_CAP_BYTES)) as {
          AbstractText?: string;
          AbstractURL?: string;
          RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: unknown[] }>;
        };
        return untrustedBlock(`web search: ${query}`, formatWebSearchResult(data));
      } catch (err) {
        return `Search failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    case "fetch_url": {
      const url = args.url as string;
      try {
        if (!/^https?:\/\//i.test(url)) {
          return `Fetch failed: only http:// and https:// URLs are supported.`;
        }
        // SSRF guard: loopback (the user's own dev server) is intentionally
        // allowed, but private LAN, link-local/cloud-metadata, and reserved
        // ranges are blocked — including across redirects — so injected content
        // can't turn this into an internal-network pivot. See lib/ssrfGuard.ts.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        const res = await safeFetch(url, { signal: controller.signal }, {
          // Same-host redirects (http→https, /old → /new) are still followed.
          allowRedirect: options.followCrossHostRedirects
            ? undefined
            : (to, from) => to.hostname.toLowerCase() === from.hostname.toLowerCase(),
        });
        clearTimeout(timer);
        if (!res.ok) return `Error ${res.status}: ${res.statusText}`;
        const text = await readBodyCapped(res, FETCH_BODY_CAP_BYTES);
        const stripped = text
          .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
          .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        return untrustedBlock(
          url,
          stripped.length > 8_000 ? stripped.slice(0, 8_000) + "\n[truncated]" : stripped,
        );
      } catch (err) {
        if (err instanceof RedirectNotFollowedError) {
          return `Not followed: ${url} redirects to ${err.location}, which is on a different host. If you need that page, call fetch_url on ${err.location} directly (it may need the user's approval).`;
        }
        return `Fetch failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    case TASK_LIST_TOOL:
      return taskListResult(args);

    case "remember": {
      const content = args.content as string;
      try {
        const scope = rememberScope(args, workspaceRoot);
        const entry = appendScopedMemory(content, scope, {
          workspaceRoot,
          conversationId: memoryContext?.conversationId,
        });
        // The id lets the client offer Undo (see parseRememberToolResult).
        return formatRememberToolResult(scope, entry?.id);
      } catch (err) {
        return `Remember failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    case "git_status":
      return runGit(["status", "--porcelain=v1"], workspaceRoot);

    case "git_diff": {
      const path = (args.path as string | undefined)?.trim();
      return runGit(path ? ["diff", "--", path] : ["diff"], workspaceRoot);
    }

    case "git_log":
      return runGit(["log", "--oneline", "-10"], workspaceRoot);

    case "git_commit": {
      const message = (args.message as string | undefined)?.trim();
      if (!message) return "git_commit failed: message is required.";
      // From the top of the repository: the open folder can be a subfolder of
      // it, `add -A` stages everything, and git lists paths from the top.
      const repoRoot = await runGit(["rev-parse", "--show-toplevel"], workspaceRoot);
      if (gitFailed(repoRoot)) return repoRoot;
      const addOut = await runGit(["add", "-A"], repoRoot);
      if (gitFailed(addOut)) return addOut;
      // `add -A` would also pick up new files nobody meant to commit, such as
      // a .env with keys. Leave out newly added files that look like secrets
      // (already-tracked files are the user's call and stay staged).
      const newSecrets = async (): Promise<string[] | null> => {
        // --no-renames: a file renamed to .env counts as a new .env.
        const added = await runGit(["diff", "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z"], repoRoot);
        return gitFailed(added) ? null : added.split("\0").filter((f) => f && looksLikeSecretFile(f));
      };
      const leftOut = await newSecrets();
      if (leftOut?.length) await runGit(["--literal-pathspecs", "reset", "-q", "--", ...leftOut], repoRoot);
      // Look again rather than trust the reset: a secret can't be uncommitted
      // once it has been pushed.
      const remaining = leftOut?.length ? await newSecrets() : leftOut;
      if (!leftOut || !remaining || remaining.length > 0) {
        const which = remaining?.length ? `: ${remaining.join(", ")}` : "";
        return `git_commit stopped, nothing was committed: couldn't make sure files that look like secrets are left out${which}. Ask the user to check what is staged and commit it themselves.`;
      }
      const staged = await runGit(["diff", "--cached", "--name-only"], repoRoot);
      const commitOut = await runGit(["commit", "-m", message], repoRoot);
      const notes: string[] = [];
      if (!gitFailed(staged) && staged.trim()) notes.push(`Committed files:\n${staged.trim()}`);
      if (leftOut.length > 0) {
        notes.push(`Left out because they look like secrets (commit them yourself if you mean to): ${leftOut.join(", ")}`);
      }
      return notes.length > 0 ? `${commitOut}\n\n${notes.join("\n\n")}` : commitOut;
    }

    case "git_branch": {
      const branchName = (args.name as string | undefined)?.trim();
      if (!branchName) return "git_branch failed: name is required.";
      // Model-controlled refs are passed as argv values — reject anything
      // git could misparse as an option (--pathspec-from-file=...) or an
      // invalid ref, rather than letting it through.
      if (branchName.startsWith("-") || /\s/.test(branchName) || branchName.includes("..")) {
        return `git_branch failed: invalid branch name "${branchName}".`;
      }
      const create = args.create === true;
      return runGit(create ? ["checkout", "-b", branchName] : ["checkout", branchName], workspaceRoot);
    }

    case "git_checkout": {
      const target = (args.target as string | undefined)?.trim();
      if (!target) return "git_checkout failed: target is required.";
      if (target.startsWith("-") || /\s/.test(target)) {
        return `git_checkout failed: invalid target "${target}".`;
      }
      return runGit(["checkout", target], workspaceRoot);
    }

    case "search_codebase": {
      const mod = await import("@/lib/index/search");
      const limit = typeof args.limit === "number" ? args.limit : 8;
      const results = await mod.searchCodebase({
        workspaceRoot,
        query: String(args.query ?? ""),
        limit,
      });
      if (!Array.isArray(results)) return JSON.stringify(results);
      if (results.length === 0) return "No matches.";
      return results
        .map(
          (r, i) =>
            `[${i + 1}] ${r.path}:${r.startLine + 1}-${r.endLine + 1} (distance ${r.distance.toFixed(3)})\n${r.text}`,
        )
        .join("\n\n");
    }

    default:
      return `Unknown tool: ${name}`;
  }
}
