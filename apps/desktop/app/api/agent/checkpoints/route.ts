import { NextRequest, NextResponse } from "next/server";
import { writeFile, unlink, readFile } from "fs/promises";
import path from "path";
import { assertRealpathInsideWorkspace } from "@/lib/workspacePaths";
import { getActiveWorkspaceRoot } from "@/lib/workspaceState";
import {
  CHECKPOINT_TOO_LARGE,
  getCheckpoint,
  getCheckpointWorkspaceRoot,
  listCheckpoints,
  listTurns,
  checkUndoTurn,
  dropTurn,
} from "@/lib/agent/checkpointStore";

function ownedCheckpointPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  // Validate against the checkpoint's OWN recorded workspace rather than
  // whichever conversation is currently active — with multiple agent
  // conversations pinned to different folders, the global active root would
  // make reverts 403 depending on which conversation was opened last.
  const root = getCheckpointWorkspaceRoot(value) || getActiveWorkspaceRoot();
  if (!root) return null;

  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(value);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) return null;
  try {
    assertRealpathInsideWorkspace(resolvedRoot, resolved);
    return resolved;
  } catch {
    return null;
  }
}

export async function GET(req?: NextRequest) {
  // With ?workspaceRoot=…: that folder's turns, newest first, each as one diff.
  const root = req?.nextUrl?.searchParams.get("workspaceRoot");
  if (root) {
    const turns = listTurns(path.resolve(root))
      .map((t) => ({ ...t, files: t.files.filter((f) => ownedCheckpointPath(f.path) === path.resolve(f.path)) }))
      .filter((t) => t.files.length > 0);
    return NextResponse.json({ turns });
  }
  const items = listCheckpoints()
    .map((checkpointPath) => {
      const safePath = ownedCheckpointPath(checkpointPath);
      return safePath ? { path: safePath, before: getCheckpoint(safePath) } : null;
    })
    .filter((item): item is { path: string; before: string | null | undefined } => item !== null)
    .filter((item) => item.before !== undefined);
  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { path: requestedPath, action } = body as { path: string; action: "revert" | "undo-turn" };
  if (action === "undo-turn") return undoTurn(body as { turnId?: unknown; force?: unknown });
  if (action !== "revert") {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
  const safePath = ownedCheckpointPath(requestedPath);
  if (!safePath) {
    return NextResponse.json({ error: "Checkpoint path is outside the active workspace" }, { status: 403 });
  }
  const before = getCheckpoint(safePath);
  if (before === undefined) {
    return NextResponse.json({ error: "No checkpoint for that path" }, { status: 404 });
  }
  if (before === CHECKPOINT_TOO_LARGE) {
    return NextResponse.json({ error: "This file is too large to restore from a checkpoint" }, { status: 409 });
  }
  try {
    if (before === null) {
      await unlink(safePath);
    } else {
      await writeFile(safePath, before, "utf8");
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

async function currentContent(p: string): Promise<string | null> {
  try {
    return await readFile(p, "utf8");
  } catch {
    return null;
  }
}

// Put every file a turn changed back the way it was before the turn. Files
// edited since the turn ended are listed first, and only overwritten when the
// caller says so (force).
async function undoTurn(body: { turnId?: unknown; force?: unknown }) {
  if (typeof body.turnId !== "string") {
    return NextResponse.json({ error: "turnId is required" }, { status: 400 });
  }
  const check = checkUndoTurn(body.turnId);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const files: { path: string; before: string | null; after?: string | null }[] = [];
  for (const f of check.turn.files) {
    const safe = ownedCheckpointPath(f.path);
    if (!safe) {
      return NextResponse.json({ error: "Checkpoint path is outside the active workspace" }, { status: 403 });
    }
    files.push({ ...f, path: safe });
  }

  const tooLarge = files.filter((f) => f.before === CHECKPOINT_TOO_LARGE).map((f) => f.path);
  const restorable = files.filter((f) => f.before !== CHECKPOINT_TOO_LARGE);

  if (body.force !== true) {
    const changedSince: string[] = [];
    for (const f of restorable) {
      if (f.after === undefined || f.after === CHECKPOINT_TOO_LARGE) continue;
      if ((await currentContent(f.path)) !== f.after) changedSince.push(f.path);
    }
    if (changedSince.length > 0) {
      return NextResponse.json(
        { error: "Some files changed after this turn", changedSince },
        { status: 409 },
      );
    }
  }

  const failed: { path: string; error: string }[] = [];
  for (const f of restorable) {
    try {
      if (f.before === null) await unlink(f.path).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
      else await writeFile(f.path, f.before, "utf8");
    } catch (err) {
      failed.push({ path: f.path, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (failed.length === 0) dropTurn(body.turnId);
  return NextResponse.json(
    { ok: failed.length === 0, restored: restorable.length - failed.length, tooLarge, failed },
    { status: failed.length === 0 ? 200 : 500 },
  );
}
