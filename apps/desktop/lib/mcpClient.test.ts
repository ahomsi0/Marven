import { mkdtempSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mcpClient } from "./mcpClient";

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), "marven-mcp-")); });
afterEach(() => {
  mcpClient.stop("s");
  rmSync(dir, { recursive: true, force: true });
});

/** A small MCP server that logs each start. */
function server(body = "") {
  const file = path.join(dir, "server.cjs");
  writeFileSync(file, `
    require("fs").appendFileSync(${JSON.stringify(path.join(dir, "starts"))}, "x");
    ${body}
    require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const m = JSON.parse(line);
      if (m.id === undefined) return;
      if (m.method === "tools/call") process.exit(0);
      console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [{ name: "hi", inputSchema: { type: "object" } }] } : {} }));
    });`);
  return { id: "s", name: "s", command: `"${process.execPath}" "${file}"`, enabled: true, trusted: true };
}
const starts = async () => (await import("fs")).readFileSync(path.join(dir, "starts"), "utf8").length;

it("starts a server once however many callers need it, and again after it stops", async () => {
  const s = server();
  await Promise.all([mcpClient.ensure(s), mcpClient.ensure(s)]);
  await mcpClient.ensure(s);
  expect(await starts()).toBe(1);
  expect(mcpClient.getStatus()).toEqual({ s: "connected" });
  expect(await mcpClient.listTools("s")).toHaveLength(1);

  await expect(mcpClient.callTool("s", "hi", {})).rejects.toThrow();
  expect(mcpClient.getStatus()).toEqual({});
  expect(mcpClient.getErrors()).toEqual({ s: "The server stopped." });
  await mcpClient.ensure(s);
  expect(await starts()).toBe(2);
  expect(mcpClient.getErrors()).toEqual({});
});

it("keeps the reason a server didn't start", async () => {
  await expect(mcpClient.ensure(server('console.error("\\u001b[31mno such database\\u001b[39m\\n    at x (y.js:1)"); process.exit(1);'))).rejects.toThrow();
  expect(mcpClient.getErrors().s).toMatch(/no such database$/);
});
