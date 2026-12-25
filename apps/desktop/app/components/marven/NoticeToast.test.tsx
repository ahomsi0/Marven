// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showNotice, showUndo } from "@/lib/notices";
import { useAnyOverlayOpen } from "@/lib/overlays";
import { NoticeToast, noticeOffset } from "./NoticeToast";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  act(() => root.render(createElement(NoticeToast)));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});
const texts = () => [...box.querySelectorAll("p")].map((p) => p.textContent);
const undo = (n: number) => [...box.querySelectorAll("button")].filter((b) => b.textContent === "Undo")[n];

it("a second message doesn't take away the first one's Undo", async () => {
  const first = vi.fn();
  act(() => showUndo("one", first));
  act(() => showUndo("two", vi.fn()));
  act(() => showNotice({ tone: "error", text: "oops" }));
  expect(texts()).toEqual(["one", "two", "oops"]);
  await act(async () => undo(0).click());
  expect(first).toHaveBeenCalledOnce();
  expect(texts()).toEqual(["two", "oops"]);
});

it("makes room by dropping a message without Undo first", () => {
  act(() => showUndo("one", vi.fn()));
  act(() => showNotice({ text: "info" }));
  for (const text of ["two", "three", "four"]) act(() => showUndo(text, vi.fn()));
  expect(texts()).toEqual(["one", "two", "three", "four"]);
});

it("goes after ten seconds, but not while the pointer is on it", () => {
  act(() => showUndo("one", vi.fn()));
  const card = box.querySelector("[role=status]")!;
  act(() => void card.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  act(() => void vi.advanceTimersByTime(20_000));
  expect(texts()).toEqual(["one"]);
  act(() => void card.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
  act(() => void vi.advanceTimersByTime(10_000));
  expect(texts()).toEqual([]);
});

it("says so when it couldn't be undone", async () => {
  act(() => showUndo("one", async () => { throw new Error("no"); }));
  await act(async () => undo(0).click());
  expect(texts()).toEqual(["That couldn't be brought back."]);
});

it("sits beside the in-app browser's page, in both directions", () => {
  expect(noticeOffset(null, 1280, false)).toBe(20);
  expect(noticeOffset({ left: 800, right: 1280 }, 1280, false)).toBe(500);
  expect(noticeOffset({ left: 0, right: 480 }, 1280, true)).toBe(500);
  // A narrow page at the other side is out of the way already.
  expect(noticeOffset({ left: 0, right: 480 }, 1280, false)).toBe(20);
  // The page fills the window.
  expect(noticeOffset({ left: 240, right: 1280 }, 1280, false)).toBeNull();
});

it("hides the page only when there is no room beside it", () => {
  const page = document.body.appendChild(document.createElement("div"));
  page.setAttribute("data-browser-viewport", "");
  let left = 700;
  page.getBoundingClientRect = () => ({ left, right: window.innerWidth }) as DOMRect;
  let hidden = false;
  const Probe = () => { hidden = useAnyOverlayOpen(); return null; };
  act(() => root.render([createElement(NoticeToast, { key: "n" }), createElement(Probe, { key: "p" })]));
  act(() => showUndo("one", vi.fn()));
  expect(hidden).toBe(false);
  left = 100;
  act(() => void vi.advanceTimersByTime(250));
  expect(hidden).toBe(true);
  act(() => void vi.advanceTimersByTime(10_000));
  expect(hidden).toBe(false);
  page.remove();
});
