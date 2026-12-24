import { NextRequest, NextResponse } from "next/server";
import { crossOriginRejection } from "@/lib/apiGuards";
import { getConversationStore, type AgentSessionDoc } from "@/lib/serverConversationStore";

/**
 * Agent threads (with their open tabs and unsaved edits), next to the
 * conversations they belong to in SQLite.
 *
 * GET → { sessions: { [conversationId]: session } }
 * PUT → body { sessions }: stores the given ones (usually only what changed).
 *       A copy older than the stored one is ignored. There is no delete here:
 *       deleting the conversation removes its thread too.
 */

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function GET(req: NextRequest) {
  const rejection = crossOriginRejection(req);
  if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });
  try {
    return NextResponse.json({ sessions: getConversationStore().listAgentSessions() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load agent threads" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const rejection = crossOriginRejection(req);
  if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });
  const body = await req.json().catch(() => null);
  if (!isRecord(body) || !isRecord(body.sessions)) {
    return NextResponse.json({ error: "sessions object required" }, { status: 400 });
  }
  const valid = Object.entries(body.sessions).filter(([, s]) => isRecord(s) && Array.isArray(s.messages));
  try {
    getConversationStore().upsertAgentSessions(Object.fromEntries(valid) as Record<string, AgentSessionDoc>);
    return NextResponse.json({ ok: true, count: valid.length });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save agent threads" }, { status: 500 });
  }
}
