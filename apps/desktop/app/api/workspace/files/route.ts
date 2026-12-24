import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import {
  getActiveWorkspaceRoot,
  setActiveWorkspaceRoot,
  resolveRequestRoot,
  WorkspaceNotApprovedError,
  workspaceErrorStatus,
} from "@/lib/workspaceState";
import { resolveWorkspacePath } from "@/lib/workspacePaths";
import { fileVersion, isUtf8Text } from "@/lib/fileVersion";

function getRoot(bodyRoot?: string): string {
  const root = resolveRequestRoot(bodyRoot);
  if (!root) {
    throw bodyRoot?.trim()
      ? new WorkspaceNotApprovedError()
      : new Error("No workspace folder open.");
  }
  return root;
}

function errorStatus(message: string): number {
  if (message === "Path outside workspace") return 400;
  if (message === "No workspace folder open.") return 400;
  if (message.startsWith("Workspace not approved")) return 403;
  return 500;
}

type FileEntry = { path: string; name: string; type: "file" | "folder" };

// Folders we show in the tree but don't recurse into (their contents are listed
// shallowly — one level deep — so the user can see they exist without exploding
// the listing on huge dependency directories).
const SHALLOW_DIRS = new Set([
  "node_modules", ".git", ".next", "dist", "build", ".turbo", ".vercel",
  ".cache", "target", "vendor", ".venv", "__pycache__",
]);

// Hard caps so a pathological workspace can't hang the route or exhaust
// memory serializing one giant JSON response.
const MAX_LIST_DEPTH = 16;
const MAX_LIST_ENTRIES = 20_000;

async function listRecursive(
  dir: string,
  base: string,
  shallow = false,
  depth = 0,
  budget = { remaining: MAX_LIST_ENTRIES },
): Promise<FileEntry[]> {
  if (depth > MAX_LIST_DEPTH || budget.remaining <= 0) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: FileEntry[] = [];
  for (const entry of entries) {
    if (budget.remaining <= 0) break;
    budget.remaining--;
    const rel = path.relative(base, path.join(dir, entry.name));
    if (entry.isDirectory()) {
      results.push({ path: rel, name: entry.name, type: "folder" });
      if (shallow) continue;
      try {
        const childShallow = SHALLOW_DIRS.has(entry.name);
        const nested = await listRecursive(path.join(dir, entry.name), base, childShallow, depth + 1, budget);
        results.push(...nested);
      } catch {
        // Unreadable subdirectory (permissions, stale symlink, etc.) — show the
        // folder node but skip its contents rather than failing the whole listing.
      }
    } else {
      results.push({ path: rel, name: entry.name, type: "file" });
    }
  }
  return results;
}

/** Lists a folder: `?root=` when given (it must be approved), else the active one. */
export async function GET(req: NextRequest) {
  const requested = new URL(req.url).searchParams.get("root");
  const root = resolveRequestRoot(requested);
  if (!root) {
    return requested?.trim()
      ? NextResponse.json({ error: new WorkspaceNotApprovedError().message }, { status: 403 })
      : NextResponse.json({ root: null, files: [] });
  }
  try {
    const files = await listRecursive(root, root);
    return NextResponse.json({ root, files });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Makes a folder the active workspace, or (`root: null`) closes the active one. */
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    if (body.root === null) {
      setActiveWorkspaceRoot(null);
      return NextResponse.json({ ok: true, root: null });
    }
    const root = typeof body.root === "string" ? body.root.trim() : "";
    if (!root) return NextResponse.json({ error: "root is required" }, { status: 400 });

    const stat = await fs.stat(root).catch(() => null);
    if (!stat?.isDirectory()) {
      return NextResponse.json({ error: `"${root}" is not a valid directory` }, { status: 400 });
    }
    setActiveWorkspaceRoot(root);
    return NextResponse.json({ ok: true, root: getActiveWorkspaceRoot() });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const targetPath = typeof body.path === "string" ? body.path : "";
    const bodyRoot = typeof body.root === "string" ? body.root : undefined;
    if (!targetPath.trim()) return NextResponse.json({ error: "path is required" }, { status: 400 });

    const root = getRoot(bodyRoot);
    const abs = resolveWorkspacePath(root, targetPath);

    const bytes = await fs.readFile(abs);
    return NextResponse.json({
      path: targetPath,
      content: bytes.toString("utf-8"),
      version: fileVersion(bytes),
      editable: isUtf8Text(bytes),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read file.";
    return NextResponse.json({ error: message }, { status: errorStatus(message) });
  }
}

/**
 * Saves a text file. `baseVersion` is the version the caller's text started
 * from: when the file on disk is no longer that version, nothing is written
 * and the answer is 409, so the user can decide which copy to keep.
 */
export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const targetPath = typeof body.path === "string" ? body.path : "";
    const bodyRoot = typeof body.root === "string" ? body.root : undefined;
    const baseVersion = typeof body.baseVersion === "string" ? body.baseVersion : null;
    if (!targetPath.trim()) return NextResponse.json({ error: "path is required" }, { status: 400 });
    // A missing content must not be taken as "make this file empty".
    if (typeof body.content !== "string") return NextResponse.json({ error: "content is required" }, { status: 400 });
    const next = Buffer.from(body.content, "utf-8");

    const root = getRoot(bodyRoot);
    const abs = resolveWorkspacePath(root, targetPath);

    const current = await fs.readFile(abs).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null; // a new file, or one deleted meanwhile
      throw error;
    });
    if (current && !isUtf8Text(current)) {
      return NextResponse.json({ error: "This isn't a text file, so it wasn't saved.", code: "not-text" }, { status: 415 });
    }
    if (current && baseVersion !== null && fileVersion(current) !== baseVersion && !current.equals(next)) {
      return NextResponse.json({ error: "The file changed on disk since it was opened.", code: "conflict" }, { status: 409 });
    }

    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, next);
    return NextResponse.json({ ok: true, version: fileVersion(next) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not write file.";
    return NextResponse.json({ error: message }, { status: errorStatus(message) });
  }
}
