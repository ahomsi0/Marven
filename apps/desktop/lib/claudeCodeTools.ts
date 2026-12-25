// lib/claudeCodeTools.ts — server-side only. Shows Marven's tools to Claude Code.
//
// Claude Code learns about outside tools over MCP, so for the length of one run
// Marven serves a list of its tools on this computer. It's only a list: Claude
// Code stops as soon as Claude asks for a tool (--max-turns 1), and Marven runs
// the call itself, with its own approvals. A call that did arrive is refused.

import { createServer, type IncomingMessage } from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";

export interface ClaudeCodeTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

export const TOOL_PREFIX = "mcp__marven__";
/** Claude accepts tool names of up to 64 characters, prefix included. */
export const MAX_TOOL_NAME = 64 - TOOL_PREFIX.length;

export interface ToolServer {
  /** For --mcp-config. Holds the token, so it belongs in a private file. */
  config: string;
  /** Settles once Claude Code has fetched the list. */
  listed: Promise<void>;
  close: () => void;
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = "";
  req.setEncoding("utf8");
  for await (const chunk of req) body += chunk;
  return body;
}

export async function serveTools(tools: ClaudeCodeTool[]): Promise<ToolServer> {
  const authorization = `Bearer ${randomBytes(24).toString("hex")}`;
  let markListed = () => {};
  const listed = new Promise<void>((resolve) => { markListed = resolve; });

  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== authorization) return void res.writeHead(401).end();
    if (req.method !== "POST") return void res.writeHead(405).end();
    let message: { id?: unknown; method?: string; params?: { protocolVersion?: string } };
    try {
      message = JSON.parse(await readBody(req));
    } catch {
      return void res.writeHead(400).end();
    }
    if (message.id === undefined) return void res.writeHead(202).end(); // a notification
    const reply = (body: object) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...body }));
    switch (message.method) {
      case "initialize":
        return void reply({ result: { protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "marven", version: "1" } } });
      case "tools/list":
        res.once("finish", markListed);
        return void reply({ result: { tools } });
      case "tools/call":
        return void reply({ result: { isError: true, content: [{ type: "text", text: "Not run: Marven runs its tools itself." }] } });
      default:
        return void reply({ error: { code: -32601, message: "Method not found" } });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return {
    config: JSON.stringify({ mcpServers: { marven: { type: "http", url, headers: { Authorization: authorization } } } }),
    listed,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
