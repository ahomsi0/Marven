import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, realpathSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import type { NextRequest } from "next/server";
import { setActiveWorkspaceRoot } from "@/lib/workspaceState";

type Store = typeof import("@/lib/agent/checkpointStore");
type Route = typeof import("./route");

let root: string;
let userData: string;
let store: Store;
let route: Route;

const post = (body: unknown) => route.POST({ json: async () => body } as unknown as NextRequest);
const getTurns = async () =>
  (await (await route.GET({ nextUrl: new URL(`http://x/?workspaceRoot=${encodeURIComponent(root)}`) } as unknown as NextRequest)).json()) as {
    turns: { id: string; running: boolean; files: { path: string; before: string | null; after?: string | null }[] }[];
  };

/** One agent turn: snapshot each file, then write the new content. */
async function turn(edits: Record<string, string>) {
  const end = store.beginCheckpointRun(root);
  for (const [name, content] of Object.entries(edits)) {
    const p = join(root, name);
    store.recordCheckpoint(p, existsSync(p) ? readFileSync(p, "utf8") : null, root);
    writeFileSync(p, content);
  }
  end();
  await vi.waitFor(async () => expect((await getTurns()).turns[0]?.files.every((f) => f.after !== undefined)).toBe(true));
}

async function fresh() {
  vi.resetModules();
  delete (globalThis as { __marvenCheckpointStore?: unknown }).__marvenCheckpointStore;
  store = await import("@/lib/agent/checkpointStore");
  route = await import("./route");
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "marven-turns-")));
  userData = mkdtempSync(join(tmpdir(), "marven-undo-data-"));
  process.env.MARVEN_USER_DATA = userData;
  setActiveWorkspaceRoot(root);
  await fresh();
});

afterEach(() => {
  delete process.env.MARVEN_USER_DATA;
  setActiveWorkspaceRoot(null);
  rmSync(root, { recursive: true, force: true });
  rmSync(userData, { recursive: true, force: true });
});

describe("agent turns", () => {
  it("lists a turn's files as one change, newest turn first", async () => {
    writeFileSync(join(root, "a.ts"), "a0");
    await turn({ "a.ts": "a1", "b.ts": "b1" });
    await turn({ "a.ts": "a2" });
    const { turns } = await getTurns();
    expect(turns).toHaveLength(2);
    expect(turns[0].files).toEqual([{ path: join(root, "a.ts"), before: "a1", after: "a2" }]);
    expect(turns[1].files.map((f) => f.before)).toEqual(["a0", null]);
  });

  it("undoes turns one after another, newest first", async () => {
    writeFileSync(join(root, "a.ts"), "a0");
    await turn({ "a.ts": "a1", "b.ts": "b1" });
    await turn({ "a.ts": "a2" });
    const [latest, earlier] = (await getTurns()).turns;

    expect((await post({ action: "undo-turn", turnId: earlier.id })).status).toBe(409);

    expect((await post({ action: "undo-turn", turnId: latest.id })).status).toBe(200);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("a1");

    expect((await post({ action: "undo-turn", turnId: earlier.id })).status).toBe(200);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("a0");
    expect(existsSync(join(root, "b.ts"))).toBe(false);
    expect((await getTurns()).turns).toEqual([]);
  });

  it("asks before overwriting a file edited after the turn", async () => {
    writeFileSync(join(root, "a.ts"), "a0");
    await turn({ "a.ts": "a1" });
    writeFileSync(join(root, "a.ts"), "a1 + my edit");
    const { id } = (await getTurns()).turns[0];

    const res = await post({ action: "undo-turn", turnId: id });
    expect(res.status).toBe(409);
    expect((await res.json()).changedSince).toEqual([join(root, "a.ts")]);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("a1 + my edit");

    expect((await post({ action: "undo-turn", turnId: id, force: true })).status).toBe(200);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("a0");
  });

  it("won't undo a turn that is still running", async () => {
    const end = store.beginCheckpointRun(root);
    store.recordCheckpoint(join(root, "a.ts"), null, root);
    const { turns } = await getTurns();
    expect(turns[0].running).toBe(true);
    expect((await post({ action: "undo-turn", turnId: turns[0].id })).status).toBe(409);
    end();
  });

  it("keeps the undo history across a restart", async () => {
    writeFileSync(join(root, "a.ts"), "a0");
    await turn({ "a.ts": "a1" });
    store.saveNow();

    await fresh(); // a new process: nothing in memory
    const { turns } = await getTurns();
    expect(turns).toHaveLength(1);
    expect((await post({ action: "undo-turn", turnId: turns[0].id })).status).toBe(200);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("a0");
  });

  it("keeps at most the newest turns per folder", async () => {
    for (let i = 0; i < store.MAX_TURNS_PER_ROOT + 3; i++) await turn({ "a.ts": `v${i}` });
    expect((await getTurns()).turns).toHaveLength(store.MAX_TURNS_PER_ROOT);
  });
});
