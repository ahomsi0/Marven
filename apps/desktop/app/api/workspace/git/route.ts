import { NextRequest, NextResponse } from "next/server";
import { gitFailed, runGit, SLOW_GIT_MS } from "@/lib/agent/git";
import { parsePorcelain } from "@/lib/gitUtils";
import { crossOriginRejection } from "@/lib/apiGuards";
import { resolveRequestRoot } from "@/lib/workspaceState";

export async function POST(req: NextRequest) {
  const rejection = crossOriginRejection(req);
  if (rejection) return NextResponse.json({ error: rejection }, { status: 403 });

  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { action } = body;
  // Only operate inside approved workspaces — a client-supplied arbitrary
  // directory would otherwise become a git-command execution primitive.
  const workspaceRoot = resolveRequestRoot(body.workspaceRoot);
  if (!workspaceRoot) {
    return NextResponse.json(
      { error: body.workspaceRoot ? "Workspace not approved" : "workspaceRoot required" },
      { status: body.workspaceRoot ? 403 : 400 },
    );
  }

  // Git names files from the top of the repository, which can be above the open folder.
  const root = await runGit(["rev-parse", "--show-toplevel"], workspaceRoot);
  if (gitFailed(root)) return failed(root);

  // Paths are names, not patterns: "[id].ts" must not match "i.ts".
  const git = (args: string[], timeout?: number) => runGit(["--literal-pathspecs", ...args], root, timeout);
  const paths = [body.path, body.from].filter((p): p is string => typeof p === "string" && p !== "");
  const done = (output: string, reply: object = {}) => (gitFailed(output) ? failed(output) : NextResponse.json({ ok: true, ...reply }));

  switch (action) {
    case "status": {
      const [porcelain, branch] = await Promise.all([
        git(["status", "--porcelain", "-z"]),
        git(["branch", "--show-current"]),
      ]);
      if (gitFailed(porcelain)) return failed(porcelain);
      return NextResponse.json({ branch: gitFailed(branch) ? "" : branch, ...parsePorcelain(porcelain) });
    }

    case "stage":
    case "unstage":
    case "diff": {
      if (paths.length === 0) return NextResponse.json({ error: "path required" }, { status: 400 });
      if (action === "stage") return done(await git(["add", "--", ...paths]));
      // reset, not restore: it also works before the first commit.
      if (action === "unstage") return done(await git(["reset", "-q", "--", ...paths]));
      const diff = await git(["diff", ...(body.staged === "true" ? ["--cached"] : []), "--", ...paths]);
      return done(diff, { diff });
    }

    case "stage_all":
      return done(await git(["add", "-A"]));

    case "commit": {
      if (!body.message) return NextResponse.json({ error: "message required" }, { status: 400 });
      const output = await git(["commit", "-m", body.message], SLOW_GIT_MS);
      return done(output, { output });
    }

    case "push": {
      const output = await git(["push", "--porcelain"], SLOW_GIT_MS);
      // Each branch is one line: a flag, a tab and the names. "=" means it was already there.
      return done(output, { upToDate: !/^[^=\t]\t/m.test(output) });
    }

    default:
      return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  }
}

/** Git refused: its own words go back, as an error rather than as a result. */
function failed(output: string) {
  return NextResponse.json({ error: output.replace(/^Git error: /, "") }, { status: 409 });
}
