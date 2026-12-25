// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";

// Point ~/.marven/memory at a temp dir before memoryClient loads.
const home = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mkdtempSync } = require("fs") as typeof import("fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { join } = require("path") as typeof import("path");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { tmpdir } = require("os") as typeof import("os");
  return mkdtempSync(join(tmpdir(), "marven-memory-undo-"));
});
vi.mock("os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("os")>();
  return { ...actual, homedir: () => home, default: { ...actual, homedir: () => home } };
});

const { rmSync } = await import("fs");
const route = await import("./route");
const { resolveMemoryPath } = await import("@/lib/memoryClient");
const { addMemoryEntry, fetchMemoryEntries, forgetWithUndo } = await import("@/lib/memoryApi");

// These tests clear every scope; never let that reach the real ~/.marven.
if (!resolveMemoryPath("global").startsWith(home)) throw new Error("memory undo test is not using the temp home directory");

const ctx = { workspaceRoot: "/work/shop", conversationId: "conv-1" };
const scopes = ["global", "project", "conversation"] as const;
let notices: Notice[];
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

beforeEach(async () => {
  notices = [];
  window.addEventListener(NOTICE_EVENT, onNotice);
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
    const method = (init?.method ?? "GET") as "GET" | "POST" | "DELETE";
    return route[method]({ nextUrl: new URL(url, "http://localhost"), json: async () => JSON.parse(init!.body!) } as unknown as NextRequest);
  });
  for (const scope of scopes) for (const text of ["one", "two"]) await addMemoryEntry(scope, `${scope} ${text}`, ctx);
});
afterEach(() => {
  window.removeEventListener(NOTICE_EVENT, onNotice);
  vi.unstubAllGlobals();
  rmSync(home, { recursive: true, force: true });
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

it("everything cleared from the agent screen comes back as it was", async () => {
  const before = await fetchMemoryEntries(ctx);
  await forgetWithUndo([...scopes], null, ctx);
  expect(await fetchMemoryEntries(ctx)).toEqual({ global: [], project: [], conversation: [] });
  expect(notices).toHaveLength(1);
  await notices[0].action!.run();
  expect(await fetchMemoryEntries(ctx)).toEqual(before);
});

it("clearing one kind leaves the others alone, also when undone", async () => {
  const before = await fetchMemoryEntries(ctx);
  await forgetWithUndo(["conversation"], null, ctx);
  expect(await fetchMemoryEntries(ctx)).toEqual({ ...before, conversation: [] });
  await notices[0].action!.run();
  expect(await fetchMemoryEntries(ctx)).toEqual(before);
});

it("offers nothing when there was nothing to clear", async () => {
  await forgetWithUndo(["project"], null, { workspaceRoot: "/other" });
  expect(notices).toEqual([]);
});
