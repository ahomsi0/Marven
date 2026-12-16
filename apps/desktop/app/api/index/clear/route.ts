import { NextRequest, NextResponse } from "next/server";
import { clearWorkspace } from "../_state";
import { approvedIndexRoot } from "../_root";

interface Body {
  workspaceRoot?: string;
}

export async function POST(req: NextRequest) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const approved = approvedIndexRoot(body.workspaceRoot);
  if ("error" in approved) return approved.error;
  const workspaceRoot = approved.root;
  try {
    await clearWorkspace(workspaceRoot);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
