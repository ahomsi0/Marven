// Plain-Node text search across a workspace. Replaces shelling out to `grep`,
// which doesn't exist on Windows (searches there silently found nothing) and
// whose --include list made the agent blind to most file types.
//
// Skips dependency/build folders, symlinks (so a link can't lead outside the
// workspace or into a loop), binary files and very large files.

import fs from "fs/promises";
import path from "path";

export const SEARCH_EXCLUDED_DIRS = new Set([
  "node_modules", ".git", ".next", "dist", "build", ".turbo", ".vercel", ".cache",
  "target", "vendor", ".venv", "venv", "__pycache__", "coverage", ".gradle", "Pods",
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const BINARY_SNIFF_BYTES = 8000;

export interface TextMatch {
  /** Path relative to the search root, with forward slashes. */
  path: string;
  /** 1-based line number. */
  line: number;
  text: string;
}

export interface TextSearchOptions {
  caseSensitive?: boolean;
  /** Treat the query as a JavaScript regular expression instead of literal text. */
  regex?: boolean;
  /** Stop after this many matching lines (the result says it was cut short). */
  maxMatches?: number;
  /** Stop after this many files have been read. */
  maxFiles?: number;
}

export interface TextSearchResult {
  matches: TextMatch[];
  truncated: boolean;
}

/** Throws a SyntaxError for an invalid regex query. */
export function buildMatcher(query: string, opts: TextSearchOptions = {}): (line: string) => boolean {
  if (opts.regex) {
    const re = new RegExp(query, opts.caseSensitive ? "" : "i");
    return (line) => re.test(line);
  }
  if (opts.caseSensitive) return (line) => line.includes(query);
  const needle = query.toLowerCase();
  return (line) => line.toLowerCase().includes(needle);
}

export async function searchText(
  root: string,
  query: string,
  opts: TextSearchOptions = {},
): Promise<TextSearchResult> {
  const matches = buildMatcher(query, opts);
  const maxMatches = opts.maxMatches ?? 1000;
  const maxFiles = opts.maxFiles ?? 20_000;
  const found: TextMatch[] = [];
  let filesRead = 0;
  let truncated = false;

  const stack: string[] = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: import("fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable folder: skip it, like grep -s
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SEARCH_EXCLUDED_DIRS.has(entry.name)) stack.push(abs);
        continue;
      }
      if (!entry.isFile()) continue; // symlinks, sockets, devices
      if (filesRead >= maxFiles) {
        truncated = true;
        return { matches: found, truncated };
      }
      let buf: Buffer;
      try {
        const stat = await fs.stat(abs);
        if (stat.size > MAX_FILE_BYTES) continue;
        buf = await fs.readFile(abs);
      } catch {
        continue;
      }
      filesRead++;
      if (buf.subarray(0, BINARY_SNIFF_BYTES).includes(0)) continue;
      const rel = path.relative(root, abs).split(path.sep).join("/");
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (!matches(lines[i])) continue;
        if (found.length >= maxMatches) {
          truncated = true;
          return { matches: found, truncated };
        }
        found.push({ path: rel, line: i + 1, text: lines[i] });
      }
    }
  }
  return { matches: found, truncated };
}
