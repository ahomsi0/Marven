import { NextRequest, NextResponse } from "next/server";
import { searchText } from "@/lib/textSearch";
import { resolveRequestRoot, workspaceErrorStatus } from "@/lib/workspaceState";

// Cap response size to keep payloads sane on huge repos.
const MAX_FILES = 200;
const MAX_TOTAL_MATCHES = 1000;
const MAX_LINE_TEXT = 200;

interface SearchMatch {
  line: number;
  text: string;
  col: number;
}

interface FileResult {
  path: string;
  matches: SearchMatch[];
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = body as { query?: unknown; caseSensitive?: unknown; regex?: unknown; workspaceRoot?: unknown };
  const query = typeof parsed.query === "string" ? parsed.query : "";
  const caseSensitive = parsed.caseSensitive === true;
  const regex = parsed.regex === true;
  const root = resolveRequestRoot(
    typeof parsed.workspaceRoot === "string" ? parsed.workspaceRoot : undefined,
  );

  if (!root) {
    const message = parsed.workspaceRoot
      ? "Workspace not approved — open the folder via Open Folder first."
      : "No workspace folder open.";
    return NextResponse.json(
      { error: message },
      { status: workspaceErrorStatus(message) },
    );
  }

  if (!query.trim()) {
    return NextResponse.json({ results: [], totalMatches: 0, truncated: false });
  }

  // Plain-Node search (lib/textSearch.ts): grep doesn't exist on Windows.
  let found: Awaited<ReturnType<typeof searchText>>;
  try {
    found = await searchText(root, query, { caseSensitive, regex, maxMatches: MAX_TOTAL_MATCHES });
  } catch (err) {
    // Invalid regular expression.
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid search" }, { status: 400 });
  }

  const fileMap = new Map<string, SearchMatch[]>();
  let totalMatches = 0;
  let truncated = found.truncated;

  const needleLower = query.toLowerCase();

  for (const m of found.matches) {
    const parsed = { path: m.path, lineNum: m.line, text: m.text };

    let existing = fileMap.get(parsed.path);
    if (!existing) {
      if (fileMap.size >= MAX_FILES) {
        truncated = true;
        continue;
      }
      existing = [];
      fileMap.set(parsed.path, existing);
    }

    // Compute the column of the first match on this line. For regex queries
    // we can't cheaply locate the exact match column, so we fall back to col 1
    // (the start of the line) — the editor will at least scroll to the right
    // line. For fixed-string queries we do a case-aware indexOf.
    let col = 1;
    if (!regex) {
      const hay = caseSensitive ? parsed.text : parsed.text.toLowerCase();
      const needle = caseSensitive ? query : needleLower;
      const idx = hay.indexOf(needle);
      if (idx >= 0) col = idx + 1;
    }

    const truncatedText =
      parsed.text.length > MAX_LINE_TEXT ? parsed.text.slice(0, MAX_LINE_TEXT) : parsed.text;

    existing.push({ line: parsed.lineNum, text: truncatedText, col });
    totalMatches += 1;

    if (totalMatches >= MAX_TOTAL_MATCHES) {
      truncated = true;
      break;
    }
  }

  const results: FileResult[] = Array.from(fileMap.entries())
    .map(([path, matches]) => ({ path, matches }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return NextResponse.json({ results, totalMatches, truncated });
}
