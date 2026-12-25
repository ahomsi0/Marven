import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import {
  resolveRequestRoot,
  WorkspaceNotApprovedError,
  workspaceErrorStatus,
} from "@/lib/workspaceState";
import { crossOriginRejection } from "@/lib/apiGuards";
import { assertRealpathInsideWorkspace } from "@/lib/workspacePaths";
import { findDeleted, holdDeleted, restoreDeleted, sweepDeleted } from "@/lib/deletedFiles";

function getRoot(bodyRoot?: string): string {
  const root = resolveRequestRoot(bodyRoot);
  if (!root) {
    throw bodyRoot?.trim()
      ? new WorkspaceNotApprovedError()
      : new Error("No workspace folder open.");
  }
  return root;
}

function safePath(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep) && abs !== root) {
    throw new Error("Path outside workspace");
  }
  assertRealpathInsideWorkspace(root, abs);
  return abs;
}

// Guard against catastrophic deletes: refuse to remove the workspace root
// itself or a filesystem-root-level path, regardless of the supplied root.
function assertDeletable(abs: string, root: string): void {
  const resolved = path.resolve(abs);
  if (resolved === path.resolve(root)) {
    throw new Error("Refusing to delete the workspace root");
  }
  if (path.dirname(resolved) === resolved) {
    throw new Error("Refusing to delete a filesystem root");
  }
}

async function copyRecursive(src: string, dest: string): Promise<void> {
  const stat = await fs.stat(src);
  if (stat.isDirectory()) {
    await fs.mkdir(dest, { recursive: true });
    const entries = await fs.readdir(src, { withFileTypes: true });
    await Promise.all(
      entries.map((e) =>
        copyRecursive(path.join(src, e.name), path.join(dest, e.name))
      )
    );
  } else {
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(src, dest);
  }
}

function deriveCopyPath(rel: string): string {
  const dir = path.dirname(rel);
  const base = path.basename(rel, path.extname(rel));
  const ext = path.extname(rel);
  const prefix = dir === "." ? "" : dir + "/";
  return `${prefix}${base} copy${ext}`;
}

// DELETE — delete a file or folder; the `undo` id returned brings it back (PUT)
export async function DELETE(req: NextRequest) {
  try {
    const rejection = crossOriginRejection(req);
    if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });

    const body = await req.json();
    const targetPath = typeof body.path === "string" ? body.path : "";
    if (!targetPath.trim())
      return NextResponse.json({ error: "path is required" }, { status: 400 });

    const root = getRoot(body.root);
    const abs = safePath(root, targetPath);
    assertDeletable(abs, root);

    const stat = await fs.lstat(abs).catch(() => null);
    if (!stat) return NextResponse.json({ error: "Path not found" }, { status: 404 });

    await sweepDeleted();
    const undo = await holdDeleted(abs, root);
    return NextResponse.json({ ok: true, undo });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete.";
    return NextResponse.json({ error: message }, { status: workspaceErrorStatus(message) });
  }
}

// PUT — bring back something deleted, unless its name is taken again (409)
export async function PUT(req: NextRequest) {
  try {
    const rejection = crossOriginRejection(req);
    if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });

    const { undo } = await req.json();
    const item = await findDeleted(undo);
    if (!item) return NextResponse.json({ error: "Nothing to restore" }, { status: 404 });

    const abs = safePath(getRoot(item.root), item.path);
    if (await fs.lstat(abs).catch(() => null)) {
      return NextResponse.json({ error: "A file with that name exists again" }, { status: 409 });
    }
    await restoreDeleted(undo, abs);
    return NextResponse.json({ ok: true, path: item.path });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not restore.";
    return NextResponse.json({ error: message }, { status: workspaceErrorStatus(message) });
  }
}

// POST — copy (duplicate) a file or folder
export async function POST(req: NextRequest) {
  try {
    const rejection = crossOriginRejection(req);
    if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });

    const body = await req.json();
    const targetPath = typeof body.path === "string" ? body.path : "";
    if (!targetPath.trim())
      return NextResponse.json({ error: "path is required" }, { status: 400 });

    const root = getRoot(body.root);
    const src = safePath(root, targetPath);

    const stat = await fs.stat(src).catch(() => null);
    if (!stat) return NextResponse.json({ error: "Path not found" }, { status: 404 });

    // Find a unique copy name (foo copy.ts, foo copy 2.ts, ...)
    let destRel = deriveCopyPath(targetPath);
    let destAbs = path.resolve(root, destRel);
    let counter = 2;
    while (await fs.stat(destAbs).catch(() => null)) {
      const dir = path.dirname(targetPath);
      const base = path.basename(targetPath, path.extname(targetPath));
      const ext = path.extname(targetPath);
      const prefix = dir === "." ? "" : dir + "/";
      destRel = `${prefix}${base} copy ${counter}${ext}`;
      destAbs = path.resolve(root, destRel);
      counter++;
    }

    await copyRecursive(src, destAbs);
    return NextResponse.json({ ok: true, path: destRel });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not copy.";
    return NextResponse.json({ error: message }, { status: workspaceErrorStatus(message) });
  }
}
