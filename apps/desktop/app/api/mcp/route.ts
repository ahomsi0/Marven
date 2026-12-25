import { NextRequest, NextResponse } from "next/server";
import { mcpClient } from "@/lib/mcpClient";
import type { MCPServer } from "@/types";
import { crossOriginRejection } from "@/lib/apiGuards";
import { mcpStartRefusal } from "@/lib/mcpTrust";

export async function GET() {
  try {
    return NextResponse.json({ status: mcpClient.getStatus(), errors: mcpClient.getErrors() });
  } catch (err) {
    return NextResponse.json(
      { status: {}, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const rejection = crossOriginRejection(req);
  if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });
  let body: {
    /** "ensure" starts it only if it isn't running; "start" and "restart" replace a running one. */
    action: "ensure" | "start" | "stop" | "restart";
    server: MCPServer;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  if (!body.server || typeof body.server.id !== "string" || typeof body.server.command !== "string" || body.server.command.length > 2000) {
    return NextResponse.json({ ok: false, error: "Invalid MCP server configuration" }, { status: 400 });
  }
  const refusal = body.action === "stop" ? null : mcpStartRefusal(body.server);
  if (refusal) return NextResponse.json({ ok: false, ...refusal }, { status: 403 });

  try {
    if (body.action === "stop") {
      mcpClient.stop(body.server.id);
    } else if (body.action === "ensure") {
      await mcpClient.ensure(body.server);
    } else {
      // "start" or "restart" — start handles both
      await mcpClient.start(body.server);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
