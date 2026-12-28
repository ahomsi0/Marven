import { useState, useRef, useCallback, useEffect } from "react";
import type { AgentEvent, ApprovalScope, BrowserResult, ToolCallState, AIProvider, AgentMessage, MCPServer, ImageAttachment, Mention, TokenUsage, AgentSafetyProfile } from "@/types";
import {
  buildWireHistory,
  cancelInFlightToolCalls,
  condenseWindow, summarizeInput,
  SWITCH_CANCEL_NOTE,
} from "@/lib/agent/thread";
import { dispatchMemorySaved, parseRememberToolResult } from "@/lib/memoryEvents";
import { getAgentBrowsing } from "@/lib/agentSettings";
import { getBrowserBridge } from "@/lib/inAppBrowser";
import { setBrowserApprovalWaiting } from "@/lib/browserApprovalWait";
import { consumeSse } from "@/lib/agent/sse";
import { callCostUsd } from "@/lib/modelPricing";
import { PAUSE_AFTER_STEPS, REPEATS_BEFORE_STOP } from "@/lib/agent/limits";
import i18n from "@/lib/i18n";
import { MAX_AUTO_FIX_ATTEMPTS, buildAutoFixPrompt, verifyCommandFailed, type VerifyFailure } from "@/lib/agent/autoFix";

const STOP_CANCEL_NOTE = "Stopped before this finished.";

const UNDELIVERED_NOTE = "The browser's answer couldn't be delivered. Read the page again.";

// POSTs one result to the waiting loop; resolves to the HTTP status, or 0 when
// the request itself failed.
async function postBrowserResult(callId: string, runId: string, result: BrowserResult): Promise<number> {
  try {
    const res = await fetch("/api/agent/browser-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId, runId, result }),
    });
    return res.status;
  } catch {
    return 0;
  }
}

// Runs one browser action in the main process and hands the result back to
// the waiting agent loop (POST /api/agent/browser-result). Never throws: the
// loop always gets an answer, or it would wait for its 30-minute backstop.
export async function relayBrowserAction(event: Extract<AgentEvent, { type: "browser_action" }>, conversationId: string | undefined) {
  let result: BrowserResult | null = null;
  try {
    const agent = getBrowserBridge()?.agent;
    result = agent ? await agent.run(event.runId, conversationId ?? "agent", event.action) : null;
  } catch (err) {
    result = { kind: "error", text: `The browser action failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  const status = await postBrowserResult(event.callId, event.runId, result ?? { kind: "error", text: "The in-app browser isn't available." });
  // The server rejected the result (400) or never got it (0): without another
  // answer the loop would wait out its backstop. A 404 means the run is gone
  // (Stop), which is expected, so it stays silent.
  if (status === 400 || status === 0) {
    await postBrowserResult(event.callId, event.runId, { kind: "error", text: UNDELIVERED_NOTE });
  }
}

interface UseAgentStreamOptions {
  provider: AIProvider;
  model: string;
  workspaceRoot: string | null;
  conversationId?: string | null;
  memory?: string;
  mcpServers?: MCPServer[];
  planMode?: boolean;
  liteAgentMode?: boolean;
  autoVerifyEnabled?: boolean;
  autoVerifyCommands?: string;
  /** When auto-verify finds failures, send them back to the agent to fix (test-and-fix). */
  autoFixEnabled?: boolean;
  safetyProfile?: AgentSafetyProfile;
  onUsage?: (usage: TokenUsage) => void;
  /**
   * A run is over and nothing follows it. `wentWell` is false when it was
   * stopped, failed, or waits for the user (a plan, a read-only folder,
   * failing checks). `send` starts the next turn in that same conversation
   * with its own model and folder, whatever is shown now.
   */
  onRunEnd?: (conversationId: string, wentWell: boolean, send: AgentSend) => void;
}

type AgentSend = (prompt: string, opts?: { attachments?: ImageAttachment[]; mentions?: Mention[] }) => Promise<void>;

export function useAgentStream({
  provider,
  model,
  workspaceRoot,
  conversationId,
  memory,
  mcpServers,
  planMode,
  liteAgentMode,
  autoVerifyEnabled,
  autoVerifyCommands,
  autoFixEnabled = true,
  safetyProfile,
  onUsage,
  onRunEnd,
}: UseAgentStreamOptions) {
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liveTerminalOutput, setLiveTerminalOutput] = useState<string>("");
  const [checkpoints, setCheckpoints] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  // Synchronous double-send guard — state updates don't re-render before a
  // second invoke of send() would read stale `isRunning`.
  const isRunningRef = useRef(false);
  // Bumped whenever a stream starts or the message thread is replaced, so
  // event handlers belonging to a superseded stream become no-ops instead of
  // writing into whatever conversation is now loaded.
  const streamGenRef = useRef(0);
  // The conversation the latest run belongs to.
  const runConvRef = useRef(conversationId);
  const onRunEndRef = useRef(onRunEnd);
  onRunEndRef.current = onRunEnd;
  const planPendingCallIdRef = useRef<string | null>(null);
  const planModeOverrideRef = useRef<boolean | null>(null);
  const lastPlanModeRef = useRef(false);
  // Latest committed thread, readable from stable callbacks (loadMessages
  // needs the outgoing thread at switch time). loadMessages/clearMessages also
  // set it synchronously so a send() in the same tick sees the new thread.
  const messagesRef = useRef<AgentMessage[]>(messages);
  messagesRef.current = messages;

  const addMessage = (msg: AgentMessage) =>
    setMessages((prev) => [...prev, msg]);

  const updateLastAssistant = (updater: (msg: AgentMessage) => AgentMessage) =>
    setMessages((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].role === "assistant") {
          next[i] = updater(next[i]);
          break;
        }
      }
      return next;
    });

  const parseCommandList = useCallback((raw: string | undefined): string[] => {
    return (raw ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }, []);

  const estimateTokens = useCallback((text: string): number => {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return Math.max(1, Math.ceil(trimmed.length / 4));
  }, []);

  const send = useCallback(async (
    prompt: string,
    opts?: {
      attachments?: ImageAttachment[];
      mentions?: Mention[];
      /**
       * The exact thread this turn continues. Pass it when the caller has
       * just replaced the thread (e.g. editing a message truncates it) — the
       * replacement may not have rendered yet, so without this the turn
       * would be built on the previous, untruncated thread.
       */
      baseMessages?: AgentMessage[];
      /** Set on Marven's own test-and-fix turns: which attempt this is (1-based). */
      autoFixAttempt?: number;
      /** The folder access to use when it has only just been changed and not rendered yet. */
      safetyProfile?: AgentSafetyProfile;
    },
  ) => {
    const attachments = opts?.attachments;
    const mentions = opts?.mentions;
    if (!prompt.trim() || isRunningRef.current) return;
    isRunningRef.current = true;
    runConvRef.current = conversationId;
    const gen = ++streamGenRef.current;
    // Called once this run has fully ended, unless a follow-up starts instead.
    const announceEnd = (wentWell: boolean) => {
      setTimeout(() => {
        // Another turn started here in the meantime: its end counts.
        if (!conversationId || (isRunningRef.current && runConvRef.current === conversationId)) return;
        onRunEndRef.current?.(conversationId, wentWell && gen === streamGenRef.current, ownSendRef.current);
      }, 0);
    };
    setError(null);
    setIsRunning(true);

    const userMsg: AgentMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: prompt,
      ...(attachments?.length ? { attachments } : {}),
    };
    const assistantMsg: AgentMessage = {
      id: `a-${Date.now()}`,
      role: "assistant",
      content: "",
      toolCalls: [],
    };

    // Read the thread from the ref, not a render closure: loadMessages()
    // updates the ref synchronously, so a send in the same tick sees it.
    const base = opts?.baseMessages ?? messagesRef.current;
    const threadWithTurn: AgentMessage[] = [...base, userMsg, assistantMsg];
    if (opts?.baseMessages) {
      // Make the visible thread exactly base + this turn.
      setMessages(threadWithTurn);
    } else {
      addMessage(userMsg);
      addMessage(assistantMsg);
    }
    messagesRef.current = threadWithTurn;
    let activeMessages = threadWithTurn;

    // Condense only the thread this turn is actually built on.
    const condense = workspaceRoot && provider && model ? condenseWindow(threadWithTurn) : null;
    if (condense) {
      const { oldMessages, recentMessages } = condense;

      try {
        const summarizeRes = await fetch("/api/agent/summarize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: summarizeInput(oldMessages),
            provider,
            model,
          }),
        });

        if (summarizeRes.ok) {
          const { summary } = await summarizeRes.json();
          const trimmedSummary = typeof summary === "string" ? summary.trim() : "";
          // An empty summary (e.g. the provider rate-limited us and the route
          // returned "") would silently truncate the thread to the recent
          // window — skip condensation instead of persisting that loss.
          if (trimmedSummary) {
            const summaryMsg: AgentMessage = {
              id: `summary-${Date.now()}`,
              role: "assistant",
              content: trimmedSummary,
              isSummary: true,
            };
            // Replace old messages with summary in state — unless the thread
            // was swapped (conversation switch / stop) while summarizing.
            const condensed = [summaryMsg, ...recentMessages];
            if (gen === streamGenRef.current) {
              setMessages(condensed);
              messagesRef.current = condensed;
            }
            activeMessages = condensed;
          }
        }
      } catch {
        // On failure, continue without summarizing
      }
      // Stopped or switched away while summarizing: don't start a stream
      // nobody will read (stop/loadMessages already reset the running flags).
      if (gen !== streamGenRef.current) {
        announceEnd(false);
        return;
      }
    }

    // History for the wire excludes the current turn — the stream route
    // appends `prompt` itself, so including userMsg here would duplicate it.
    // (assistantMsg is empty and filtered below regardless.)
    const history = buildWireHistory(activeMessages);

    const abort = new AbortController();
    abortRef.current = abort;
    // True once this stream has been superseded (conversation switched,
    // stopped) or aborted — late events must not touch the now-active thread.
    const staleStream = () => gen !== streamGenRef.current || abort.signal.aborted;

    // Consume a one-shot planMode override (used when re-triggering after plan approval)
    const effectivePlanMode = planModeOverrideRef.current !== null ? planModeOverrideRef.current : (planMode ?? false);
    planModeOverrideRef.current = null;
    lastPlanModeRef.current = effectivePlanMode;
    const callIdToTool = new Map<string, string>();
    // Runs that used the browser, ended in main when the agent stream ends
    // (or this turn fails or stops first).
    const browserRunIds = new Set<string>();
    const endBrowserRuns = () => {
      for (const runId of browserRunIds) getBrowserBridge()?.agent.end(runId);
      browserRunIds.clear();
      setBrowserApprovalWaiting(false);
    };
    const browsing = getAgentBrowsing() && !!getBrowserBridge()?.agent;
    const rememberTextByCallId = new Map<string, string>();
    let wroteFiles = false;
    let streamHadError = false;
    // The run ended with something only the user can answer.
    let needsUser = false;
    let completionChars = 0;
    // Set when auto-verify failed and the agent should get another go.
    let nextAutoFix: { prompt: string; attempt: number } | null = null;
    // Real counts from the providers ("usage" events), when they send them.
    const real = { input: 0, output: 0, lastInput: 0, cost: 0, costKnown: true, seen: false };
    const recordUsage = (event: Extract<AgentEvent, { type: "usage" }>) => {
      real.seen = true;
      real.input += event.inputTokens;
      real.output += event.outputTokens;
      real.lastInput = event.inputTokens;
      const cost = callCostUsd(event);
      if (cost === null) real.costKnown = false;
      else real.cost += cost;
    };
    const promptEstimate = estimateTokens([
      memory ?? "",
      prompt,
      ...history.map((entry) => entry.content),
    ].join("\n"));

    try {
      const res = await fetch("/api/agent/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, history, provider, model, workspaceRoot, conversationId, memory, mcpServers: (mcpServers ?? []).filter((s) => s.enabled), planMode: effectivePlanMode, attachments: attachments ?? [], liteAgentMode, safetyProfile: opts?.safetyProfile ?? safetyProfile, mentions: mentions ?? [], browsing }),
        signal: abort.signal,
      });
      if (!res.ok) {
        throw new Error(await res.text().catch(() => `Agent request failed (${res.status})`));
      }
      await consumeSse(res, async (event) => {
        if (staleStream()) return;
        // A browser approval card waits from its pending_approval until the
        // action goes out again or the call ends (the agent strip says so).
        if (event.type === "browser_action" || event.type === "tool_result") setBrowserApprovalWaiting(false);
        if (event.type === "pending_approval" && event.browser) setBrowserApprovalWaiting(true);
        if (event.type === "browser_action") {
          // The first browser action of a stream opens the panel so the user can watch.
          if (browserRunIds.size === 0) window.dispatchEvent(new Event("marven:browser-open"));
          browserRunIds.add(event.runId);
          void relayBrowserAction(event, conversationId ?? undefined);
          return;
        }
        if (event.type === "tool_call") {
          callIdToTool.set(event.callId, event.tool);
          if (event.tool === "remember" && typeof event.args?.content === "string") {
            rememberTextByCallId.set(event.callId, event.args.content);
          }
          updateLastAssistant((msg) => ({
            ...msg,
            toolCalls: [
              ...(msg.toolCalls ?? []),
              {
                callId: event.callId,
                tool: event.tool,
                args: event.args,
                status: "running" as const,
              },
            ],
          }));
          return;
        }

        if (event.type === "tool_result") {
          const tool = callIdToTool.get(event.callId);
          if (tool === "write_file" || tool === "apply_patch") wroteFiles = true;
          if (event.blocked) needsUser = true;
          if (tool === "remember") {
            // "Remembered: …" toast with Undo / Manage (MemoryToast).
            const saved = parseRememberToolResult(event.output);
            const text = rememberTextByCallId.get(event.callId);
            if (saved && text) {
              dispatchMemorySaved({ ...saved, text, workspaceRoot, conversationId });
            }
          }
          setLiveTerminalOutput("");
          completionChars += event.output.length;
          updateLastAssistant((msg) => ({
            ...msg,
            toolCalls: (msg.toolCalls ?? []).map((tc) => {
              if (tc.callId !== event.callId) return tc;
              const nextStatus: ToolCallState["status"] =
                tc.status === "awaiting_approval" || event.blocked ? "rejected" : "done";
              return { ...tc, status: nextStatus, output: event.output, ...(event.blocked ? { blocked: event.blocked } : {}) };
            }),
          }));
          return;
        }

        if (event.type === "tool_progress") {
          setLiveTerminalOutput((prev) => {
            const next = prev + event.chunk;
            const lines = next.split("\n");
            if (lines.length > 500) return lines.slice(-500).join("\n");
            return next;
          });
          updateLastAssistant((msg) => ({
            ...msg,
            toolCalls: (msg.toolCalls ?? []).map((tc) =>
              tc.callId === event.callId
                ? { ...tc, liveOutput: (tc.liveOutput ?? "") + event.chunk }
                : tc
            ),
          }));
          return;
        }

        if (event.type === "pending_approval") {
          if (event.tool === "__plan__") {
            needsUser = true;
            planPendingCallIdRef.current = event.callId;
            updateLastAssistant((msg) => ({
              ...msg,
              toolCalls: [
                ...(msg.toolCalls ?? []),
                {
                  callId: event.callId,
                  tool: "__plan__",
                  args: event.args,
                  status: "awaiting_approval" as const,
                },
              ],
            }));
          } else {
            updateLastAssistant((msg) => ({
              ...msg,
              toolCalls: (msg.toolCalls ?? []).map((tc) =>
                tc.callId === event.callId
                  ? {
                      ...tc,
                      status: "awaiting_approval" as const,
                      ...(event.preview ? { preview: event.preview } : {}),
                      ...(event.browser ? { browserApproval: event.browser } : {}),
                    }
                  : tc
              ),
            }));
          }
          return;
        }

        if (event.type === "checkpoint") {
          setCheckpoints((prev) => prev.includes(event.path) ? prev : [...prev, event.path]);
          return;
        }

        if (event.type === "text_delta") {
          completionChars += event.delta.length;
          updateLastAssistant((msg) => ({
            ...msg,
            content: msg.content + event.delta,
          }));
          return;
        }

        // The loop takes back streamed text that turned out to be narration
        // before a tool call, or a reply it's retrying.
        if (event.type === "usage") {
          recordUsage(event);
          return;
        }

        if (event.type === "text_retract") {
          completionChars = Math.max(0, completionChars - event.chars);
          updateLastAssistant((msg) => ({
            ...msg,
            content: msg.content.slice(0, Math.max(0, msg.content.length - event.chars)),
          }));
          return;
        }

        if (event.type === "notice") {
          updateLastAssistant((msg) => ({ ...msg, content: `${msg.content}> ${event.message}\n\n` }));
          return;
        }

        if (event.type === "model_fallback") {
          const note = `\n\n> ⚡ ${event.from} was unavailable (${event.reason}) — continuing with **${event.to}**.\n`;
          completionChars += note.length;
          updateLastAssistant((msg) => ({
            ...msg,
            content: msg.content + note,
          }));
          return;
        }

        if (event.type === "error") {
          streamHadError = true;
          setError(
            event.code === "max_iterations" ? i18n.t("panels.agent.pausedSteps", { n: PAUSE_AFTER_STEPS })
            : event.code === "going_in_circles" ? i18n.t("panels.agent.goingInCircles", { n: REPEATS_BEFORE_STOP })
            : event.message,
          );
          updateLastAssistant((msg) => ({
            ...msg,
            toolCalls: (msg.toolCalls ?? []).map((tc) =>
              tc.status === "running" ? { ...tc, status: "error" as const } : tc
            ),
          }));
        }
      });

      // The agent is done with the browser: its strip and its hold on the
      // agent tabs mustn't last through auto-verify.
      endBrowserRuns();

      const verifyCommands = parseCommandList(autoVerifyCommands);
      // Failing checks from auto-verify, for test-and-fix.
      const verifyFailures: VerifyFailure[] = [];
      const verifyCommandByCallId = new Map<string, string>();
      if (
        !staleStream() &&
        !streamHadError &&
        wroteFiles &&
        autoVerifyEnabled &&
        workspaceRoot
      ) {
        addMessage({
          id: `verify-${Date.now()}`,
          role: "assistant",
          content: "",
          toolCalls: [],
        });

        const verifyRes = await fetch("/api/agent/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceRoot,
            commands: verifyCommands,
          }),
          signal: abort.signal,
        });
        if (!verifyRes.ok) {
          throw new Error(await verifyRes.text().catch(() => `Verify request failed (${verifyRes.status})`));
        }

        await consumeSse(verifyRes, async (event) => {
          if (staleStream()) return;
          if (event.type === "tool_call") {
            if (typeof event.args.command === "string") verifyCommandByCallId.set(event.callId, event.args.command);
            updateLastAssistant((msg) => ({
              ...msg,
              toolCalls: [
                ...(msg.toolCalls ?? []),
                {
                  callId: event.callId,
                  tool: event.tool,
                  args: event.args,
                  status: "running" as const,
                },
              ],
            }));
            return;
          }

          if (event.type === "tool_progress") {
            setLiveTerminalOutput((prev) => {
              const next = prev + event.chunk;
              const lines = next.split("\n");
              if (lines.length > 500) return lines.slice(-500).join("\n");
              return next;
            });
            updateLastAssistant((msg) => ({
              ...msg,
              toolCalls: (msg.toolCalls ?? []).map((tc) =>
                tc.callId === event.callId
                  ? { ...tc, liveOutput: (tc.liveOutput ?? "") + event.chunk }
                  : tc
              ),
            }));
            return;
          }

          if (event.type === "tool_result") {
            setLiveTerminalOutput("");
            if (verifyCommandFailed(event.output)) {
              verifyFailures.push({ command: verifyCommandByCallId.get(event.callId) ?? "check", output: event.output });
            }
            updateLastAssistant((msg) => ({
              ...msg,
              toolCalls: (msg.toolCalls ?? []).map((tc) =>
                tc.callId === event.callId
                  ? { ...tc, status: "done" as const, output: event.output }
                  : tc
              ),
            }));
            return;
          }

          if (event.type === "text_delta") {
            updateLastAssistant((msg) => ({
              ...msg,
              content: msg.content + event.delta,
            }));
            return;
          }

          if (event.type === "error") {
            streamHadError = true;
            setError(event.message);
            updateLastAssistant((msg) => ({
              ...msg,
              toolCalls: (msg.toolCalls ?? []).map((tc) =>
                tc.status === "running" ? { ...tc, status: "error" as const } : tc
              ),
            }));
          }
        });

        if (verifyFailures.length > 0) needsUser = true;
        // Test-and-fix: give the failures back to the agent, up to the limit.
        if (verifyFailures.length > 0 && autoFixEnabled && !staleStream()) {
          const done = opts?.autoFixAttempt ?? 0;
          if (done < MAX_AUTO_FIX_ATTEMPTS) {
            nextAutoFix = { prompt: buildAutoFixPrompt(verifyFailures, done + 1), attempt: done + 1 };
            updateLastAssistant((msg) => ({
              ...msg,
              content: `${msg.content} Sending the failures back to the agent to fix (attempt ${done + 1} of ${MAX_AUTO_FIX_ATTEMPTS}).`,
            }));
          } else {
            updateLastAssistant((msg) => ({
              ...msg,
              content: `${msg.content} The agent tried to fix this ${MAX_AUTO_FIX_ATTEMPTS} times; the checks still fail, so it's over to you.`,
            }));
          }
        }
      }

      if (real.seen) {
        // Every model call in the run counts: an agent run re-sends the
        // conversation on each step, so this is what was actually used.
        onUsage?.({
          promptTokens: real.input,
          completionTokens: real.output,
          totalTokens: real.input + real.output,
          source: "actual",
          contextTokens: real.lastInput,
          ...(real.costKnown ? { costUsd: real.cost } : {}),
        });
      } else {
        const completionEstimate = Math.max(0, Math.ceil(completionChars / 4));
        onUsage?.({
          promptTokens: promptEstimate,
          completionTokens: completionEstimate,
          totalTokens: promptEstimate + completionEstimate,
          source: "estimated",
          contextTokens: promptEstimate,
        });
      }
    } catch (err) {
      streamHadError = true;
      if (err instanceof Error && err.name !== "AbortError") {
        setError(err.message);
      }
    } finally {
      // Done, failed or stopped: the main process drops the run (and its strip).
      endBrowserRuns();
      // Only the current stream owns the running flags: a superseded one
      // (stop / conversation switch already reset them) must not clear the
      // flags of a newer run that started meanwhile.
      if (gen === streamGenRef.current) {
        isRunningRef.current = false;
        setIsRunning(false);
        // Test-and-fix: start the follow-up turn once this one has fully
        // ended, unless something else started (the user typed, switched
        // conversation or stopped) in the meantime.
        const fix = nextAutoFix;
        if (fix) {
          setTimeout(() => {
            if (gen !== streamGenRef.current || isRunningRef.current) {
              announceEnd(false);
              return;
            }
            void ownSendRef.current(fix.prompt, { autoFixAttempt: fix.attempt });
          }, 0);
        }
      }
      if (!nextAutoFix || gen !== streamGenRef.current) announceEnd(!streamHadError && !needsUser);
    }
  }, [provider, model, workspaceRoot, conversationId, memory, mcpServers, planMode, liteAgentMode, safetyProfile, autoVerifyCommands, autoVerifyEnabled, autoFixEnabled, parseCommandList, estimateTokens, onUsage]);
  // For the turns that follow a run by themselves (test-and-fix, a queued
  // message). While another conversation is shown, `send` has that one's model
  // and id, so this keeps the run's own.
  const ownSendRef = useRef(send);
  if (conversationId === runConvRef.current) ownSendRef.current = send;

  const stop = useCallback(() => {
    const wasRunning = isRunningRef.current;
    streamGenRef.current++;
    abortRef.current?.abort();
    isRunningRef.current = false;
    setIsRunning(false);
    // The aborted stream's handlers are now no-ops, so nothing else would ever
    // move its in-flight tool calls out of "running".
    if (wasRunning) {
      setMessages((prev) => cancelInFlightToolCalls(prev, STOP_CANCEL_NOTE));
    }
  }, []);

  // The browser strip's Stop button (AgentBrowserBar) stops the agent like the input bar's.
  useEffect(() => {
    const onStop = () => stop();
    window.addEventListener("marven:agent-stop", onStop);
    return () => window.removeEventListener("marven:agent-stop", onStop);
  }, [stop]);

  // Abort any in-flight stream if the consuming component unmounts, so the
  // fetch/SSE reader doesn't keep running and calling setState after teardown.
  useEffect(() => () => abortRef.current?.abort(), []);

  const clearMessages = useCallback(() => {
    messagesRef.current = [];
    setMessages([]);
    setError(null);
  }, []);

  /** Changes the thread in place (bringing back older messages); a running turn carries on. */
  const updateMessages = useCallback((change: (current: AgentMessage[]) => AgentMessage[]) => {
    setMessages(change);
  }, []);

  // Used when switching between agent conversations — aborts any in-flight
  // stream first (bumping the generation so its queued handlers no-op) and
  // restores the full message thread of the conversation we're switching to.
  //
  // Returns the OUTGOING thread when a run was aborted by this call, with its
  // in-flight tool calls marked cancelled, so the caller can save it to the
  // outgoing conversation (otherwise the partial output would be lost and the
  // tool calls saved as "running" forever). Returns null when nothing was
  // running.
  const loadMessages = useCallback((next: AgentMessage[]): AgentMessage[] | null => {
    const outgoing = isRunningRef.current
      ? cancelInFlightToolCalls(messagesRef.current, SWITCH_CANCEL_NOTE)
      : null;
    streamGenRef.current++;
    abortRef.current?.abort();
    isRunningRef.current = false;
    setIsRunning(false);
    messagesRef.current = next;
    setMessages(next);
    setError(null);
    setLiveTerminalOutput("");
    setCheckpoints([]);
    return outgoing;
  }, []);

  const injectAssistantMessage = useCallback((content: string) => {
    const msg: AgentMessage = {
      id: `sys-${Date.now()}`,
      role: "assistant",
      content,
      toolCalls: [],
    };
    setMessages((prev) => [...prev, msg]);
  }, []);

  const approve = useCallback(async (callId: string, accept: boolean, scope?: ApprovalScope) => {
    // Plan approvals are handled client-side — no HTTP round-trip needed
    if (planPendingCallIdRef.current === callId) {
      planPendingCallIdRef.current = null;
      updateLastAssistant((msg) => ({
        ...msg,
        toolCalls: (msg.toolCalls ?? []).map((tc) =>
          tc.callId === callId
            ? { ...tc, status: accept ? ("done" as const) : ("rejected" as const) }
            : tc
        ),
      }));
      if (!accept) return;
      // Re-trigger the agent with planMode=false so it executes instead of planning
      planModeOverrideRef.current = false;
      await send("Plan approved. Please proceed with execution step by step.");
      return;
    }

    // An accepted call runs on; without this its result would find it still
    // awaiting approval and show it as rejected.
    if (accept) {
      updateLastAssistant((msg) => ({
        ...msg,
        toolCalls: (msg.toolCalls ?? []).map((tc) =>
          tc.callId === callId && tc.status === "awaiting_approval" ? { ...tc, status: "running" as const } : tc
        ),
      }));
    }
    // The server didn't take the approval (e.g. the run had already ended), so
    // the call isn't running on: put the card back so the result that follows
    // is labelled for what happened. Only if no result has landed meanwhile.
    const undoRunning = () => {
      if (!accept) return;
      updateLastAssistant((msg) => ({
        ...msg,
        toolCalls: (msg.toolCalls ?? []).map((tc) =>
          tc.callId === callId && tc.status === "running" ? { ...tc, status: "awaiting_approval" as const } : tc
        ),
      }));
    };
    let res: Response;
    try {
      res = await fetch("/api/agent/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callId, accept, ...(scope ? { scope } : {}) }),
      });
    } catch (err) {
      undoRunning();
      throw err;
    }
    if (!res.ok) {
      undoRunning();
      const data = await res.json().catch(() => ({}));
      console.error("[approve] failed:", res.status, data);
    }
  }, [send]);

  /** Carries on with a turn that was stopped by a read-only folder, now that the user has allowed edits. */
  const resumeBlocked = useCallback((prompt: string, access: AgentSafetyProfile) => {
    // A plan that was already approved isn't asked for again.
    planModeOverrideRef.current = lastPlanModeRef.current;
    return send(prompt, { safetyProfile: access });
  }, [send]);

  return {
    messages, isRunning, error, send, resumeBlocked, stop, clearMessages, updateMessages, loadMessages, injectAssistantMessage,
    liveTerminalOutput, checkpoints, approve,
  };
}
