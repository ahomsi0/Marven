import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import type { NextRequest } from "next/server";

import { setActiveWorkspaceRoot } from "@/lib/workspaceState";

import { GET as filesListGet, PATCH as filesOpenPatch, POST as filesReadPost, PUT as filesSavePut } from "../files/route";
import { GET as rawGet } from "../files/raw/route";
import { GET as serveGet } from "../serve/route";
import { GET as previewGet } from "../preview/[...slug]/route";
import { POST as searchPost } from "../search/route";
import { POST as replacePost } from "../search-replace/route";
import { encodePreviewRoot } from "@/lib/previewUrl";

function makeReq(url: string, body?: unknown): NextRequest {
  return {
    url,
    nextUrl: new URL(url),
    headers: new Headers(),
    json: async () => body ?? {},
  } as unknown as NextRequest;
}

describe("/api/workspace/* route handlers", () => {
  let parentDir: string;
  let workspaceRoot: string;
  let siblingRoot: string;

  beforeEach(async () => {
    parentDir = await fs.mkdtemp(path.join(os.tmpdir(), "marven-workspace-routes-"));
    workspaceRoot = path.join(parentDir, "repo");
    siblingRoot = path.join(parentDir, "repo-copy");
    await fs.mkdir(workspaceRoot, { recursive: true });
    await fs.mkdir(siblingRoot, { recursive: true });

    await fs.writeFile(path.join(workspaceRoot, "inside.txt"), "needle inside\n", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "index.html"), "<h1>ok</h1>\n", "utf8");
    await fs.writeFile(path.join(siblingRoot, "outside.txt"), "needle outside\n", "utf8");

    // Registering via setActiveWorkspaceRoot both activates and approves the
    // root — routes reject client-supplied roots that were never registered.
    setActiveWorkspaceRoot(workspaceRoot);
  });

  afterEach(async () => {
    setActiveWorkspaceRoot(null);
    await fs.rm(parentDir, { recursive: true, force: true });
  });

  describe("saving a file", () => {
    const read = async (file: string) =>
      (await filesReadPost(makeReq("http://x/api/workspace/files", { root: workspaceRoot, path: file }))).json();
    const save = (body: Record<string, unknown>) =>
      filesSavePut(makeReq("http://x/api/workspace/files", { root: workspaceRoot, path: "inside.txt", ...body }));
    const onDisk = (file = "inside.txt") => fs.readFile(path.join(workspaceRoot, file), "utf8");

    it("writes the text and hands back the version the next save starts from", async () => {
      const { version } = await read("inside.txt");
      const res = await save({ content: "one", baseVersion: version });
      expect(res.status).toBe(200);
      const saved = await res.json();
      expect(saved.version).toBe((await read("inside.txt")).version);
      expect((await save({ content: "two", baseVersion: saved.version })).status).toBe(200);
      expect(await onDisk()).toBe("two");
    });

    it("refuses to replace a file that changed since it was read", async () => {
      const { version } = await read("inside.txt");
      await fs.writeFile(path.join(workspaceRoot, "inside.txt"), "pulled from git");
      const res = await save({ content: "mine", baseVersion: version });
      expect(res.status).toBe(409);
      expect(await onDisk()).toBe("pulled from git");
    });

    it("doesn't call it a conflict when the disk already has the same text", async () => {
      expect((await save({ content: "needle inside\n", baseVersion: "unknown" })).status).toBe(200);
      expect((await save({ content: "other", baseVersion: "unknown" })).status).toBe(409);
    });

    it("creates a new file, or one deleted meanwhile", async () => {
      expect((await save({ path: "new/file.txt", content: "hi", baseVersion: "unknown" })).status).toBe(200);
      expect(await onDisk("new/file.txt")).toBe("hi");
    });

    it("never writes text over an image or another encoding", async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
      const latin1 = Buffer.from("caf\xe9", "latin1");
      for (const [name, bytes] of [["logo.png", png], ["old.txt", latin1]] as const) {
        await fs.writeFile(path.join(workspaceRoot, name), bytes);
        const { content, version, editable } = await read(name);
        expect(editable).toBe(false);
        expect((await save({ path: name, content, baseVersion: version })).status).toBe(415);
        expect((await fs.readFile(path.join(workspaceRoot, name))).equals(bytes)).toBe(true);
      }
    });

    it("rejects a save with no content instead of emptying the file", async () => {
      expect((await save({})).status).toBe(400);
      expect(await onDisk()).toBe("needle inside\n");
    });
  });

  it("lists the folder asked for, not the active one", async () => {
    setActiveWorkspaceRoot(siblingRoot);
    const list = async (query: string) => filesListGet(makeReq(`http://x/api/workspace/files${query}`));
    const names = async (res: Response) => (await res.json()).files.map((f: { name: string }) => f.name);
    expect(await names(await list(`?root=${encodeURIComponent(workspaceRoot)}`))).toContain("inside.txt");
    expect(await names(await list(""))).toEqual(["outside.txt"]);
    expect((await list("?root=%2F")).status).toBe(403);
  });

  it("closes the active folder", async () => {
    await filesOpenPatch(makeReq("http://x/api/workspace/files", { root: null }));
    const res = await filesListGet(makeReq("http://x/api/workspace/files"));
    expect(await res.json()).toEqual({ root: null, files: [] });
  });

  it("files read uses the explicit root instead of the global active workspace", async () => {
    // Both roots are approved (workspaceRoot in beforeEach, sibling now);
    // the explicit root must win over the global active one.
    setActiveWorkspaceRoot(siblingRoot);

    const res = await filesReadPost(
      makeReq("http://x/api/workspace/files", {
        root: workspaceRoot,
        path: "inside.txt",
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.content).toContain("needle inside");
  });

  it("files read rejects a client-supplied root that was never approved", async () => {
    const res = await filesReadPost(
      makeReq("http://x/api/workspace/files", {
        root: "/",
        path: "etc/hosts",
      }),
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toContain("Workspace not approved");
  });

  it("files read rejects sibling-directory escapes", async () => {
    const res = await filesReadPost(
      makeReq("http://x/api/workspace/files", {
        root: workspaceRoot,
        path: "../repo-copy/outside.txt",
      }),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Path outside workspace");
  });

  it("raw file route rejects sibling-directory escapes", async () => {
    const res = await rawGet(
      makeReq(
        `http://x/api/workspace/files/raw?root=${encodeURIComponent(workspaceRoot)}&path=${encodeURIComponent("../repo-copy/outside.txt")}`,
      ),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Path outside workspace");
  });

  it("serve route rejects sibling-directory escapes", async () => {
    const res = await serveGet(
      makeReq(
        `http://x/api/workspace/serve?root=${encodeURIComponent(workspaceRoot)}&path=${encodeURIComponent("../repo-copy/outside.txt")}`,
      ),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Path outside workspace");
  });

  it("preview route rejects sibling-directory escapes", async () => {
    const res = await previewGet(
      makeReq(`http://x/api/workspace/preview/..%2Frepo-copy%2Foutside.txt?root=${encodeURIComponent(workspaceRoot)}`),
      { params: Promise.resolve({ slug: ["..", "repo-copy", "outside.txt"] }) },
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Path outside workspace");
  });

  it("preview route reads the root from the path so relative assets keep it", async () => {
    await fs.writeFile(path.join(workspaceRoot, "style.css"), "body{color:red}", "utf8");
    // A different active workspace proves the root comes from the URL path,
    // not a query string (which relative asset URLs never carry).
    setActiveWorkspaceRoot(siblingRoot);

    const res = await previewGet(
      makeReq(`http://x/api/workspace/preview/@${encodePreviewRoot(workspaceRoot)}/style.css`),
      { params: Promise.resolve({ slug: [`@${encodePreviewRoot(workspaceRoot)}`, "style.css"] }) },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/css");
    expect(await res.text()).toBe("body{color:red}");
  });

  it("preview route rejects a path-encoded root that was never approved", async () => {
    const unapproved = path.join(parentDir, "never-opened");
    await fs.mkdir(unapproved, { recursive: true });
    const seg = `@${encodePreviewRoot(unapproved)}`;

    const res = await previewGet(
      makeReq(`http://x/api/workspace/preview/${seg}/index.html`),
      { params: Promise.resolve({ slug: [seg, "index.html"] }) },
    );

    expect(res.status).toBe(403);
  });

  it("preview route still blocks escapes with a path-encoded root", async () => {
    const seg = `@${encodePreviewRoot(workspaceRoot)}`;
    const res = await previewGet(
      makeReq(`http://x/api/workspace/preview/${seg}/..%2Frepo-copy%2Foutside.txt`),
      { params: Promise.resolve({ slug: [seg, "..", "repo-copy", "outside.txt"] }) },
    );

    expect(res.status).toBe(400);
  });

  it("search uses the explicit workspace root", async () => {
    setActiveWorkspaceRoot(siblingRoot);

    const res = await searchPost(
      makeReq("http://x/api/workspace/search", {
        workspaceRoot,
        query: "needle",
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.results).toHaveLength(1);
    expect(json.results[0].path).toBe("inside.txt");
  });

  describe("search and replace", () => {
    const replace = async (body: Record<string, unknown>) => {
      const res = await replacePost(makeReq("http://x/api/workspace/search-replace", { workspaceRoot, ...body }));
      return { status: res.status, ...(await res.json()) };
    };
    const put = (name: string, data: string | Buffer) => fs.writeFile(path.join(workspaceRoot, name), data);
    const get = (name: string) => fs.readFile(path.join(workspaceRoot, name), "utf8");

    it("a dry run reports what would change and changes nothing", async () => {
      await put("two.txt", "needle needle\r\nneedle\r\n");
      const plan = await replace({ query: "needle", replacement: "pin", dryRun: true });
      expect(plan).toMatchObject({ replacedCount: 4, skipped: [], undoable: true });
      expect(plan.filesModified.sort()).toEqual(["inside.txt", "two.txt"]);
      expect(await get("inside.txt")).toBe("needle inside\n");
    });

    it("undo puts files back, except ones edited since", async () => {
      await put("two.txt", "needle\r\n");
      const done = await replace({ query: "needle", replacement: "pin" });
      expect(await get("two.txt")).toBe("pin\r\n");
      await put("inside.txt", "edited after");
      expect(await replace({ undo: done.undoId })).toMatchObject({ restored: ["two.txt"], skipped: ["inside.txt"] });
      expect(await get("two.txt")).toBe("needle\r\n");
      expect(await get("inside.txt")).toBe("edited after");
      expect((await replace({ undo: done.undoId })).status).toBe(404);
    });

    it("leaves files in another encoding alone", async () => {
      const latin1 = Buffer.from("needle caf\xe9", "latin1");
      await put("old.txt", latin1);
      expect((await replace({ query: "needle", replacement: "pin" })).skipped).toEqual(["old.txt"]);
      expect((await fs.readFile(path.join(workspaceRoot, "old.txt"))).equals(latin1)).toBe(true);
    });

    it("matches each line by itself, like the search does", async () => {
      await put("lines.txt", "foo\n\nfoo\n");
      await replace({ query: "^foo\\s*", replacement: "bar", regex: true });
      expect(await get("lines.txt")).toBe("bar\n\nbar\n");
    });

    it("doesn't delete matches when the replacement is missing", async () => {
      expect((await replace({ query: "needle" })).status).toBe(400);
      expect(await get("inside.txt")).toBe("needle inside\n");
    });

    it("writes nothing when one of the paths is outside", async () => {
      const res = await replace({ query: "needle", replacement: "pin", files: ["inside.txt", path.join(siblingRoot, "outside.txt")] });
      expect(res.status).toBe(400);
      expect(await get("inside.txt")).toBe("needle inside\n");
    });
  });

  it("search-replace rejects absolute paths outside the workspace", async () => {
    const outsideAbs = path.join(siblingRoot, "outside.txt");

    const res = await replacePost(
      makeReq("http://x/api/workspace/search-replace", {
        workspaceRoot,
        query: "needle",
        replacement: "patched",
        files: [outsideAbs],
      }),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Path outside workspace");
  });
});
