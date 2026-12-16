import { NextRequest, NextResponse } from "next/server";
import { readFile, writeFile } from "fs/promises";
import {
  resolveRequestRoot,
  WorkspaceNotApprovedError,
  workspaceErrorStatus,
} from "@/lib/workspaceState";
import { resolveWorkspacePath } from "@/lib/workspacePaths";
import { crossOriginRejection } from "@/lib/apiGuards";
import { searchText } from "@/lib/textSearch";

interface ReplaceRequest {
  query: string;
  replacement: string;
  caseSensitive?: boolean;
  regex?: boolean;
  files?: string[]; // relative paths; if absent, replace in ALL matched files
  workspaceRoot?: string;
}

export async function POST(req: NextRequest) {
  const rejection = crossOriginRejection(req);
  if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });

  let body: ReplaceRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const root = resolveRequestRoot(body.workspaceRoot);
  if (!root) {
    const message = body.workspaceRoot?.trim()
      ? new WorkspaceNotApprovedError().message
      : "No workspace folder open.";
    return NextResponse.json({ error: message }, { status: workspaceErrorStatus(message) });
  }

  const { query, replacement, caseSensitive = false, regex = false, files } = body;
  if (!query) return NextResponse.json({ error: "query is required" }, { status: 400 });

  let pattern: RegExp;
  try {
    pattern = regex
      ? new RegExp(query, caseSensitive ? "g" : "gi")
      : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "g" : "gi");
  } catch {
    return NextResponse.json({ error: "Invalid regex pattern" }, { status: 400 });
  }

  // If no specific files given, discover them by running the search
  let targetFiles = files;
  if (!targetFiles) {
    // Same search as /api/workspace/search (lib/textSearch.ts; works on Windows).
    let found: Awaited<ReturnType<typeof searchText>>;
    try {
      found = await searchText(root, query, { caseSensitive, regex, maxMatches: 100_000 });
    } catch {
      return NextResponse.json({ error: "Search failed" }, { status: 400 });
    }
    targetFiles = [...new Set(found.matches.map((m) => m.path))];
    if (targetFiles.length === 0) return NextResponse.json({ replacedCount: 0, filesModified: [] });
  }

  // Safety net against a runaway auto-discovered replace across the whole tree.
  const MAX_FILES = 2000;
  if (targetFiles.length > MAX_FILES) {
    return NextResponse.json(
      {
        error: `Refusing to replace across ${targetFiles.length} files (limit ${MAX_FILES}). Narrow the search or pass an explicit file list.`,
      },
      { status: 400 },
    );
  }

  const filesModified: string[] = [];
  let replacedCount = 0;

  // ReDoS mitigation: a pathological client-supplied regex can backtrack
  // catastrophically. Bound total synchronous work with a deadline and skip
  // huge files in regex mode — a single replace() can't be interrupted, but
  // this keeps the blast radius of each individual call small.
  const deadline = Date.now() + 10_000;
  const MAX_REGEX_FILE_BYTES = 1_000_000;

  for (const relPath of targetFiles) {
    if (Date.now() > deadline) {
      return NextResponse.json(
        {
          error: "Replace timed out — narrow the query or file list and retry.",
          replacedCount,
          filesModified,
        },
        { status: 408 },
      );
    }
    try {
      if (regex) {
        const stat = await (await import("fs/promises")).stat(
          resolveWorkspacePath(root, relPath),
        );
        if (stat.size > MAX_REGEX_FILE_BYTES) continue;
      }
      const absPath = resolveWorkspacePath(root, relPath);
      const content = await readFile(absPath, "utf8");
      let count = 0;
      const next = content.replace(pattern, (match) => { count++; return replacement; });
      if (count > 0) {
        await writeFile(absPath, next, "utf8");
        filesModified.push(relPath);
        replacedCount += count;
        // Reset regex lastIndex for global patterns
        pattern.lastIndex = 0;
      }
    } catch (error) {
      if (error instanceof Error && error.message === "Path outside workspace") {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      // Skip unreadable files
    }
  }

  return NextResponse.json({ replacedCount, filesModified });
}
