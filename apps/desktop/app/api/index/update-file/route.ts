import { NextRequest, NextResponse } from "next/server";
import { approvedIndexRoot, indexFilePath } from "../_root";
import { getIndexer, isEnabled } from "../_state";

interface Body {
  workspaceRoot?: string;
  // Either absolute path or workspace-relative — we resolve against
  // workspaceRoot when relative.
  path?: string;
}

export async function POST(req: NextRequest) {
  if (!isEnabled()) return NextResponse.json({ ok: false, disabled: true });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const approved = approvedIndexRoot(body.workspaceRoot);
  if ("error" in approved) return approved.error;
  const workspaceRoot = approved.root;
  const rel = body.path?.trim();
  if (!rel) {
    return NextResponse.json({ error: "path is required" }, { status: 400 });
  }
  const abs = indexFilePath(workspaceRoot, rel);
  if (!abs) return NextResponse.json({ error: "Path outside workspace" }, { status: 400 });
  try {
    await getIndexer(workspaceRoot).updateFile(abs);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
