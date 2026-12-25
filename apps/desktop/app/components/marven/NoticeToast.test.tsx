// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showNotice, showUndo } from "@/lib/notices";
import { NoticeToast } from "./NoticeToast";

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
