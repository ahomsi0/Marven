// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GlobalSearchPanel } from "./GlobalSearchPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLElement;
let sent: Record<string, unknown>[];
let failReplace: boolean;

const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
const click = (label: string) => act(async () => { button(label).click(); });
const type = (placeholder: string, text: string) => act(async () => {
  const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(async () => {
  sent = [];
  failReplace = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (url.endsWith("/search")) {
      return Response.json({ results: [{ path: "a.ts", matches: [{ line: 1, text: "old", col: 1 }] }], totalMatches: 1, truncated: false });
    }
    sent.push(body);
    if (failReplace) return Response.json({ error: "timed out" }, { status: 408 });
    if (body.undo) return Response.json({ restored: ["a.ts"], skipped: [] });
    return Response.json({ replacedCount: 3, filesModified: ["a.ts", "b.ts"], skipped: [], undoId: "u1", undoable: true });
  }));
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  act(() => root.render(createElement(GlobalSearchPanel, { workspaceRoot: "/w", onClose: () => {}, onSelectMatch: () => {} })));
  await type("Search files...", "old");
  await act(async () => { await new Promise((r) => setTimeout(r, 330)); });
  await act(async () => { document.querySelector<HTMLButtonElement>('button[title="Show replace"]')!.click(); });
  await type("Replace with…", "new");
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

it("Replace all asks first, and Cancel changes nothing", async () => {
  await click("Replace all");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toMatch(/3[^]*2[^]*a\.ts[^]*b\.ts/);
  await click("Cancel");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(sent.map((b) => b.dryRun)).toEqual([true]);
});

it("replaces only in the files shown, and can be undone", async () => {
  await click("Replace all");
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="alertdialog"] button:last-child')!.click(); });
  expect(sent[1]).toMatchObject({ query: "old", replacement: "new", files: ["a.ts", "b.ts"] });
  expect(sent[1].dryRun).toBeUndefined();
  await click("Undo");
  expect(sent[2]).toMatchObject({ undo: "u1", workspaceRoot: "/w" });
});

it("says when it fails", async () => {
  failReplace = true;
  await click("Replace all");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("timed out");
});
