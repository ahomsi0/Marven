// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStickToBottom } from "./useStickToBottom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let height: number;
let scroll: ReturnType<typeof useStickToBottom>;
const pane = () => host.firstElementChild as HTMLElement;

// 400 px of a conversation `height` tall is visible; jsdom does no layout.
function sizes(el: HTMLElement | null) {
  if (!el || Object.hasOwn(el, "scrollHeight")) return;
  let top = 0;
  Object.defineProperties(el, {
    clientHeight: { get: () => 400 },
    scrollHeight: { get: () => height },
    scrollTop: { get: () => top, set: (v: number) => { top = Math.max(0, Math.min(v, height - 400)); } },
  });
}
function Harness({ id, busy }: { id: string; busy: boolean }) {
  scroll = useStickToBottom(id, busy);
  return createElement("div", { ref: (el: HTMLElement | null) => { sizes(el); scroll.ref(el); } });
}
const show = (id: string, busy = false) => act(() => root.render(createElement(Harness, { id, busy })));
const scrollTo = (top: number) => act(() => { pane().scrollTop = top; pane().dispatchEvent(new Event("scroll")); });
const settle = () => act(() => { vi.advanceTimersByTime(400); });

beforeEach(() => {
  vi.useFakeTimers();
  height = 1000;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); });

describe("scrolling a conversation", () => {
  it("opens at the newest message, and leaves someone reading further up alone", () => {
    show("read");
    settle();
    expect(pane().scrollTop).toBe(600);
    expect(scroll.away).toBe(false);
    scrollTo(100);
    expect(scroll.away).toBe(true);
    height = 1400;
    show("read");
    expect(pane().scrollTop).toBe(100);
    act(() => scroll.toLatest());
    expect(pane().scrollTop).toBe(1000);
    expect(scroll.away).toBe(false);
  });

  it("returns to where each conversation was left", () => {
    show("one");
    settle();
    scrollTo(250);
    show("two");
    expect(pane().scrollTop).toBe(600);
    settle();
    show("one");
    expect(pane().scrollTop).toBe(250);
  });

  it("goes to the end when a message is sent", () => {
    show("send");
    settle();
    scrollTo(50);
    show("send", true);
    expect(pane().scrollTop).toBe(600);
  });
});
