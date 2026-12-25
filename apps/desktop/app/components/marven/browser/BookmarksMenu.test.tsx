// @vitest-environment jsdom
import fs from "fs";
import os from "os";
import path from "path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BrowserBridge } from "@/lib/inAppBrowser";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { createLibrary } from "@/electron/browser/library.js";
import { BookmarksMenu } from "./BookmarksMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let dir: string;
let box: HTMLDivElement;
let root: Root;
let notices: Notice[];
let library: ReturnType<typeof createLibrary>;
const onChanged = vi.fn();
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-bookmarks-"));
  let ids = 0;
  library = createLibrary({ dir, newId: () => `id-${++ids}` });
  library.toggleBookmark("https://a.test/", "Site A");
  library.toggleBookmark("https://b.test/", "Site B");
  // The real store, behind promises as it is across processes.
  const bridge = new Proxy({}, { get: (_, name: string) => async (...args: unknown[]) => (library as never as Record<string, (...a: unknown[]) => unknown>)[name](...args) }) as BrowserBridge;
  notices = [];
  onChanged.mockClear();
  window.addEventListener(NOTICE_EVENT, onNotice);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root.render(createElement(BookmarksMenu, { bridge, onOpen: () => {}, onChanged })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  window.removeEventListener(NOTICE_EVENT, onNotice);
  fs.rmSync(dir, { recursive: true, force: true });
});

const shown = () => [...box.querySelectorAll("li span:first-child")].map((e) => e.textContent);
const saved = () => library.listBookmarks("").map((b: { url: string; title: string }) => `${b.title} ${b.url}`).sort();
async function removeSiteA() {
  const row = [...box.querySelectorAll("li")].find((li) => li.textContent!.includes("Site A"))!;
  await act(async () => row.querySelectorAll("button")[1].click());
}
const undo = () => act(async () => { notices[0].action!.run(); });

it("a removed bookmark comes back with its name", async () => {
  await removeSiteA();
  expect([shown(), saved()]).toEqual([["Site B"], ["Site B https://b.test/"]]);
  await undo();
  expect(shown()).toContain("Site A");
  expect(saved()).toEqual(["Site A https://a.test/", "Site B https://b.test/"]);
  expect(onChanged).toHaveBeenCalledTimes(2);
});

it("comes back after the menu closed, and isn't removed again if it was added meanwhile", async () => {
  await removeSiteA();
  await act(async () => root.render(null));
  library.toggleBookmark("https://a.test/", "Site A");
  await undo();
  expect(saved()).toEqual(["Site A https://a.test/", "Site B https://b.test/"]);
});
