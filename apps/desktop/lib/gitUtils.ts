export interface GitFileEntry {
  path: string;
  statusCode: string;
  /** What a renamed or copied file was called before. */
  from?: string;
}

export interface ParsedStatus {
  branch: string;
  staged: GitFileEntry[];
  unstaged: GitFileEntry[];
  untracked: GitFileEntry[];
}

/** Reads `git status --porcelain -z`: "XY path", and after a rename or copy the old path, each ended by NUL. */
export function parsePorcelain(output: string): Omit<ParsedStatus, "branch"> {
  const staged: GitFileEntry[] = [];
  const unstaged: GitFileEntry[] = [];
  const untracked: GitFileEntry[] = [];

  const entries = output.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const X = entries[i][0];
    const Y = entries[i][1];
    const path = entries[i].slice(3);
    if (!path) continue;
    const from = /[RC]/.test(X + Y) ? entries[++i] : undefined;

    if (X === "?") {
      untracked.push({ path, statusCode: "?" });
      continue;
    }
    if (X !== " ") staged.push({ path, statusCode: X, ...(from && { from }) });
    if (Y !== " ") unstaged.push({ path, statusCode: Y });
  }

  return { staged, unstaged, untracked };
}
