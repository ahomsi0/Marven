import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { runAgentLoop } from "@/lib/agent/loop";
import { defaultAgentModel, makeAgentProviderStep } from "@/lib/agent/providerRouting";
import { agentContextBudget } from "@/lib/agent/contextBudget";
import { TOOL_DEFINITIONS, executeTool } from "@/lib/agent/tools";
import { mcpClient, mcpToolToDefinition } from "@/lib/mcpClient";
import { mcpStartRefusal } from "@/lib/mcpTrust";
import type { AIProvider, InternalMessage, HistoryMessage, MCPServer, ImageAttachment, Mention } from "@/types";
import { classifyTask, type AgentTier } from "@/lib/agent/taskClassifier";
import { makeLiteSystemPrompt, makeFullSystemPrompt } from "@/lib/agent/systemPrompts";
import { loadWorkspaceRules, formatRulesBlock } from "@/lib/agent/rulesFile";
import { listWorkspaceTree } from "@/lib/agent/workspaceTree";
import { resolveMentions } from "@/lib/mentions/resolver";
import { formatContextBlock } from "@/lib/mentions/formatter";
import type { AgentSafetyProfile } from "@/lib/agent/safety";
import { effectiveAgentSafetyProfile } from "@/lib/agent/serverSafetyProfile";
import { readPersistedFallbackChain } from "@/lib/serverSettings";
import { resolveRequestRoot } from "@/lib/workspaceState";
import { BROWSER_PROMPT_SECTION, BROWSER_TOOL_DEFINITIONS } from "@/lib/agent/browserTools";
import { canSeeImages, secretValuesFromEnv } from "@/lib/agent/browserGate";
import { cancelBrowserCalls } from "@/lib/agent/browserBridge";

// apply_patch is in the lite set because write_file can't replace a file too
// large to read whole in one call; patching is the only way to edit those.
const SIMPLE_TOOL_NAMES = ["list_files", "read_file", "write_file", "apply_patch", "search_files"] as const;
const LOCAL_PROVIDERS = ["ollama", "lmstudio", "llamaserver"] as const;

interface StreamRequestBody {
  prompt?: string;
  history?: HistoryMessage[];
  model?: string;
  provider?: AIProvider;
  workspaceRoot?: string;
  conversationId?: string;
  memory?: string;
  mcpServers?: MCPServer[];
  planMode?: boolean;
  attachments?: ImageAttachment[];
  liteAgentMode?: boolean; // true = force lite, false = force standard, undefined = auto
  mentions?: Mention[];
  safetyProfile?: AgentSafetyProfile;
  browsing?: boolean; // Settings → Agent → "Let the agent use the browser"; only sent from the desktop app
}

/** How long a run waits for a connector that isn't running yet. */
const CONNECTOR_WAIT_MS = 15_000;

/** A connector's tools, starting it first if it isn't running (they don't outlive the app). */
async function connectorTools(server: MCPServer) {
  const refusal = mcpStartRefusal(server);
  if (refusal) throw new Error(refusal.error);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      mcpClient.ensure(server).then(() => mcpClient.listTools(server.id)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("still starting")), CONNECTOR_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  let body: StreamRequestBody;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  let prompt = body.prompt?.trim() ?? "";
  const requestedRoot = body.workspaceRoot?.trim() ?? "";

  if (!prompt) {
    return new Response("prompt is required", { status: 400 });
  }
  // The loop treats this root as its sandbox — only honor roots the user
  // actually opened (registered via PATCH /api/workspace/files).
  const workspaceRoot = resolveRequestRoot(requestedRoot) ?? "";
  if (!workspaceRoot) {
    const encoder = new TextEncoder();
    const message = requestedRoot
      ? "Workspace not approved — open the folder via Open Folder first."
      : "No workspace folder open. Click 'Open Folder' to get started.";
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(
          `event: error\ndata: ${JSON.stringify({ code: "workspace_not_set", message })}\n\n`
        ));
        controller.close();
      },
    });
    return new Response(stream, { headers: sseHeaders() });
  }

  const provider = (body.provider ?? "groq") as AIProvider;
  // The approval ladder is enforced from persisted settings, never from a
  // wire-claimed value — otherwise any local caller could send
  // {"safetyProfile":"trusted"} and skip every confirmation prompt.
  const safetyProfile: AgentSafetyProfile = effectiveAgentSafetyProfile(body.safetyProfile, workspaceRoot);

  const model =
    (typeof body.model === "string" && body.model.trim().length > 0
      ? body.model.trim()
      : null) ?? defaultAgentModel(provider);

  const hasImageTurn =
    (body.attachments?.length ?? 0) > 0 ||
    (body.history ?? []).some(
      (m) => m.role === "user" && (m.attachments?.length ?? 0) > 0,
    );

  // ── Tier selection (Adaptive Agent Lite Mode) ─────────────────────────────
  // Override rules:
  //   liteAgentMode === true  → always "simple"
  //   liteAgentMode === false → always "standard"
  //   liteAgentMode === undefined (auto) → local: classifier result; cloud: "standard"
  // When any turn includes images, always use the standard tier — the lite
  // prompt is tool-only and models often deny they can see images even when
  // image parts are present. This applies to all providers (Groq, OpenAI, etc.).
  const isLocalProvider = (LOCAL_PROVIDERS as ReadonlyArray<string>).includes(provider);

  let tier: AgentTier;
  if (hasImageTurn) {
    tier = "standard";
  } else if (body.liteAgentMode === true) {
    tier = "simple";
  } else if (body.liteAgentMode === false) {
    tier = "standard";
  } else {
    // auto
    tier = isLocalProvider ? classifyTask(prompt) : "standard";
  }

  // For the simple tier, embed the workspace file tree so weak models don't
  // hallucinate directories (e.g. writing to a phantom `public/` folder).
  const fileTree =
    tier === "simple" ? await listWorkspaceTree(workspaceRoot) : undefined;

  // Project rules file (MARVEN.md / .marven/rules.md) — repo-specific
  // conventions injected into the system prompt for both tiers.
  const rulesBlock = formatRulesBlock(await loadWorkspaceRules(workspaceRoot));

  // Per-request "now" so the prompt's date/time line is never stale.
  const now = new Date();
  let systemPrompt =
    tier === "simple"
      ? makeLiteSystemPrompt(workspaceRoot, body.memory, fileTree, rulesBlock, now)
      : makeFullSystemPrompt(workspaceRoot, body.memory, rulesBlock, now);

  // Claude Code only gets text; its step tells the model an image is missing.
  if (hasImageTurn && provider !== "claudecode") {
    systemPrompt +=
      "\n\nIMAGE INPUT: One or more user turns include images attached via the API (as image parts in those messages). Inspect them when relevant. Do not claim you cannot view images — they are included in the conversation payload.";
  }

  // Browser tools, never in the lite tier (small local models get the four
  // file tools only).
  const browsing = body.browsing === true && tier === "standard";
  if (browsing) systemPrompt += `\n\n${BROWSER_PROMPT_SECTION}`;
  // Identifies this request's browser calls, so Stop can end exactly them.
  const runId = randomUUID();

  // ── Expand @-mentions into a <context> block prepended to the prompt ─────
  // Files attached whole count as read for the write guard.
  const preReadPaths: string[] = [];
  if (body.mentions && body.mentions.length > 0) {
    try {
      const resolved = await resolveMentions(body.mentions, { workspaceRoot });
      for (const r of resolved) {
        if (r.ok && !r.truncated && r.mention.kind === "file") preReadPaths.push(r.mention.path);
      }
      const ctxBlock = formatContextBlock(resolved);
      if (ctxBlock) {
        prompt = `${ctxBlock}\n\n${prompt}`;
      }
    } catch {
      // Resolution should never throw, but if it does, fall through with the
      // original prompt rather than failing the whole request.
    }
  }

  const history: InternalMessage[] = (body.history ?? []).map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
    ...(m.role === "user" && m.attachments?.length ? { attachments: m.attachments } : {}),
  }));
  history.push({ role: "user", content: prompt, ...(body.attachments?.length ? { attachments: body.attachments } : {}) });

  // LM Studio / llama-server go to the OpenAI-compatible local step; Ollama
  // to its native /api/chat step. All local URLs are read per call.
  const makeProviderStep = makeAgentProviderStep;

  const providerStep = makeProviderStep(provider, model);

  // Failover plan from persisted settings (`agentModelFallbacks`, entries like
  // "groq:llama-3.3-70b-versatile"). The current provider:model is excluded,
  // and duplicates collapse. Empty by default — failover only happens when the
  // user explicitly configured targets (important for Ollama privacy).
  const primaryLabelStr = `${provider}/${model}`;
  const failoverPlan = readPersistedFallbackChain()
    .filter((t) => !(t.provider === provider && t.model === model))
    .filter((t, idx, arr) => arr.findIndex((o) => o.provider === t.provider && o.model === t.model) === idx)
    .map((t) => ({
      label: `${t.provider}/${t.model}`,
      providerStep: (
        msgs: InternalMessage[],
        tools: typeof TOOL_DEFINITIONS,
        signal?: AbortSignal,
        onText?: (delta: string) => void,
        onUsage?: Parameters<ReturnType<typeof makeProviderStep>>[4],
      ) => makeProviderStep(t.provider, t.model)(msgs, tools, signal, onText, onUsage),
    }));

  // Merge MCP tools from enabled servers. Read-only runs get none; in every
  // other profile but "trusted" the loop asks before each MCP call.
  const enabledMcpServers = (body.mcpServers ?? []).filter((s) => s.enabled);
  const safeMcpServers = safetyProfile === "read-only" ? [] : enabledMcpServers;
  const baseToolDefs =
    tier === "simple"
      ? TOOL_DEFINITIONS.filter((t) => (SIMPLE_TOOL_NAMES as ReadonlyArray<string>).includes(t.name))
      : [...TOOL_DEFINITIONS];
  const allTools = [...baseToolDefs, ...(browsing ? BROWSER_TOOL_DEFINITIONS : [])];
  const mcpToolOwners = new Map<string, string>(); // namespaced tool name → server id
  const mcpToolInfo = new Map<string, { server: string; tool: string }>(); // namespaced name → what the approval card names

  // Connectors that couldn't be reached. Said out loud: a run that quietly
  // lacks a tool looks like an agent that doesn't know how to use it.
  const missingConnectors: string[] = [];
  const connected = await Promise.allSettled(safeMcpServers.map((server) => connectorTools(server)));
  for (const [i, server] of safeMcpServers.entries()) {
    const found = connected[i];
    if (found.status === "rejected") {
      const reason = found.reason instanceof Error ? found.reason.message : String(found.reason);
      missingConnectors.push(`${server.name} (${reason.split("\n")[0].slice(0, 200)})`);
      continue;
    }
    for (const tool of found.value) {
      const def = mcpToolToDefinition(server.name, tool);
      allTools.push(def);
      mcpToolOwners.set(def.name, server.id);
      mcpToolInfo.set(def.name, { server: server.name, tool: tool.name });
    }
  }
  if (missingConnectors.length > 0) {
    systemPrompt += `\n\nThese connectors are not available in this run, so you have none of their tools: ${missingConnectors.join("; ")}. If the task needs one, say so.`;
  }

  // Provider keys the agent must never send out (browser pages, fetch_url URLs).
  const secrets = secretValuesFromEnv(process.env);

  const encoder = new TextEncoder();

  // Set once the consumer goes away (client abort / navigation). Every emit
  // afterwards becomes a no-op and the agent loop stops early instead of
  // continuing to make paid provider calls nobody will read.
  let consumerGone = false;
  // Stop: aborting this cancels the provider request, a running command and
  // a pending approval inside the loop, not just the events after them.
  const runAbort = new AbortController();
  const endRun = () => {
    consumerGone = true;
    cancelBrowserCalls(runId);
    runAbort.abort();
  };

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: string, data: unknown) => {
        if (consumerGone) return;
        try {
          controller.enqueue(encoder.encode(
            `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
          ));
        } catch {
          // Enqueue after cancel throws — treat as disconnect.
          endRun();
        }
      };

      const onProgress = (callId: string, chunk: string) => {
        emit("tool_progress", { type: "tool_progress", callId, chunk });
      };

      const onDisconnect = endRun;
      if (req.signal.aborted) endRun();
      req.signal.addEventListener("abort", onDisconnect, { once: true });

      if (missingConnectors.length > 0) {
        emit("notice", { type: "notice", message: `Not connected, so the agent can't use it: ${missingConnectors.join("; ")}. Reconnect in Settings → Connectors.` });
      }
      try {
        for await (const event of runAgentLoop({
          messages: history,
          tools: allTools,
          workspaceRoot,
          memory: body.memory,   // loop fallback only — systemPrompt already embeds memory
          systemPrompt,
          providerStep,
          onProgress,
          planMode: body.planMode ?? false,
          // Replies appear as the model writes them.
          streamText: true,
          preReadPaths,
          safetyProfile,
          currentSafetyProfile: () => effectiveAgentSafetyProfile(body.safetyProfile, workspaceRoot),
          failoverPlan,
          primaryLabel: primaryLabelStr,
          contextBudgetTokens: agentContextBudget(provider),
          signal: runAbort.signal,
          mcpTools: mcpToolInfo,
          secrets,
          browser: browsing
            ? { runId, canSeeImages: canSeeImages(provider, model), secrets }
            : undefined,
          executeToolFn: async (name, args, root, onProgressCb, recentReads, _memoryContext, toolOptions) => {
            // Route MCP tools to the MCP client
            const mcpServerId = mcpToolOwners.get(name);
            if (mcpServerId) {
              // The server's own tool name: the namespaced one may have been
              // cleaned up to fit provider naming rules.
              const toolName = mcpToolInfo.get(name)?.tool ?? name.split("__").slice(1).join("__");
              try {
                return await mcpClient.callTool(mcpServerId, toolName, args);
              } catch (err) {
                return `MCP tool error: ${err instanceof Error ? err.message : String(err)}`;
              }
            }
            // Built-in tools
            return executeTool(name, args, root, onProgressCb, recentReads, {
              workspaceRoot: root,
              conversationId: body.conversationId,
            }, toolOptions);
          },
        })) {
          if (consumerGone || req.signal.aborted) break;
          emit(event.type, event);
        }
      } catch (err) {
        emit("error", {
          code: "unexpected",
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        cancelBrowserCalls(runId);
        req.signal.removeEventListener("abort", onDisconnect);
        try { controller.close(); } catch { /* already closed/cancelled */ }
      }
    },
    cancel() {
      endRun();
    },
  });

  return new Response(stream, { headers: sseHeaders() });
}

function sseHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
  };
}
