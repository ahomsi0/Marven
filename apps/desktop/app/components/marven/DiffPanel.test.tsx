// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DiffPanel } from "./DiffPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/ws";
const turns = [
  { id: "t2", startedAt: Date.now(), running: false, files: [
    { path: "/ws/a.ts", before: "one\ntwo\n", after: "one\nTWO\nthree\n" },
    { path: "/ws/new.ts", before: null, after: "x\n" },
  ] },
  { id: "t1", startedAt: Date.now() - 60_000, running: false, files: [{ path: "/ws/a.ts", before: "zero\n", after: "one\ntwo\n" }] },
];
const disk: Record<string, string> = { "/ws/a.ts": "one\nTWO\nthree\n", "/ws/new.ts": "x\n" };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const posts: unknown[] = [];
let undoReply: () => Response;

function mockFetch() {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return undoReply();
    }
    if (url.startsWith("/api/agent/checkpoints?")) return Response.json({ turns });
    const p = decodeURIComponent(url.split("path=")[1]);
    return Response.json({ content: disk[p] ?? null });
  }));
}

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(DiffPanel, { checkpoints: [], workspaceRoot: ROOT, onClose: () => {} })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const button = (label: string) => [...host!.querySelectorAll("button")].find((b) => b.textContent === label)!;
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 0)); }); };

afterEach(() => { act(() => root?.unmount()); host?.remove(); posts.length = 0; vi.unstubAllGlobals(); });

describe("DiffPanel", () => {
  beforeAll(() => { Element.prototype.scrollIntoView = () => {}; });

  it("shows the last turn as one change with totals", async () => {
    mockFetch();
    undoReply = () => Response.json({ ok: true, restored: 2 });
    await mount();
    const text = host!.textContent!;
    expect(text).toContain("2 files changed");
    expect(text).toContain("+3");
    expect(text).toContain("−1");
    expect(text).toContain("a.ts");
    expect(text).toContain("new");
    await click(button("Undo turn"));
    expect(posts).toEqual([{ action: "undo-turn", turnId: "t2", force: false }]);
    expect(host!.textContent).toContain("Undid 2 files.");
  });

  it("warns before discarding later edits, then undoes on confirm", async () => {
    mockFetch();
    let first = true;
    undoReply = () => {
      if (first) { first = false; return Response.json({ error: "x", changedSince: ["/ws/a.ts"] }, { status: 409 }); }
      return Response.json({ ok: true, restored: 2 });
    };
    await mount();
    await click(button("Undo turn"));
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain("a.ts");
    await click(button("Undo anyway"));
    expect(posts[1]).toEqual({ action: "undo-turn", turnId: "t2", force: true });
  });

  it("shows an older turn from its saved snapshot without undo", async () => {
    mockFetch();
    await mount();
    await click(host!.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')!);
    await click(document.querySelectorAll<HTMLElement>('[role="option"]')[1]);
    expect(host!.textContent).toContain("Undo the later turns first");
    expect(host!.textContent).toContain("-zero");
    expect(button("Undo turn")).toBeUndefined();
  });

  it("says so when a file is too large to show", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.startsWith("/api/agent/checkpoints?")
      ? { turns: [{ id: "t1", startedAt: Date.now(), running: false, files: [{ path: "/ws/big.txt", before: "<too large to snapshot>" }] }] }
      : { content: "now small" })));
    await mount();
    expect(host!.textContent).toContain("file too large to show");
  });
});
