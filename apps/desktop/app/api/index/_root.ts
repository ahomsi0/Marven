import { NextResponse } from "next/server";
import { resolveRequestRoot } from "@/lib/workspaceState";
import { resolveWorkspacePath } from "@/lib/workspacePaths";

/**
 * The workspace root an index request names, if the user opened that folder in
 * Marven (the same approval every other workspace route requires). Otherwise
 * an error response: 400 when no root was given, 403 when it isn't approved.
 */
export function approvedIndexRoot(raw: unknown): { root: string } | { error: NextResponse } {
  const given = typeof raw === "string" ? raw.trim() : "";
  if (!given) return { error: NextResponse.json({ error: "workspaceRoot is required" }, { status: 400 }) };
  const root = resolveRequestRoot(given);
  if (!root) {
    return {
      error: NextResponse.json(
        { error: "Workspace not approved — open the folder via Open Folder first." },
        { status: 403 },
      ),
    };
  }
  return { root };
}

/** A file path inside `root` (relative or absolute), or null when it escapes. */
export function indexFilePath(root: string, rel: string): string | null {
  try {
    return resolveWorkspacePath(root, rel);
  } catch {
    return null;
  }
}
