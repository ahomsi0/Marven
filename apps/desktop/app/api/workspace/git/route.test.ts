import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { approveWorkspaceRoot } from "@/lib/workspaceState";
import { POST } from "./route";

let dir: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), text);
};
async function call(action: string, body: Record<string, string> = {}, workspaceRoot = dir) {
  approveWorkspaceRoot(workspaceRoot);
  const res = await POST(new NextRequest("http://localhost/api/workspace/git", { method: "POST", body: JSON.stringify({ workspaceRoot, action, ...body }) }));
  return { status: res.status, data: await res.json() };
}

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "marven-gitr-")));
  git("init", "-q", "-b", "main");
  for (const [key, value] of [["user.email", "t@example.com"], ["user.name", "T"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git("config", key, value);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

async function commitAll() {
  git("add", "-A");
  git("commit", "-qm", "start");
}

it("lists the first changed file as unstaged, with its whole name", async () => {
  await write("a.txt", "1\n");
  await commitAll();
  await write("a.txt", "2\n");
  const { data } = await call("status");
  expect(data).toEqual({ branch: "main", staged: [], unstaged: [{ path: "a.txt", statusCode: "M" }], untracked: [] });
});

it("stages, shows and unstages files from a folder inside the repository", async () => {
  await write("app/pages/[id].ts", "1\n");
  await write("app/pages/i.ts", "1\n");
  await commitAll();
  await write("app/pages/[id].ts", "2\n");
  await write("app/pages/i.ts", "2\n");
  const inside = path.join(dir, "app");
  const file = { path: "app/pages/[id].ts" };
  expect((await call("stage", file, inside)).status).toBe(200);
  const { data } = await call("status", {}, inside);
  expect(data.staged).toEqual([{ path: "app/pages/[id].ts", statusCode: "M" }]);
  expect(data.unstaged).toEqual([{ path: "app/pages/i.ts", statusCode: "M" }]);
  expect((await call("diff", { ...file, staged: "true" }, inside)).data.diff).toContain("+2");
  expect((await call("unstage", file, inside)).status).toBe(200);
  expect((await call("status", {}, inside)).data.staged).toEqual([]);
});

it("unstages a rename as a whole, and a file before the first commit", async () => {
  await write("old.txt", "some text that stays the same\n");
  await call("stage", { path: "old.txt" });
  expect((await call("unstage", { path: "old.txt" })).status).toBe(200);
  expect((await call("status")).data.untracked).toEqual([{ path: "old.txt", statusCode: "?" }]);
  await commitAll();
  git("mv", "old.txt", "new.txt");
  const { data } = await call("status");
  expect(data.staged).toEqual([{ path: "new.txt", statusCode: "R", from: "old.txt" }]);
  await call("unstage", { path: "new.txt", from: "old.txt" });
  expect((await call("status")).data.staged).toEqual([]);
});

it("reports a commit that a hook refused as a failure, with what the hook said", async () => {
  await write("a.txt", "1\n");
  git("add", "-A");
  await fs.writeFile(path.join(dir, ".git/hooks/pre-commit"), "#!/bin/sh\necho 'lint: 2 problems'\necho 'hook failed' >&2\nexit 1\n", { mode: 0o755 });
  const { status, data } = await call("commit", { message: "try" });
  expect(status).toBe(409);
  expect(data.error).toContain("lint: 2 problems");
  await fs.rm(path.join(dir, ".git/hooks/pre-commit"));
  expect((await call("commit", { message: "try" })).status).toBe(200);
});

it("tells a refused push, a push and a push of nothing apart", async () => {
  await write("a.txt", "1\n");
  await commitAll();
  const refused = await call("push");
  expect(refused.status).toBe(409);
  expect(refused.data.error).not.toBe("");
  const remote = path.join(dir, ".git", "remote.git");
  git("init", "-q", "--bare", remote);
  git("remote", "add", "origin", remote);
  git("push", "-qu", "origin", "main");
  expect((await call("push")).data.upToDate).toBe(true);
  git("commit", "-q", "--allow-empty", "-m", "more");
  expect((await call("push")).data).toEqual({ ok: true, upToDate: false });
});

it("says a folder is not a repository instead of listing made-up files", async () => {
  await fs.rm(path.join(dir, ".git"), { recursive: true });
  expect(await call("status")).toEqual({ status: 409, data: { error: "Not a git repository." } });
});
