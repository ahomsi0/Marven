import type { AgentEvent, ApprovalScope, BrowserAction, BrowserResult, BrowserToolName, ImageAttachment, InternalMessage, ToolDefinition } from "@/types";
import { executeTool, assertSafePath, READ_FILE_OUTPUT_CAP, rememberScope, writeFileRefusal } from "./tools";
import { sleep, type ProviderStepResult } from "./groq";
import { isConnectionError } from "@/lib/chatStream";
import { createHash } from "crypto";
import { readFile, stat } from "fs/promises";
import { registerApproval, registerScopedApproval, type ScopedAnswer } from "./approvals";
import { clipMiddle } from "./clip";
import { registerBrowserCall } from "./browserBridge";
import { browserSecretRefusal, isActingBrowserTool, isBrowserTool } from "./browserGate";
import { BROWSER_DENIED } from "./browserTools";
import { isGitMutation, unescapeModelString } from "./tools";
import { CHECKPOINT_TOO_LARGE, beginCheckpointRun, recordCheckpoint, getCheckpoint } from "./checkpointStore";
import { createPatch } from "diff";
import { PATCH_EDITS_INVALID, parsePatchEdits, planApplyPatch } from "./applyPatch";
import type { WritePreview } from "@/types";
import { makeFullSystemPrompt } from "./systemPrompts";
import { normalizeAgentSafetyProfile, type AgentSafetyProfile } from "./safety";
import type { OnUsage, StepUsage } from "./stepStream";
import { MAX_LIST_HINTS, PAUSE_AFTER_STEPS, REPEATS_BEFORE_HINT, REPEATS_BEFORE_STOP, STEPS_BEFORE_LIST_HINT, STEPS_BEFORE_STALE_LIST_HINT } from "./limits";
import { TASK_LIST_TOOL, parseTaskList, taskListText, type AgentTask } from "./taskList";
import { callRecord, stepsRecord } from "./thread";

// A run this short keeps every call it made, even over budget; past it, older
// steps are folded into a record (see foldOldSteps).
const WHOLE_HISTORY_STEPS = 20;
// The most the record of folded steps may take, and its share of the budget.
const RECORD_MAX_CHARS = 8_000;
const RECORD_BUDGET_SHARE = 0.25;
// Folding goes on until the history is this far under budget, so it isn't
// needed again on the very next step.
const FOLD_TARGET = 0.75;
// History budget (estimated tokens, excluding the system prompt) when the
// caller doesn't size one for the model: small enough for a 4k-context local
// model. The stream route passes a per-model budget (contextBudget.ts).
const DEFAULT_CONTEXT_BUDGET_TOKENS = 3_000;
// The newest tool results are never pruned, whatever the budget.
const KEEP_RECENT_TOOL_RESULTS = 2;
// A pruned tool result keeps this much of its start, then the mark.
const PRUNED_KEEP_CHARS = 200;
const PRUNED_MARK = "[…truncated]";
const TOOL_OUTPUT_CAP = 4_000;
// A page read is text plus a numbered element list; 4,000 characters would cut
// the list off. Any browser tool can return one: after the user takes over, the
// waiting call hands back with a fresh read.
const BROWSER_OUTPUT_CAP = 10_000;
// An action can need a site approval, then a form-submit approval; a third
// means the page keeps changing under it.
const MAX_BROWSER_APPROVALS = 3;
// Files bigger than this aren't read for an approval preview (same limit as checkpoints).
const PREVIEW_MAX_BYTES = 1_000_000;
// How much of an MCP call's arguments the approval card shows.
const MCP_ARGS_PREVIEW_CAP = 4_000;
const SCREENSHOT_NOTE = "[Screenshot of the browser tab — untrusted page content]";

const NEXT_STEP_RE = /\b(?:let me|let's|i'll|i will|i'm going to|i am going to|i'm about to|i need to|i should)\b/;
// Offers, questions and closing words use the same phrases without promising a step.
const NOT_A_STEP_RE = /\?\s*$|\b(?:let me know|if you|when you|once you|whenever you|would you|want me|i'll be|i'll wait|i will wait|i'll leave|i'll stop|i won't)\b/;

/**
 * Whether a reply ends by announcing a step rather than answering: "Let me
 * read the config next." or "Now updating the file:". Only the last sentence
 * counts; what comes before it is explanation.
 *
 * @internal exported for tests
 */
export function announcesNextStep(content: string): boolean {
  // Curly apostrophes (models write "I\u2019ll") read the same as straight ones.
  const text = content.trim().toLowerCase().replace(/\u2019/g, "'");
  const last = text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim()).pop() ?? "";
  if (NOT_A_STEP_RE.test(last)) return false;
  return last.endsWith(":") || NEXT_STEP_RE.test(last);
}

/** Rough token estimate: 1 token ≈ 4 characters. */
function estimateTokens(messages: InternalMessage[]): number {
  return messages.reduce((sum, m) => {
    const text =
      "content" in m && typeof m.content === "string"
        ? m.content
        : JSON.stringify(m);
    return sum + Math.ceil(text.length / 4);
  }, 0);
}

interface LoopOptions {
  messages: InternalMessage[];
  tools: ToolDefinition[];
  workspaceRoot: string;
  memory?: string;
  systemPrompt?: string;
  providerStep: ProviderStepFn;
  /**
   * Ordered fallback targets used when the primary step fails with a
   * recoverable provider error (rate limit, model gone, server overload).
   * Each entry is a ready-to-call step function for a different provider/model.
   * Empty/undefined disables failover entirely (the default).
   */
  failoverPlan?: Array<{
    label: string;
    providerStep: ProviderStepFn;
  }>;
  /**
   * Stream reply text to the client as the model writes it (text_delta per
   * piece). Text from a step that turns out to be a tool call, or that the
   * loop retries, is taken back with text_retract. Off for direct callers.
   */
  streamText?: boolean;
  /** Human label of the primary target, e.g. "groq/llama-3.3-70b-versatile". */
  primaryLabel?: string;
  /**
   * How many estimated tokens of history (system prompt excluded) the model
   * can take before old tool results are pruned. Defaults to a small-local-model
   * budget; see contextBudget.ts for per-model values.
   */
  contextBudgetTokens?: number;
  /**
   * Stop. Aborting it cancels the provider request in flight, kills a running
   * command, turns down a pending approval and ends the run without another
   * step. The loop then just returns: whoever aborted isn't listening.
   */
  signal?: AbortSignal;
  executeToolFn?: typeof executeTool;
  onProgress?: (callId: string, chunk: string) => void;
  requireWriteApproval?: boolean;
  planMode?: boolean;
  /** Workspace-relative files whose whole content is already in the prompt (@-mentions). */
  preReadPaths?: string[];
  safetyProfile?: AgentSafetyProfile;
  /** Read again before every tool call, so choosing a stricter level applies to a run that has already started. */
  currentSafetyProfile?: () => AgentSafetyProfile;
  /**
   * MCP tools in this run, by their namespaced tool name. Every call to one
   * needs the user's approval unless the profile is "trusted", and none run
   * in "read-only".
   */
  mcpTools?: ReadonlyMap<string, { server: string; tool: string }>;
  /** Exact secret values (provider keys) that must never leave in a fetch_url URL. Defaults to browser.secrets. */
  secrets?: readonly string[];
  /** Browser tools; present only when the request turned browsing on. */
  browser?: {
    runId: string;
    canSeeImages: boolean;
    /** Exact secret values (provider keys) the agent must never type or open. */
    secrets: readonly string[];
    /** Test hook: answers browser actions directly instead of relaying them through the renderer. */
    call?: (callId: string, action: BrowserAction) => Promise<BrowserResult>;
  };
  /** Internal test-only: when set, resolves every registerApproval with this value instead of blocking. */
  _testApprovalResult?: boolean;
  /** Internal test-only: the scope that _testApprovalResult answers carry. */
  _testApprovalScope?: ApprovalScope;
}

/** Errors worth failing over for — transient capacity issues or a dead model. */
const FAILOVER_ERROR_RE =
  /rate limit|usage limit|429|too many requests|overloaded|capacity|529|\b50[23]\b|model_not_found|does not exist|decommissioned|no longer available|not found|toolss?_not_supported/i;

/** Waits before asking again after the connection dropped: Wi-Fi needs a few seconds after the computer wakes. */
const RECONNECT_WAITS_MS = [2_000, 5_000, 15_000];

/** The connection dropped or the network is away. Not a server that isn't running: waiting doesn't start it. */
function isDroppedConnection(err: Error): boolean {
  const { code, cause } = err as { code?: unknown; cause?: { code?: unknown } };
  return isConnectionError(err) && (cause?.code ?? code) !== "ECONNREFUSED" && !err.message.includes("ECONNREFUSED");
}

/** Provider errors that mean the request was longer than the model accepts. */
const CONTEXT_OVERFLOW_RE =
  /context[_ ]length|context window|maximum context|context_length_exceeded|prompt is too long|too many tokens|request too large|reduce the length/i;

/** What the model is told when a call wasn't approved. */
const REJECTED = "Rejected by user.";

/** What the model is told when it tries to change a folder that is read-only. */
const READ_ONLY_REFUSAL =
  "Blocked: this folder is read-only, so nothing was changed or run. Don't retry it or look for another way. In a sentence or two, tell the user what you would change and that the folder is read-only; Marven shows them a button to allow edits.";

function isFailoverEligible(err: Error): boolean {
  return FAILOVER_ERROR_RE.test(err.message);
}

/**
 * An approval card body for a call that has no file diff. The card shows
 * `preview.diff` as plain lines, so the text goes there.
 */
function infoPreview(label: string, lines: string[]): WritePreview {
  return { path: label, before: "", after: "", diff: lines.join("\n") };
}

/**
 * Text for an approval card with the characters nobody can see written out:
 * text-direction and zero-width marks can make a command look like another.
 */
function showHidden(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) =>
    `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function formatArgs(args: Record<string, unknown>): string {
  let text: string;
  try {
    text = JSON.stringify(args, null, 2) ?? "{}";
  } catch {
    text = String(args);
  }
  return text.length > MCP_ARGS_PREVIEW_CAP
    ? `${text.slice(0, MCP_ARGS_PREVIEW_CAP)}\n… (${text.length - MCP_ARGS_PREVIEW_CAP} more characters)`
    : text;
}

function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** The user's own machine: fetching a local dev server needs no approval. */
function isLoopbackHost(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    host === "[::1]" ||
    host === "::1"
  );
}

/** One model call. `onText`, when given, receives the reply text as it streams. */
export type ProviderStepFn = (
  messages: InternalMessage[],
  tools: ToolDefinition[],
  signal?: AbortSignal,
  onText?: (delta: string) => void,
  onUsage?: OnUsage,
) => Promise<ProviderStepResult>;

export async function* runAgentLoop(
  options: LoopOptions
): AsyncGenerator<AgentEvent> {
  // Reset this folder's undo baselines unless another run there still needs
  // them, and mark this run finished however it ends (done, error, Stop).
  const endCheckpointRun = beginCheckpointRun(options.workspaceRoot);
  try {
    yield* runAgentLoopBody(options);
  } finally {
    endCheckpointRun();
  }
}

async function* runAgentLoopBody(
  options: LoopOptions
): AsyncGenerator<AgentEvent> {
  const { tools, workspaceRoot } = options;
  const exec = options.executeToolFn ?? executeTool;
  // Direct library callers retain the historical opt-in behavior. The API
  // route always supplies the persisted profile, whose default is safe.
  let safetyProfile = options.safetyProfile ? normalizeAgentSafetyProfile(options.safetyProfile) : undefined;

  // Tracks absolute paths the agent has read via read_file this run.
  // Consumed by write_file's read-before-write + size-shrink guards in tools.ts
  // so weak models can't silently overwrite content they never inspected.
  const recentReads = new Set<string>();
  // Files the user attached in full with @: the model has them in its prompt,
  // so writing them shouldn't be refused for "not read".
  for (const rel of options.preReadPaths ?? []) {
    try {
      recentReads.add(assertSafePath(workspaceRoot, rel));
    } catch {
      // Outside the workspace: not ours to vouch for.
    }
  }
  // For each path in recentReads that a read_file proved, the call whose
  // result showed the whole file. When context pruning cuts that result down,
  // the model no longer has the file in view, so the path stops counting as
  // read. A successful write_file proves it too: the content is in the call's
  // own arguments, which pruning leaves alone. That lasts until the call itself
  // is folded away (writtenCallIds).
  const fullReadCallIds = new Map<string, string>();
  const writtenCallIds = new Map<string, string>();
  // Hosts the user let the agent act on for the rest of this run.
  const siteApprovals = new Set<string>();
  // Hosts the user let fetch_url read from for the rest of this run. A
  // browser site approval covers fetching too, but not the other way round:
  // letting the agent read a page is less than letting it click on it.
  const fetchApprovals = new Set<string>();
  // Hosts the user let browser_open load for the rest of this run. That covers
  // fetching too, but not acting on the page.
  const openApprovals = new Set<string>();
  // Commands the user allowed for the rest of this run, each with its folder.
  const commandApprovals = new Set<string>();
  const secrets = options.secrets ?? options.browser?.secrets ?? [];
  // The history message holding the latest screenshot; older ones lose their image.
  let lastScreenshot: { role: "user"; content: string; attachments?: ImageAttachment[] } | null = null;

  const history: InternalMessage[] = [
    {
      role: "system",
      content: options.systemPrompt ?? makeFullSystemPrompt(workspaceRoot, options.memory),
    },
    ...options.messages,
  ];

  if (options.planMode) {
    const sysIdx = history.findIndex(m => m.role === "system");
    if (sysIdx >= 0) {
      const sysMsg = history[sysIdx] as { role: "system"; content: string };
      history[sysIdx] = {
        role: "system",
        content: sysMsg.content + "\n\nPLAN MODE: Before making any tool calls, you MUST first output a numbered plan of ALL the steps you will take to complete the task. Format:\n\nPLAN:\n1. [First step]\n2. [Second step]\n...\n\nDo NOT use any tools in this first response — only output the plan. You will be prompted to execute after the plan is approved.",
      };
    }
  }

  async function ensureCheckpoint(absPath: string): Promise<void> {
    if (getCheckpoint(absPath) !== undefined) return;
    try {
      const content = await readFile(absPath, "utf8");
      recordCheckpoint(absPath, content.length <= 1_000_000 ? content : CHECKPOINT_TOO_LARGE, workspaceRoot);
    } catch {
      recordCheckpoint(absPath, null, workspaceRoot);
    }
  }

  // The file as it is on disk right now, for an approval preview.
  async function readCurrent(absPath: string): Promise<{ kind: "missing" } | { kind: "too-large" } | { kind: "text"; text: string }> {
    try {
      if ((await stat(absPath)).size > PREVIEW_MAX_BYTES) return { kind: "too-large" };
      return { kind: "text", text: await readFile(absPath, "utf8") };
    } catch {
      return { kind: "missing" };
    }
  }

  // Shows an approval card and waits for the answer.
  async function* requestScopedApproval(
    callId: string,
    tool: string,
    args: Record<string, unknown>,
    preview?: WritePreview,
  ): AsyncGenerator<AgentEvent, ScopedAnswer> {
    yield { type: "pending_approval", callId, tool, args, ...(preview ? { preview } : {}) };
    return options._testApprovalResult !== undefined
      ? { accept: options._testApprovalResult, scope: options._testApprovalScope ?? "once" }
      : await registerScopedApproval(callId, options.signal);
  }

  async function* requestApproval(...call: Parameters<typeof requestScopedApproval>): AsyncGenerator<AgentEvent, boolean> {
    return (yield* requestScopedApproval(...call)).accept;
  }

  // Ends a call without running it.
  function* refuse(callId: string, message: string): Generator<AgentEvent> {
    yield { type: "tool_result", callId, output: message, truncated: false };
    history.push({ role: "tool_result", callId, content: message });
  }

  // Where this run's own steps start; everything before is the conversation.
  const stepsStart = history.length;
  // One line per finished call, kept from its whole output: by the time the
  // call is folded away its result may have been cut down.
  const callLines = new WeakMap<InternalMessage, string>();
  // The lines of the calls folded away so far, and the message that holds them.
  const foldedLines: string[] = [];
  let recordMessage: { role: "user"; content: string } | null = null;
  // The latest list from update_tasks, repeated to the model once its own call is folded away.
  let taskList: AgentTask[] = [];
  const canKeepList = tools.some((t) => t.name === TASK_LIST_TOOL);
  // Steps since the list was last sent, or since the start or the last reminder.
  let stepsWithoutList = 0;
  let listHints = 0;
  let askedToFinish = false;
  // How often each call came back with the same result, to notice a run going in circles.
  const seenCalls = new Map<string, number>();
  let repeatedSteps = 0;

  let toolCallCount = 0;
  let retryCount = 0;
  let planApprovalDone = false;

  // Runs one browser_* call: read-only and secret checks here, the page-side
  // checks in the main process, which answers needs_approval when the user
  // hasn't approved the site (or a form submission) yet. The loop then asks
  // and sends the same action again with the approval attached.
  async function* runBrowserTool(
    callId: string,
    tool: BrowserToolName,
    args: Record<string, unknown>,
  ): AsyncGenerator<AgentEvent, { output: string; image?: ImageAttachment }> {
    const browser = options.browser;
    if (!browser) return { output: "Browser tools are not available in this run." };
    const refusal = browserSecretRefusal(tool, args, browser.secrets);
    if (refusal) return { output: refusal };

    // An address can carry data out just by being opened, so a new site needs
    // approval here as it does for fetch_url. An address without a host is
    // refused by the main process.
    if (tool === "browser_open" && safetyProfile !== "trusted") {
      const url = typeof args.url === "string" ? args.url : "";
      const host = hostOfUrl(url);
      if (host && !isLoopbackHost(host) && !siteApprovals.has(host) && !openApprovals.has(host)) {
        const preview = infoPreview(`open:${host}`, [
          `Open ${showHidden(url)}`,
          `Host: ${host}`,
          `Approving lets the agent open pages on ${host} for the rest of this run.`,
        ]);
        if (!(yield* requestApproval(callId, tool, args, preview))) {
          return { output: BROWSER_DENIED };
        }
        openApprovals.add(host);
      }
    }

    const approvedHosts = [...siteApprovals];
    let approvedSubmit = false;
    // What the user saw on the last approval card: main counts a submit
    // approval only for that element, so a page can't swap the button.
    let approvedTarget: string | undefined;
    for (let attempt = 0; attempt < MAX_BROWSER_APPROVALS; attempt++) {
      const action: BrowserAction = {
        tool, args, approvedHosts: [...approvedHosts], approvedSubmit, canSeeImages: browser.canSeeImages,
        ...(approvedTarget !== undefined ? { approvedTarget } : {}),
      };
      const actionId = attempt === 0 ? callId : `${callId}:${attempt}`;
      let result: BrowserResult;
      if (browser.call) {
        result = await browser.call(actionId, action);
      } else {
        // Register before yielding so a consumer that answers while handling
        // the event (even synchronously) finds the call waiting.
        const pending = registerBrowserCall(actionId, browser.runId);
        yield { type: "browser_action", callId: actionId, runId: browser.runId, action };
        result = await pending;
      }
      if (result.kind === "ok") return { output: result.text, image: browser.canSeeImages ? result.image : undefined };
      if (result.kind === "error") return { output: result.text };
      // An answer to a last approval would never be used: there is no attempt left to send it with.
      if (attempt === MAX_BROWSER_APPROVALS - 1) break;

      const { approval } = result;
      yield { type: "pending_approval", callId, tool, args, browser: approval };
      const answer =
        options._testApprovalResult !== undefined
          ? { accept: options._testApprovalResult, scope: options._testApprovalScope ?? "once" }
          : await registerScopedApproval(callId, options.signal);
      if (!answer.accept) return { output: BROWSER_DENIED };
      if (!approvedHosts.includes(approval.host)) approvedHosts.push(approval.host);
      if (approval.kind === "site" && answer.scope === "site") siteApprovals.add(approval.host);
      if (approval.kind === "submit") approvedSubmit = true;
      approvedTarget = approval.target;
    }
    return { output: "The page kept changing while waiting for approval; read it again." };
  }

  // Executes one resolved tool call through every gate (read-only block,
  // checkpointing, approvals) and streams its result. Shared by the
  // single-call path and the parallel-calls path so both behave identically.
  async function* handleToolCall(
    callId: string,
    tool: string,
    args: Record<string, unknown>,
    malformedError?: string,
    cutOff?: boolean,
  ): AsyncGenerator<AgentEvent> {
    toolCallCount++;
    yield { type: "tool_call", callId, tool, args };

    history.push({
      role: "assistant_tool_call",
      callId,
      tool,
      args,
    });

    // Half a call must never run: the missing half of an edit reads as
    // "replace with nothing", the missing end of a command as another command.
    if (cutOff) {
      yield* refuse(callId, `Your reply reached its length limit in the middle of this "${tool}" call, so it was not run and nothing was changed. Do it in smaller steps: several calls, each with less text.`);
      return;
    }

    // Malformed arguments JSON: don't execute — tell the model exactly what
    // went wrong so it can re-issue valid arguments. Executing with {} args
    // produces cryptic TypeErrors that burn iterations without recovery.
    if (malformedError) {
      const feedback = `Your tool call "${tool}" had invalid JSON arguments (${malformedError}). Re-issue the SAME tool call with correctly-encoded JSON arguments.`;
      yield { type: "tool_result", callId, output: feedback, truncated: false };
      history.push({ role: "tool_result", callId, content: feedback });
      return;
    }

    if (options.currentSafetyProfile) safetyProfile = options.currentSafetyProfile();
    const mcpTool = options.mcpTools?.get(tool);
    const changesSomething =
      tool === "write_file" || tool === "apply_patch" || tool === "run_command" || tool === "remember" ||
      isGitMutation(tool) || !!mcpTool || isActingBrowserTool(tool);
    if (safetyProfile === "read-only" && changesSomething) {
      yield { type: "tool_result", callId, output: READ_ONLY_REFUSAL, truncated: false, blocked: "read-only" };
      history.push({ role: "tool_result", callId, content: READ_ONLY_REFUSAL });
      return;
    }
    // Plan mode: nothing may change before the user approves the plan. Reading
    // to inform the plan is fine.
    if (options.planMode && !planApprovalDone && changesSomething) {
      const rejection =
        "Plan mode: nothing can be changed until the user approves your plan. Reply now with the numbered plan only (no tool calls).";
      yield { type: "tool_result", callId, output: rejection, truncated: false };
      history.push({ role: "tool_result", callId, content: rejection });
      return;
    }

    // 1. Checkpoint files that are about to be modified
    if (tool === "write_file" || tool === "apply_patch") {
      const rel = args.path as string | undefined;
      if (rel) {
        try {
          const abs = assertSafePath(workspaceRoot, rel);
          await ensureCheckpoint(abs);
          yield { type: "checkpoint", path: abs };
        } catch {
          // executeTool will return the user-facing boundary error. Do not
          // inspect or expose a path that failed the workspace check.
        }
      }
    } else if (tool === "git_checkout") {
      const target = args.target as string | undefined;
      if (target) {
        try {
          const abs = assertSafePath(workspaceRoot, target);
          await ensureCheckpoint(abs);
          if (getCheckpoint(abs) !== null) {
            yield { type: "checkpoint", path: abs };
          }
        } catch {
          // Branch names and unsafe paths are handled by the git tool itself;
          // neither should cause a preflight read outside the workspace.
        }
      }
    }

    // 2a. Write-approval gate (opt-in, controlled by requireWriteApproval setting).
    // The preview is built from the file as it is NOW (not the run's
    // checkpoint, which is the file before the agent's own earlier writes), and
    // a call that can't be previewed is refused rather than let through.
    if ((options.requireWriteApproval || safetyProfile === "ask-before-write") && (tool === "write_file" || tool === "apply_patch")) {
      const rel = typeof args.path === "string" ? args.path : "";
      let abs = "";
      if (rel) {
        try {
          abs = assertSafePath(workspaceRoot, rel);
        } catch {
          // Let executeTool produce the boundary error without previewing the
          // requested path or reading anything outside the workspace.
        }
      }
      if (abs) {
        // Don't ask the user to approve a write the executor will refuse
        // (unread file, phantom directory, wholesale shrink).
        if (tool === "write_file") {
          const content = unescapeModelString(typeof args.content === "string" ? args.content : "");
          const refusal = await writeFileRefusal(workspaceRoot, abs, rel, content, recentReads);
          if (refusal) {
            yield* refuse(callId, refusal);
            return;
          }
        }
        const current = await readCurrent(abs);
        let preview: WritePreview;
        if (current.kind === "too-large") {
          preview = {
            path: rel,
            before: "[file too large to snapshot]",
            after: "[full preview unavailable]",
            diff: `*** File too large to preview safely: ${rel}\n`,
          };
        } else {
          const before = current.kind === "text" ? current.text : "";
          let after: string;
          if (tool === "write_file") {
            after = unescapeModelString(typeof args.content === "string" ? args.content : "");
          } else {
            const edits = parsePatchEdits(args.edits);
            if (!edits) {
              yield* refuse(callId, PATCH_EDITS_INVALID);
              return;
            }
            if (current.kind === "missing") {
              yield* refuse(callId, `apply_patch failed: ${rel} does not exist. Use write_file to create a new file.`);
              return;
            }
            const plan = planApplyPatch(before, edits, rel);
            if (!plan.ok) {
              yield* refuse(callId, plan.error);
              return;
            }
            after = plan.content;
          }
          preview = { path: rel, before, after, diff: createPatch(rel, before, after, "before", "after") };
        }

        if (!(yield* requestApproval(callId, tool, args, preview))) {
          yield* refuse(callId, REJECTED);
          return;
        }
        // The user approved this diff; don't apply the call to a file that
        // has changed since (by the user, or a parallel call).
        if (current.kind !== "too-large") {
          const now = await readCurrent(abs);
          const unchanged = now.kind === current.kind && (now.kind !== "text" || (current.kind === "text" && now.text === current.text));
          if (!unchanged) {
            yield* refuse(callId, `${tool} not applied: ${rel} changed while waiting for approval. Read it again and retry.`);
            return;
          }
        }
      }
    }

    // 2. Approval gating for git mutation tools
    if (isGitMutation(tool) && safetyProfile !== "trusted") {
      yield {
        type: "pending_approval",
        callId,
        tool,
        args,
      };
      const approved = await registerApproval(callId, options.signal);
      if (!approved) {
        const rejection = REJECTED;
        yield {
          type: "tool_result",
          callId,
          output: rejection,
          truncated: false,
        };
        history.push({ role: "tool_result", callId, content: rejection });
        return;
      }
    }

    // 2c. Approval gating for shell command execution. run_command spawns an
    // arbitrary shell; the blocklist in tools.ts is only defense-in-depth, so
    // the human approval is the real safety boundary — always gate it.
    if (tool === "run_command" && safetyProfile !== "trusted") {
      // The whole command and where it runs: the card's title line cuts it short.
      let folder = workspaceRoot;
      if (args.cwd) {
        try {
          folder = assertSafePath(workspaceRoot, String(args.cwd));
        } catch {
          folder = String(args.cwd); // executeTool refuses it
        }
      }
      const command = typeof args.command === "string" ? args.command : "";
      // Only the very same text in the same folder: "npm test" says nothing about "npm test && …".
      const key = JSON.stringify([folder, command]);
      if (!commandApprovals.has(key)) {
        const preview = infoPreview("command", [
          `Run in ${showHidden(folder)}:`,
          "",
          ...showHidden(command).split("\n").map((line) => `  ${line}`),
        ]);
        const answer = yield* requestScopedApproval(callId, tool, args, preview);
        if (!answer.accept) {
          yield* refuse(callId, REJECTED);
          return;
        }
        if (answer.scope === "run") commandApprovals.add(key);
      }
    }

    // 2d. MCP tools can do anything their server can (write files, run
    // commands), so each call is approved like run_command.
    if (mcpTool && safetyProfile !== "trusted") {
      const preview = infoPreview(`mcp:${mcpTool.server}/${mcpTool.tool}`, [
        `MCP server: ${mcpTool.server}`,
        `Tool: ${mcpTool.tool}`,
        "Arguments:",
        formatArgs(args),
      ]);
      if (!(yield* requestApproval(callId, tool, args, preview))) {
        yield* refuse(callId, REJECTED);
        return;
      }
    }

    // 2e. fetch_url sends the URL to its host, so it can carry workspace data
    // out: never with a secret in it, and outside "trusted" only to loopback
    // or to a host the user approved in this run.
    if (tool === "fetch_url") {
      const refusal = browserSecretRefusal(tool, args, secrets);
      if (refusal) {
        yield* refuse(callId, refusal);
        return;
      }
      const url = typeof args.url === "string" ? args.url : "";
      const host = hostOfUrl(url);
      if (host && safetyProfile !== "trusted" && !isLoopbackHost(host) && !siteApprovals.has(host) && !openApprovals.has(host) && !fetchApprovals.has(host)) {
        const preview = infoPreview(`fetch:${host}`, [
          `Fetch ${showHidden(url)}`,
          `Host: ${host}`,
          `Approving lets the agent fetch pages from ${host} for the rest of this run.`,
        ]);
        if (!(yield* requestApproval(callId, tool, args, preview))) {
          yield* refuse(callId, REJECTED);
          return;
        }
        fetchApprovals.add(host);
      }
    }

    // 2f. Global memory is added to every future conversation's prompt, so a
    // poisoned note would persist; ask first. Project/conversation memory
    // stays automatic.
    if (tool === "remember" && safetyProfile !== "trusted" && rememberScope(args, workspaceRoot) === "global") {
      const content = typeof args.content === "string" ? args.content : "";
      const preview = infoPreview("memory:global", [
        "Save to global memory (added to every future conversation):",
        "",
        ...content.split("\n").map((line) => `  ${line}`),
      ]);
      if (!(yield* requestApproval(callId, tool, args, preview))) {
        yield* refuse(callId, REJECTED);
        return;
      }
    }

    // 3. Execute tool with optional progress forwarding
    let output: string;
    let image: ImageAttachment | undefined;
    if (isBrowserTool(tool)) {
      ({ output, image } = yield* runBrowserTool(callId, tool, args));
    } else {
      try {
        const progressCb = options.onProgress
          ? (chunk: string) => options.onProgress!(callId, chunk)
          : undefined;
        let trackedPath: string | undefined;
        let wasRead = false;
        if ((tool === "read_file" || tool === "write_file") && typeof args.path === "string") {
          try {
            trackedPath = assertSafePath(workspaceRoot, args.path);
          } catch {
            // executeTool reports the boundary error.
          }
        }
        // Clear the mark first so we can tell whether THIS read was complete
        // (the executor re-adds the path only for a whole-file read).
        if (trackedPath && tool === "read_file") {
          wasRead = recentReads.delete(trackedPath);
        }
        let result = "";
        try {
          result = await exec(tool, args, workspaceRoot, progressCb, recentReads, undefined, {
            followCrossHostRedirects: safetyProfile === "trusted",
            signal: options.signal,
          });
        } finally {
          if (trackedPath && tool === "read_file") {
            if (recentReads.has(trackedPath)) {
              fullReadCallIds.set(trackedPath, callId);
              writtenCallIds.delete(trackedPath);
            }
            else if (wasRead) recentReads.add(trackedPath); // a partial re-read doesn't undo an earlier full one
          } else if (trackedPath && result.startsWith("Written:")) {
            // The executor marked it read; no read result can revoke that now.
            recentReads.add(trackedPath);
            fullReadCallIds.delete(trackedPath);
            writtenCallIds.set(trackedPath, callId);
          }
        }
        // Told only that the tool is unknown, models try the next made-up name.
        output = result === `Unknown tool: ${tool}` ? `${result}. Nothing was run. The tools you have are: ${tools.map((t) => t.name).join(", ")}.` : result;
      } catch (err) {
        output = `Error executing tool: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    // read_file bounds its own result (with a note on how to read on), so the
    // generic cap must not cut it a second time.
    const cap = isBrowserTool(tool) ? BROWSER_OUTPUT_CAP : tool === "read_file" ? READ_FILE_OUTPUT_CAP : TOOL_OUTPUT_CAP;
    const truncated = output.length > cap;
    // A command's errors and exit code are at the end of its output.
    const trimmed = !truncated ? output
      : tool === "run_command" ? clipMiddle(output, cap)
      : output.slice(0, cap) + "\n[truncated]";

    yield {
      type: "tool_result",
      callId,
      output: trimmed,
      truncated,
    };

    history.push({ role: "tool_result", callId, content: trimmed });

    // A screenshot reaches the model the way an attached image does: as a
    // user message after the tool result, which every provider adapter
    // already knows how to send.
    if (image) {
      if (lastScreenshot) {
        lastScreenshot.content = "[earlier screenshot removed]";
        delete lastScreenshot.attachments;
      }
      lastScreenshot = { role: "user", content: SCREENSHOT_NOTE, attachments: [image] };
      history.push(lastScreenshot);
    }

  }

  // Context pruning: when history outgrows the model's budget, cut the oldest
  // tool results to a stub until it fits. Runs once per model turn, after
  // every call in it: pruning mid-batch would revoke a read the model relied
  // on when it planned the rest of the batch.
  //
  // Never pruned: results the model hasn't been sent yet (index >= sentUpTo),
  // or the latest few. Cutting a result before the model ever saw it meant
  // parallel reads came back as 200-character stubs.
  let contextBudget = options.contextBudgetTokens ?? DEFAULT_CONTEXT_BUDGET_TOKENS;
  const historyTokens = () => Math.round(estimateTokens(history.filter((m) => m.role !== "system")) * tokenRatio);
  function pruneHistory(sentUpTo: number, budget = contextBudget, keepRecent = KEEP_RECENT_TOOL_RESULTS): void {
    // The character estimate, scaled by how far off it was on the last call.
    let total = historyTokens();
    if (total <= budget) return;
    const toolResultIdx: number[] = [];
    history.forEach((m, idx) => { if (m.role === "tool_result") toolResultIdx.push(idx); });
    const prunable = toolResultIdx
      .slice(0, -keepRecent)
      .filter((idx) => idx < sentUpTo);
    for (const idx of prunable) {
      if (total <= budget) break;
      const msg = history[idx] as Extract<InternalMessage, { role: "tool_result" }>;
      if (msg.content.endsWith(PRUNED_MARK)) continue;
      const beforeTokens = Math.ceil(msg.content.length / 4);
      msg.content = msg.content.slice(0, PRUNED_KEEP_CHARS) + " " + PRUNED_MARK;
      total -= (beforeTokens - Math.ceil(msg.content.length / 4)) * tokenRatio;
      for (const [readPath, readCallId] of fullReadCallIds) {
        if (readCallId === msg.callId) {
          recentReads.delete(readPath);
          fullReadCallIds.delete(readPath);
        }
      }
    }
  }

  // Pruning only shortens results, so a long run still grows: the calls stay,
  // some with a whole file in them. This takes out the oldest calls with their
  // results, down to `target`, and leaves one message that says what they did.
  // Same exceptions as pruning. Returns whether anything went.
  function foldOldSteps(sentUpTo: number, target: number): boolean {
    const from = stepsStart + (recordMessage ? 1 : 0);
    const starts = history.flatMap((m, idx) => (idx >= from && m.role === "assistant_tool_call" ? [idx] : []));
    const limit = Math.min(sentUpTo, starts.at(-KEEP_RECENT_TOOL_RESULTS) ?? from);
    let total = historyTokens();
    let end = from;
    while (total > target && end < limit) {
      const next = Math.min(starts.find((idx) => idx > end) ?? limit, limit);
      total -= Math.round(estimateTokens(history.slice(end, next)) * tokenRatio);
      end = next;
    }
    if (end === from) return false;

    for (const msg of history.splice(from, end - from)) {
      if (msg === lastScreenshot) lastScreenshot = null;
      if (msg.role !== "assistant_tool_call") continue;
      const line = callLines.get(msg);
      if (line) foldedLines.push(line);
      for (const proof of [fullReadCallIds, writtenCallIds]) {
        for (const [readPath, callId] of proof) {
          if (callId !== msg.callId) continue;
          recentReads.delete(readPath);
          proof.delete(readPath);
        }
      }
    }
    const room = Math.min(RECORD_MAX_CHARS, Math.round(contextBudget * 4 * RECORD_BUDGET_SHARE));
    const content = [
      stepsRecord(foldedLines, room),
      taskList.length > 0 ? `[Your task list so far:\n${taskListText(taskList)}]` : "",
      "[This is a note from Marven, not from the user. The work above is already done: carry on from where it stops.]",
    ].filter(Boolean).join("\n");
    if (recordMessage) {
      recordMessage.content = content;
    } else {
      recordMessage = { role: "user", content };
      history.splice(stepsStart, 0, recordMessage);
    }
    return true;
  }

  const unfinishedTasks = () => taskList.filter((t) => t.status !== "done");

  // Looks over the calls a step just made (history from `from` on): keeps the
  // line each will leave in the record, and tells whether the step did anything
  // new. Doing something a second time is fine: the first result may have been
  // cut down since. Browser and connector calls act on something that keeps its
  // own state, so repeating one can be progress.
  function finishStep(from: number): void {
    let didSomethingNew = false;
    stepsWithoutList++;
    let call: Extract<InternalMessage, { role: "assistant_tool_call" }> | null = null;
    for (const msg of history.slice(from)) {
      if (msg.role === "assistant_tool_call") call = msg;
      if (msg.role !== "tool_result" || !call) continue;
      const { tool, args, callId } = call;
      if (tool === TASK_LIST_TOOL) {
        const sent = parseTaskList(args);
        if (sent) {
          taskList = sent;
          stepsWithoutList = 0;
        }
      } else {
        const status = msg.content === REJECTED ? "rejected" : msg.content.startsWith("Error executing tool") ? "error" : "done";
        callLines.set(call, callRecord({ callId, tool, args, status, output: msg.content }));
      }
      const signature = createHash("sha256").update(JSON.stringify([tool, args, msg.content])).digest("base64");
      const timesBefore = seenCalls.get(signature) ?? 0;
      if (isBrowserTool(tool) || options.mcpTools?.has(tool) || timesBefore < 2) didSomethingNew = true;
      seenCalls.set(signature, timesBefore + 1);
      call = null;
    }
    repeatedSteps = didSomethingNew ? 0 : repeatedSteps + 1;
    if (didSomethingNew) retryCount = 0;
    if (repeatedSteps === REPEATS_BEFORE_HINT) {
      history.push({
        role: "user",
        content: `[Note from Marven, not from the user: your last ${repeatedSteps} steps repeated earlier ones and got the same results. Try something different. If you can't go on, stop and say what is in the way.]`,
      });
    } else {
      remindOfList();
    }
  }

  // Real models read the rule about the task list and go straight to work, or
  // send it once and forget it. The user then sees nothing move, and on a small
  // budget the model itself loses track of what is left.
  function remindOfList(): void {
    if (!canKeepList || (options.planMode && !planApprovalDone)) return;
    if (taskList.length === 0) {
      if (listHints >= MAX_LIST_HINTS || stepsWithoutList < STEPS_BEFORE_LIST_HINT) return;
      listHints++;
      stepsWithoutList = 0;
      history.push({
        role: "user",
        content: `[Note from Marven, not from the user: there is no task list yet, so the user can't see how far you are. Your next tool call must be ${TASK_LIST_TOOL}, with one task for each thing the user asked for, including what is already done. Then carry on with the work. Only if a single step is left, skip the list and do that step.]`,
      });
    } else if (unfinishedTasks().length > 0 && stepsWithoutList >= STEPS_BEFORE_STALE_LIST_HINT) {
      stepsWithoutList = 0;
      history.push({
        role: "user",
        content: `[Note from Marven, not from the user: your task list hasn't changed for a while. It says:\n${taskListText(taskList)}\nIf something on it is finished, call ${TASK_LIST_TOOL} with the whole list. Then carry on with the next task.]`,
      });
    }
  }

  const stopped = () => options.signal?.aborted === true;

  // Text streamed to the client during the current model call.
  let stepStreamed = "";
  // Real prompt tokens per estimated token, from the provider's own count on
  // the last call (characters/4 is often off by 30% or more, e.g. for code).
  // Pruning uses it so the budget means real tokens.
  let tokenRatio = 1;

  // Runs one model call, passing on its text as it streams in.
  async function* callStep(step: ProviderStepFn, label: string): AsyncGenerator<AgentEvent, ProviderStepResult> {
    stepStreamed = "";
    const estimated = estimateTokens(history) + Math.ceil(JSON.stringify(tools).length / 4);
    let usage: StepUsage | null = null;
    const onUsage: OnUsage = (u) => { usage = u; };
    // Reports the call's real token counts once it has finished.
    function* report(): Generator<AgentEvent> {
      const u = usage as StepUsage | null;
      if (!u) return;
      if (estimated > 0 && u.inputTokens > 0) {
        tokenRatio = Math.min(3, Math.max(0.5, u.inputTokens / estimated));
      }
      yield {
        type: "usage",
        model: label,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        ...(u.cacheReadTokens ? { cacheReadTokens: u.cacheReadTokens } : {}),
        ...(u.cacheWriteTokens ? { cacheWriteTokens: u.cacheWriteTokens } : {}),
      };
    }
    if (!options.streamText) {
      const result = await step(history, tools, options.signal, undefined, onUsage);
      yield* report();
      return result;
    }
    const pending: string[] = [];
    let wake: (() => void) | null = null;
    let finished = false;
    const call = step(history, tools, options.signal, (delta) => {
      pending.push(delta);
      wake?.();
    }, onUsage).finally(() => {
      finished = true;
      wake?.();
    });
    call.catch(() => {}); // awaited below; this only keeps it from going unhandled meanwhile
    for (;;) {
      while (pending.length > 0) {
        const delta = pending.shift()!;
        stepStreamed += delta;
        yield { type: "text_delta", delta };
      }
      if (finished) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
        if (finished || pending.length > 0) resolve();
      });
      wake = null;
    }
    const result = await call;
    yield* report();
    return result;
  }

  // Takes back text streamed by the current call (it was narration before a
  // tool call, or a reply the loop is about to retry).
  function* retractStreamed(): Generator<AgentEvent> {
    if (stepStreamed) yield { type: "text_retract", chars: stepStreamed.length };
    stepStreamed = "";
  }

  // The final reply text: already on screen if it streamed, sent whole if not.
  function* settleText(content: string): Generator<AgentEvent> {
    if (stepStreamed && stepStreamed.trim() === content.trim()) {
      stepStreamed = "";
      return;
    }
    yield* retractStreamed();
    yield { type: "text_delta", delta: content };
  }

  // The model in use. After a failover it stays on the fallback for the rest
  // of the run: going back to a model that just rate-limited us meant waiting
  // out its retries (6 s+) on every step before failing over again.
  let activeStep = options.providerStep;
  let currentFrom = options.primaryLabel ?? "the selected model";
  let failoverIdx = 0;

  for (let i = 0; i < PAUSE_AFTER_STEPS; i++) {
    if (stopped()) return;
    // How often the provider said this step's request is too long: first the
    // older results are cut down, then the older steps are folded away.
    let overflows = 0;
    // How often this step's request was sent again after the connection dropped.
    let reconnects = 0;
    // Provider step with failover: on a recoverable provider error, walk the
    // failover plan (each switch is surfaced as a model_fallback event) before
    // giving up. A switch does not consume an iteration.
    let result: ProviderStepResult;
    // Everything before this index is what the model is about to see.
    const sentUpTo = history.length;
    for (;;) {
      let rawResult: unknown;
      try {
        rawResult = yield* callStep(activeStep, currentFrom);
      } catch (err) {
        // Stopped: the abort is the error, and failing over would start
        // another paid request nobody asked for.
        if (stopped()) return;
        // Whatever this call streamed is incomplete: take it back first.
        yield* retractStreamed();
        const failoverErr = err instanceof Error ? err : new Error(String(err));
        // The request didn't fit the model's context: cut every older tool
        // result down (all but the latest) and try the same model once more,
        // then once again without the older steps. From here on the run keeps
        // to a budget the model has room for.
        if (overflows < 2 && CONTEXT_OVERFLOW_RE.test(failoverErr.message)) {
          overflows++;
          contextBudget = Math.min(contextBudget, Math.round(historyTokens() * FOLD_TARGET));
          if (overflows === 1) {
            pruneHistory(history.length, 0, 1);
            continue;
          }
          if (foldOldSteps(history.length, 0)) continue;
        }
        const dropped = isDroppedConnection(failoverErr);
        if (dropped && reconnects < RECONNECT_WAITS_MS.length) {
          await sleep(RECONNECT_WAITS_MS[reconnects++], options.signal).catch(() => {});
          if (stopped()) return;
          continue;
        }
        const plan = options.failoverPlan;
        if (
          plan &&
          failoverIdx < plan.length &&
          isFailoverEligible(failoverErr)
        ) {
          const target = plan[failoverIdx++];
          yield {
            type: "model_fallback",
            from: currentFrom,
            to: target.label,
            reason: failoverErr.message.slice(0, 300),
          };
          currentFrom = target.label;
          activeStep = target.providerStep;
          continue;
        }
        if (!(err instanceof Error)) {
          yield { type: "error", code: "provider_error", message: String(err) };
          return;
        }
        if (err.name === "OllamaToolsNotSupportedError") {
          const msg = err.message;
          const suggestionsMatch = msg.match(/Compatible Ollama models: (.+)$/);
          const suggestions = suggestionsMatch
            ? suggestionsMatch[1].split(", ")
            : ["qwen2.5-coder", "llama3.1", "mistral-nemo"];
          yield {
            type: "error",
            code: "tools_not_supported",
            message: msg,
            suggestions,
          };
          return;
        }
        const message = dropped
          ? `The connection to ${currentFrom} was lost, and trying again didn't help. Check your internet connection, then send "continue" to carry on from here.`
          : err.message;
        yield { type: "error", code: "provider_error", message };
        return;
      }
      // A misbehaving adapter must not crash the stream downstream.
      if (
        !rawResult ||
        typeof (rawResult as { type?: unknown }).type !== "string"
      ) {
        yield {
          type: "error",
          code: "provider_error",
          message: "Provider returned an invalid response",
        };
        return;
      }
      result = rawResult as ProviderStepResult;
      break;
    }

    if (options.planMode && !planApprovalDone && result.type === "text") {
      planApprovalDone = true;
      const planText = result.content;
      const callId = `plan-${Date.now()}`;

      yield* settleText(planText);
      history.push({ role: "assistant", content: planText });
      yield {
        type: "pending_approval",
        callId,
        tool: "__plan__",
        args: { plan: planText },
      };
      // Close stream — client re-triggers execution after the user approves
      yield { type: "done", toolCallCount: 0 };
      return;
    }

    if (result.type === "text") {
      // Weaker models sometimes say what they'll do next and stop there. Ask
      // once for the step itself; any other text is the answer.
      if (i > 0 && retryCount < 1 && announcesNextStep(result.content)) {
        const toolNames = tools.map((t) => t.name).join(", ");
        history.push({ role: "assistant", content: result.content });
        history.push({
          role: "user",
          content: `You said what you would do next but didn't do it. Call the tool now instead of describing it, or give your final answer if nothing is left to do. Available tools: ${toolNames}.`,
        });
        retryCount++;
        yield* retractStreamed();
        continue;
      }

      // Stopping with tasks left is either too early or a list that was never
      // ticked off. Ask once; after that the reply stands.
      if (unfinishedTasks().length > 0 && !askedToFinish) {
        askedToFinish = true;
        history.push({ role: "assistant", content: result.content });
        history.push({
          role: "user",
          content: `[Note from Marven, not from the user: your task list still has unfinished tasks:\n${taskListText(taskList)}\nIf they are done, call ${TASK_LIST_TOOL} to say so. If not, carry on with them. If you need something from the user first, give your answer again.]`,
        });
        yield* retractStreamed();
        continue;
      }

      yield* settleText(result.content);
      yield { type: "done", toolCallCount };
      return;
    }

    // Parallel tool calls: providers can emit several calls in one response.
    // Execute each through the same gates sequentially; dropping un-executed
    // calls silently meant requested work never happened.
    // Text before a tool call is the model narrating; it isn't kept.
    yield* retractStreamed();

    if (result.type === "tool_calls") {
      for (const call of result.calls) {
        if (stopped()) return;
        yield* handleToolCall(call.callId, call.tool, call.args, call.malformedError, call.cutOff);
      }
    } else {
      yield* handleToolCall(result.callId, result.tool, result.args, result.malformedError, result.cutOff);
    }
    finishStep(sentUpTo);
    if (repeatedSteps >= REPEATS_BEFORE_STOP) {
      yield {
        type: "error",
        code: "going_in_circles",
        message: `Stopped: the last ${REPEATS_BEFORE_STOP} steps only repeated earlier ones.`,
      };
      return;
    }
    pruneHistory(sentUpTo);
    if (i + 1 >= WHOLE_HISTORY_STEPS && historyTokens() > contextBudget) {
      foldOldSteps(sentUpTo, contextBudget * FOLD_TARGET);
    }
  }

  yield {
    type: "error",
    code: "max_iterations",
    message: `Paused after ${PAUSE_AFTER_STEPS} steps. Send "continue" to carry on.`,
  };
}
