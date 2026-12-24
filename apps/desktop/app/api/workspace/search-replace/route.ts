import { NextRequest, NextResponse } from "next/server";
import { readFile, stat, writeFile } from "fs/promises";
import {
  resolveRequestRoot,
  WorkspaceNotApprovedError,
  workspaceErrorStatus,
} from "@/lib/workspaceState";
import { resolveWorkspacePath } from "@/lib/workspacePaths";
import { crossOriginRejection } from "@/lib/apiGuards";
import { searchText } from "@/lib/textSearch";
import { fileVersion, isUtf8Text } from "@/lib/fileVersion";
import { canUndo, rememberReplace, takeReplace, type ReplacedFile } from "@/lib/replaceUndo";

interface ReplaceRequest {
  query: string;
  replacement: string;
  caseSensitive?: boolean;
  regex?: boolean;
  files?: string[]; // relative paths; if absent, replace in ALL matched files
  workspaceRoot?: string;
  /** Only report what would be replaced. */
  dryRun?: boolean;
  /** Undo the run with this id instead of replacing. */
  undo?: string;
}

/**
 * Replaces line by line, as the search matches: a pattern can't reach across
 * lines and change text the results never showed. Line endings are kept.
 */
function replaceInLines(content: string, pattern: RegExp, replacement: string): { text: string; count: number } {
  let count = 0;
  const text = content
    .split(/(\r?\n)/)
    .map((part, i) => (i % 2 ? part : part.replace(pattern, () => { count++; return replacement; })))
    .join("");
  return { text, count };
}

async function undoReplace(root: string, id: string) {
  const files = takeReplace(root, id);
  if (!files) return NextResponse.json({ error: "This replace can no longer be undone." }, { status: 404 });
  const restored: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    try {
      const abs = resolveWorkspacePath(root, file.path);
      // Edited since: leave it, rather than dropping that edit.
      if (fileVersion(await readFile(abs)) !== file.after) throw new Error("changed");
      await writeFile(abs, file.before);
      restored.push(file.path);
    } catch {
      skipped.push(file.path);
    }
  }
  return NextResponse.json({ restored, skipped });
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

  if (typeof body.undo === "string") return undoReplace(root, body.undo);

  const { query, replacement, caseSensitive = false, regex = false, files } = body;
  if (!query) return NextResponse.json({ error: "query is required" }, { status: 400 });
  // A missing replacement must not be taken as "delete every match".
  if (typeof replacement !== "string") return NextResponse.json({ error: "replacement is required" }, { status: 400 });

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

  // ReDoS mitigation: a pathological client-supplied regex can backtrack
  // catastrophically. Bound total synchronous work with a deadline and skip
  // huge files in regex mode — a single replace() can't be interrupted, but
  // this keeps the blast radius of each individual call small.
  const deadline = Date.now() + 10_000;
  const MAX_REGEX_FILE_BYTES = 1_000_000;

  // Work everything out before writing anything, so that running out of time
  // or a bad path can't leave the replace half done.
  const planned: { path: string; abs: string; before: Buffer; next: Buffer; count: number }[] = [];
  const skipped: string[] = [];
  for (const relPath of targetFiles) {
    if (Date.now() > deadline) {
      return NextResponse.json(
        { error: "Replace timed out — narrow the query or file list and retry. Nothing was changed." },
        { status: 408 },
      );
    }
    try {
      const abs = resolveWorkspacePath(root, relPath);
      if (regex && (await stat(abs)).size > MAX_REGEX_FILE_BYTES) {
        skipped.push(relPath);
        continue;
      }
      const before = await readFile(abs);
      // Writing decoded text back would destroy a file in another encoding.
      if (!isUtf8Text(before)) {
        skipped.push(relPath);
        continue;
      }
      const { text, count } = replaceInLines(before.toString("utf8"), pattern, replacement);
      if (count > 0) planned.push({ path: relPath, abs, before, next: Buffer.from(text, "utf8"), count });
    } catch (error) {
      if (error instanceof Error && error.message === "Path outside workspace") {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      skipped.push(relPath); // unreadable
    }
  }

  if (body.dryRun) {
    return NextResponse.json({
      replacedCount: planned.reduce((n, f) => n + f.count, 0),
      filesModified: planned.map((f) => f.path),
      skipped,
      undoable: canUndo(planned),
    });
  }

  const done: ReplacedFile[] = [];
  let replacedCount = 0;
  for (const file of planned) {
    try {
      await writeFile(file.abs, file.next);
      done.push({ path: file.path, before: file.before, after: fileVersion(file.next) });
      replacedCount += file.count;
    } catch {
      skipped.push(file.path); // read-only, or the disk is full
    }
  }
  return NextResponse.json({
    replacedCount,
    filesModified: done.map((f) => f.path),
    skipped,
    undoId: rememberReplace(root, done),
  });
}
