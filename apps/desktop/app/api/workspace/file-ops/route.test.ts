import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { approveWorkspaceRoot } from "@/lib/workspaceState";
import { KEEP_DELETED_MS, sweepDeleted } from "@/lib/deletedFiles";
import { DELETE, PUT } from "./route";

let base: string;
let root: string;
const before = process.env.MARVEN_USER_DATA;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "marven-undo-")));
  root = path.join(base, "project");
  process.env.MARVEN_USER_DATA = path.join(base, "data");
  fs.mkdirSync(path.join(root, "src/deep"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/a.ts"), "a");
  fs.writeFileSync(path.join(root, "src/deep/b.ts"), "b");
  approveWorkspaceRoot(root);
});
afterEach(() => {
  if (before === undefined) delete process.env.MARVEN_USER_DATA;
  else process.env.MARVEN_USER_DATA = before;
  fs.rmSync(base, { recursive: true, force: true });
});

const request = (body: unknown) => new NextRequest("http://localhost/api/workspace/file-ops", { method: "PUT", body: JSON.stringify(body) });
const remove = async (target: string) => (await DELETE(request({ path: target, root }))).json();
const held = () => fs.readdirSync(path.join(base, "data/deleted-files"));

it("a deleted folder leaves the project and comes back whole", async () => {
  const { undo } = await remove("src");
  expect(fs.readdirSync(root)).toEqual([]);
  const res = await PUT(request({ undo }));
  expect(await res.json()).toEqual({ ok: true, path: "src" });
  expect(fs.readFileSync(path.join(root, "src/deep/b.ts"), "utf8")).toBe("b");
  expect(held()).toEqual([]);
  expect((await PUT(request({ undo }))).status).toBe(404);
});

it("comes back even when its folder was deleted after it", async () => {
  const { undo } = await remove("src/a.ts");
  await remove("src");
  expect((await PUT(request({ undo }))).status).toBe(200);
  expect(fs.readFileSync(path.join(root, "src/a.ts"), "utf8")).toBe("a");
});

it("never replaces a file created since", async () => {
  const { undo } = await remove("src/a.ts");
  fs.writeFileSync(path.join(root, "src/a.ts"), "new");
  expect((await PUT(request({ undo }))).status).toBe(409);
  expect(fs.readFileSync(path.join(root, "src/a.ts"), "utf8")).toBe("new");
  expect(held()).toHaveLength(1);
});

it("deletes a link, not what it points to", async () => {
  fs.symlinkSync(path.join(root, "src"), path.join(root, "link"));
  await remove("link");
  expect(fs.readdirSync(root)).toEqual(["src"]);
  expect(fs.existsSync(path.join(root, "src/a.ts"))).toBe(true);
});

it("refuses ids that aren't its own", async () => {
  for (const undo of ["../../project", "", null, "a"]) expect((await PUT(request({ undo }))).status).toBe(404);
});

it("forgets what is too old to undo", async () => {
  await remove("src/a.ts");
  await sweepDeleted();
  expect(held()).toHaveLength(1);
  await sweepDeleted(Date.now() + KEEP_DELETED_MS + 1);
  expect(held()).toEqual([]);
});
