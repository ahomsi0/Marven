import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { approveWorkspaceRoot } from "@/lib/workspaceState";
import fs from "fs/promises";
import os from "os";
import path from "path";

import { IndexStore } from "@/lib/index/store";
import { Indexer } from "@/lib/index/indexer";
import { __resetForTests, __injectForTests } from "../_state";

import { POST as runFullPost } from "../run-full/route";
import { GET as statusGet } from "../status/route";
import { POST as searchPost } from "../search/route";
import { POST as updatePost } from "../update-file/route";
import { POST as deletePost } from "../delete-file/route";
import { POST as cancelPost } from "../cancel/route";
import { POST as clearPost } from "../clear/route";
import { POST as setEnabledPost } from "../set-enabled/route";

// ── Test helpers ────────────────────────────────────────────────────────────
function makeReq(url: string, body?: unknown, method: "POST" | "GET" = "POST") {
  // Minimal NextRequest shim — the route handlers only use `req.json()` and
  // `req.nextUrl.searchParams.get()`, both of which we cover here.
  return {
    json: async () => body ?? {},
    nextUrl: new URL(url),
  } as unknown as import("next/server").NextRequest;
}

function makeMockEmbedder() {
  return {
    ensureModelInstalled: async () => ({ ok: true }),
    embed: async () => {
      const v = new Float32Array(768);
      v[0] = 1;
      return v;
    },
    embedBatch: async (xs: string[]) =>
      xs.map((t) => {
        const v = new Float32Array(768);
        for (let i = 0; i < t.length && i < 768; i++) v[i] = t.charCodeAt(i) / 255;
        return v;
      }),
  };
}

async function injectForWorkspace(root: string) {
  const store = IndexStore.openInMemory();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const indexer = new Indexer({ workspaceRoot: root, store, embedder: makeMockEmbedder() as any });
  __injectForTests(root, { store, indexer });
  return { store, indexer };
}

describe("/api/index/* route handlers", () => {
  let tmp: string;
  beforeEach(async () => {
    __resetForTests();
    tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "marven-routes-")));
    approveWorkspaceRoot(tmp);
  });
  afterEach(async () => {
    __resetForTests();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("run-full + status reports stats; search returns results", async () => {
    await fs.writeFile(path.join(tmp, "a.ts"), "alpha file\nbeta line");
    await injectForWorkspace(tmp);

    const res = await runFullPost(
      makeReq("http://x/api/index/run-full", { workspaceRoot: tmp, stream: false }),
    );
    expect(res.status).toBe(200);
    // run-full kicks off the run asynchronously; wait until it settles.
    // The route returns immediately, but the run is still going. We poll
    // status until running===false.
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const s = await statusGet(
        makeReq(`http://x/api/index/status?workspaceRoot=${encodeURIComponent(tmp)}`, undefined, "GET"),
      );
      const json = await s.json();
      if (!json.running && json.stats && json.stats.fileCount > 0) break;
      await new Promise((r) => setTimeout(r, 20));
    }

    const statusRes = await statusGet(
      makeReq(`http://x/api/index/status?workspaceRoot=${encodeURIComponent(tmp)}`, undefined, "GET"),
    );
    const status = await statusRes.json();
    expect(status.running).toBe(false);
    expect(status.stats.fileCount).toBe(1);

    // NOTE: We don't exercise /api/index/search here because the search route
    // talks directly to searchCodebase (which opens its own real sqlite store
    // and Ollama embedder). The route handler is a thin wrapper — its happy
    // path is already covered by lib/index/search.test.ts.
  });

  it("search rejects when workspaceRoot or query is missing", async () => {
    const res = await searchPost(
      makeReq("http://x/api/index/search", { query: "x" }),
    );
    expect(res.status).toBe(400);
  });

  it("update-file + delete-file invoke the indexer", async () => {
    const filePath = path.join(tmp, "b.ts");
    await fs.writeFile(filePath, "hello world");
    const { indexer } = await injectForWorkspace(tmp);
    const upd = vi.spyOn(indexer, "updateFile");
    const del = vi.spyOn(indexer, "deleteFile");

    const r1 = await updatePost(
      makeReq("http://x/api/index/update-file", { workspaceRoot: tmp, path: filePath }),
    );
    expect(r1.status).toBe(200);
    expect(upd).toHaveBeenCalledWith(filePath);

    const r2 = await deletePost(
      makeReq("http://x/api/index/delete-file", { workspaceRoot: tmp, path: filePath }),
    );
    expect(r2.status).toBe(200);
    expect(del).toHaveBeenCalledWith(filePath);
  });

  it("clear empties the store", async () => {
    await fs.writeFile(path.join(tmp, "c.ts"), "carrot");
    const { store } = await injectForWorkspace(tmp);
    await runFullPost(
      makeReq("http://x/api/index/run-full", { workspaceRoot: tmp, stream: false }),
    );
    // Drain the async run.
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && store.stats().fileCount === 0) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(store.stats().fileCount).toBeGreaterThan(0);

    const r = await clearPost(
      makeReq("http://x/api/index/clear", { workspaceRoot: tmp }),
    );
    expect(r.status).toBe(200);
    expect(store.stats().fileCount).toBe(0);
  });

  it("cancel returns ok:false when no run is active", async () => {
    const r = await cancelPost(makeReq("http://x/api/index/cancel", {}));
    const json = await r.json();
    expect(json.ok).toBe(false);
  });

  it("set-enabled flips the flag and disabled search returns []", async () => {
    await setEnabledPost(
      makeReq("http://x/api/index/set-enabled", { enabled: false }),
    );
    const sr = await searchPost(
      makeReq("http://x/api/index/search", { workspaceRoot: tmp, query: "q" }),
    );
    expect(sr.status).toBe(200);
    const data = await sr.json();
    expect(data).toEqual([]);

    // Re-enable for the next test (afterEach also resets, but be explicit).
    await setEnabledPost(
      makeReq("http://x/api/index/set-enabled", { enabled: true }),
    );
  });

  it("still says why a run failed after it ended, until the next one works", async () => {
    const store = IndexStore.openInMemory();
    const embedder = { ...makeMockEmbedder(), url: "http://test-embedder", model: "m", ensureModelInstalled: async () => ({ ok: false, error: "offline" }) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    __injectForTests(tmp, { store, indexer: new Indexer({ workspaceRoot: tmp, store, embedder: embedder as any }), embedder: embedder as any });
    const run = async () => {
      await runFullPost(makeReq("http://x/api/index/run-full", { workspaceRoot: tmp, stream: false }));
      for (;;) {
        const status = await (await statusGet(makeReq(`http://x/api/index/status?workspaceRoot=${encodeURIComponent(tmp)}`, undefined, "GET"))).json();
        if (!status.running) return status;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    expect((await run()).lastError).toContain("offline");
    await injectForWorkspace(tmp);
    expect((await run()).lastError).toBeNull();
  });

  it("doesn't download the embedding model when a folder is opened, only when asked to index", async () => {
    await fs.writeFile(path.join(tmp, "a.ts"), "alpha");
    const store = IndexStore.openInMemory();
    let downloads = 0;
    const embedder = {
      ...makeMockEmbedder(),
      url: "http://test-embedder",
      model: "m",
      ensureModelInstalled: async ({ download = true } = {}) => {
        if (!download) return { ok: false, missing: true };
        downloads++;
        return { ok: true };
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    __injectForTests(tmp, { store, indexer: new Indexer({ workspaceRoot: tmp, store, embedder: embedder as any }), embedder: embedder as any });
    const run = async (body: object) => {
      await runFullPost(makeReq("http://x/api/index/run-full", { workspaceRoot: tmp, stream: false, ...body }));
      for (;;) {
        const status = await (await statusGet(makeReq(`http://x/api/index/status?workspaceRoot=${encodeURIComponent(tmp)}`, undefined, "GET"))).json();
        if (!status.running) return status;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const opened = await run({ automatic: true });
    expect(downloads).toBe(0);
    expect(opened.stats.fileCount).toBe(0);
    expect(opened.lastError).toContain("Reindex now");
    expect(opened.modelMissing).toBe(true);
    const asked = await run({});
    expect(downloads).toBe(1);
    expect(asked).toMatchObject({ lastError: null, modelMissing: false, stats: { fileCount: 1 } });
  });
});

describe("/api/index/* only serves folders the user opened", () => {
  it("refuses an unapproved root and a path outside the workspace", async () => {
    const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "marven-unapproved-")));
    const approved = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "marven-approved-")));
    approveWorkspaceRoot(approved);
    try {
      const { POST: runFull } = await import("../run-full/route");
      const { POST: updateFile } = await import("../update-file/route");
      const { POST: clear } = await import("../clear/route");
      const { POST: search } = await import("../search/route");
      expect((await runFull(makeReq("http://x/api/index/run-full", { workspaceRoot: outside, stream: false }))).status).toBe(403);
      expect((await clear(makeReq("http://x/api/index/clear", { workspaceRoot: outside }))).status).toBe(403);
      expect((await search(makeReq("http://x/api/index/search", { workspaceRoot: outside, query: "q" }))).status).toBe(403);
      expect((await updateFile(makeReq("http://x/api/index/update-file", { workspaceRoot: approved, path: "/etc/passwd" }))).status).toBe(400);
      expect((await updateFile(makeReq("http://x/api/index/update-file", { workspaceRoot: approved, path: "../escape.ts" }))).status).toBe(400);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
      await fs.rm(approved, { recursive: true, force: true });
    }
  });
});
