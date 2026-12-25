import { spawn, type ChildProcess } from "child_process";
import type { MCPServer, ToolDefinition, ToolPropertyDef } from "@/types";
import { killProcessTree } from "./agent/agentProcesses";
import { shellInvocation } from "./shellInvocation";
import { sanitizedChildEnv } from "./agent/sanitizedEnv";

/** What a program printed as it failed, without colour codes and stack traces. */
function readableError(output: string): string {
  return output
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .filter((line) => line.trim() && !/^\s+at |^\s*\^+\s*$/.test(line))
    .join("\n")
    .slice(0, 500);
}

interface MCPTool {
  name: string;
  description?: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ServerEntry {
  process: ChildProcess;
  status: "connected" | "connecting";
  buffer: string;
  pending: Map<number, PendingRequest>;
  nextId: number;
}

const TIMEOUT_MS = 30_000;

class MCPClient {
  private servers = new Map<string, ServerEntry>();
  private starting = new Map<string, Promise<void>>();
  /** Why each server that isn't running last failed or stopped. */
  private errors = new Map<string, string>();

  /** Starts the server unless it's already running. */
  async ensure(server: MCPServer): Promise<void> {
    if (this.servers.get(server.id)?.status === "connected") return;
    await this.start(server);
  }

  /** Starts the server, replacing a running one. Callers during a start share it. */
  start(server: MCPServer): Promise<void> {
    const inFlight = this.starting.get(server.id);
    if (inFlight) return inFlight;
    this.errors.delete(server.id);
    const run = this.launch(server)
      .catch((err: unknown) => {
        this.errors.set(server.id, err instanceof Error ? err.message : String(err));
        throw err;
      })
      .finally(() => this.starting.delete(server.id));
    this.starting.set(server.id, run);
    return run;
  }

  private async launch(server: MCPServer): Promise<void> {
    // Kill existing process if restarting, rejecting any pending requests
    const existing = this.servers.get(server.id);
    if (existing) {
      for (const [, req] of existing.pending) {
        clearTimeout(req.timer);
        req.reject(new Error("MCP server restarted"));
      }
      killProcessTree(existing.process, "SIGTERM");
      this.servers.delete(server.id);
    }

    const { shell, args, options } = shellInvocation(server.command);
    const proc = spawn(shell, args, {
      ...options,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: sanitizedChildEnv(),
    });

    const entry: ServerEntry = {
      process: proc,
      status: "connecting",
      buffer: "",
      pending: new Map(),
      nextId: 1,
    };
    this.servers.set(server.id, entry);

    // Without an 'error' listener, a spawn failure (command not found) or an
    // EPIPE on the pipes surfaces as an uncaught exception and takes down
    // the whole Next.js server. Surface it as a normal failure instead.
    let spawnError: Error | null = null;
    const fail = (err: Error) => {
      spawnError = err;
      const e = this.servers.get(server.id);
      if (!e || e.process !== proc) return;
      for (const [, req] of e.pending) {
        clearTimeout(req.timer);
        req.reject(new Error(`MCP server error: ${err.message}`));
      }
      e.pending.clear();
      this.servers.delete(server.id);
    };
    proc.on("error", fail);
    proc.stdin?.on("error", () => {
      // EPIPE writing to a dead server — the exit handler cleans up state.
    });
    proc.stdout?.on("error", () => {});
    proc.stderr?.on("error", () => {});

    proc.stdout!.on("data", (chunk: Buffer) =>
      this.handleData(server.id, chunk.toString())
    );
    proc.on("exit", () => {
      const e = this.servers.get(server.id);
      // Stopped or replaced: the entry is gone, or belongs to the new process.
      if (!e || e.process !== proc) return;
      if (e.status === "connected") this.errors.set(server.id, "The server stopped.");
      for (const [, req] of e.pending) {
        clearTimeout(req.timer);
        req.reject(new Error("MCP server exited unexpectedly"));
      }
      e.pending.clear();
      this.servers.delete(server.id);
    });
    // Capped so a chatty long-lived server can't grow memory without bound.
    let stderrOutput = "";
    proc.stderr!.on("data", (chunk: Buffer) => {
      if (stderrOutput.length < 8_000) stderrOutput += chunk.toString();
    });

    // MCP handshake
    try {
      await this.request(server.id, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "marven", version: "1.0.0" },
      });
    } catch (err) {
      killProcessTree(proc, "SIGTERM");
      this.servers.delete(server.id);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`MCP initialize failed: ${msg}${stderrOutput ? `\nServer stderr: ${readableError(stderrOutput)}` : ""}`);
    }
    const failure = spawnError as unknown as Error | null;
    if (failure) {
      // Async spawn failure raced the handshake — report it cleanly.
      this.stop(server.id);
      throw new Error(`MCP server failed to start: ${failure.message}`);
    }
    this.notify(server.id, "notifications/initialized", {});
    entry.status = "connected";
  }

  stop(id: string): void {
    this.errors.delete(id);
    const entry = this.servers.get(id);
    if (entry) {
      this.servers.delete(id);
      for (const [, req] of entry.pending) {
        clearTimeout(req.timer);
        req.reject(new Error("The server was stopped."));
      }
      killProcessTree(entry.process, "SIGTERM");
    }
  }

  async listTools(id: string): Promise<MCPTool[]> {
    const result = (await this.request(id, "tools/list", {})) as {
      tools: MCPTool[];
    };
    return result.tools ?? [];
  }

  async callTool(
    id: string,
    tool: string,
    args: Record<string, unknown>
  ): Promise<string> {
    const result = (await this.request(id, "tools/call", {
      name: tool,
      arguments: args,
    })) as { content: Array<{ type: string; text?: string }> };
    return (result.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
  }

  getErrors(): Record<string, string> {
    return Object.fromEntries(this.errors);
  }

  getStatus(): Record<string, "connected" | "connecting"> {
    const out: Record<string, "connected" | "connecting"> = {};
    for (const [id, entry] of this.servers) {
      out[id] = entry.status;
    }
    return out;
  }

  private handleData(id: string, chunk: string): void {
    const entry = this.servers.get(id);
    if (!entry) return;
    entry.buffer += chunk;
    const lines = entry.buffer.split("\n");
    entry.buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed) as {
          id?: number;
          result?: unknown;
          error?: { message: string };
        };
        if (msg.id !== undefined) {
          const pending = entry.pending.get(msg.id);
          if (pending) {
            clearTimeout(pending.timer);
            entry.pending.delete(msg.id);
            if (msg.error) pending.reject(new Error(msg.error.message));
            else pending.resolve(msg.result);
          }
        }
      } catch {
        /* ignore non-JSON stdout lines (server startup messages, etc.) */
      }
    }
  }

  private request(id: string, method: string, params: unknown): Promise<unknown> {
    const entry = this.servers.get(id);
    if (!entry) {
      return Promise.reject(new Error(`MCP server ${id} not found`));
    }
    const reqId = entry.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        entry.pending.delete(reqId);
        reject(new Error(`MCP timeout: ${method}`));
      }, TIMEOUT_MS);
      entry.pending.set(reqId, { resolve, reject, timer });
      const msg =
        JSON.stringify({ jsonrpc: "2.0", id: reqId, method, params }) + "\n";
      try {
        entry.process.stdin!.write(msg); // stdin is pipe — guaranteed non-null by spawn options
      } catch (err) {
        // Server died between the lookup above and this write.
        entry.pending.delete(reqId);
        clearTimeout(timer);
        reject(new Error(`MCP write failed: ${err instanceof Error ? err.message : String(err)}`));
      }
    });
  }

  private notify(id: string, method: string, params: unknown): void {
    const entry = this.servers.get(id);
    if (!entry) return;
    const msg = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
    try {
      entry.process.stdin!.write(msg);
    } catch {
      // Dead server — state cleanup happens via exit/error handlers.
    }
  }
}

type JsonSchema = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  items?: JsonSchema | JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

const SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);
const MAX_SCHEMA_DEPTH = 8;

/**
 * One JSON-schema property in the subset providers accept. Nested objects
 * and array items are kept (they used to be dropped, and OpenAI rejects an
 * array with no `items`, failing the whole request).
 */
function convertSchema(schema: JsonSchema | undefined, depth = 0): ToolPropertyDef {
  const s = schema && typeof schema === "object" ? schema : {};
  const declared = (Array.isArray(s.type) ? s.type : [s.type]).find(
    (t): t is string => typeof t === "string" && t !== "null" && SCHEMA_TYPES.has(t),
  );
  const type = (declared === "integer" ? "number" : declared) ??
    (s.properties ? "object" : s.items ? "array" : "string");
  const out: ToolPropertyDef = { type: type as ToolPropertyDef["type"] };
  if (typeof s.description === "string") out.description = s.description;
  if (Array.isArray(s.enum) && s.enum.every((v) => typeof v === "string")) out.enum = s.enum as string[];
  if (type === "array") {
    const item = Array.isArray(s.items) ? s.items[0] : s.items;
    out.items = depth < MAX_SCHEMA_DEPTH ? convertSchema(item, depth + 1) : { type: "string" };
  }
  if (type === "object" && s.properties && depth < MAX_SCHEMA_DEPTH) {
    out.properties = Object.fromEntries(
      Object.entries(s.properties).map(([k, v]) => [k, convertSchema(v, depth + 1)]),
    );
    if (Array.isArray(s.required)) out.required = s.required.filter((r) => typeof r === "string");
  }
  return out;
}

/** Tool names providers accept: letters, digits, _ and -, at most 64 characters. */
function safeToolNamePart(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "mcp";
}

/** Convert an MCP tool schema to a ToolDefinition the agent loop understands */
export function mcpToolToDefinition(serverName: string, tool: MCPTool): ToolDefinition {
  const root = convertSchema({ ...(tool.inputSchema as JsonSchema), type: "object" });
  return {
    name: `${safeToolNamePart(serverName)}__${safeToolNamePart(tool.name)}`.slice(0, 64),
    description: tool.description ?? tool.name,
    parameters: {
      type: "object",
      properties: root.properties ?? {},
      required: root.required ?? [],
    },
  };
}

// Module-level singleton — persists for the lifetime of the Next.js server
// process. globalThis-backed so HMR / route-bundle splitting can't produce a
// second instance (which would spawn duplicate MCP child processes).
const g = globalThis as typeof globalThis & { __marvenMcpClient?: MCPClient };
export const mcpClient = g.__marvenMcpClient ?? new MCPClient();
g.__marvenMcpClient = mcpClient;
