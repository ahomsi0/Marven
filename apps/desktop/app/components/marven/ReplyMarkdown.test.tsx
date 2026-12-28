// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const parsed = vi.hoisted(() => vi.fn());
vi.mock("react-markdown", () => ({ default: ({ children }: { children: string }) => { parsed(children); return children; } }));
import { ReplyMarkdown } from "./ReplyMarkdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("reads only the reply that changed while a new one streams in", async () => {
  const root = createRoot(document.createElement("div"));
  const show = (replies: string[]) =>
    act(async () => root.render(replies.map((text, i) => createElement(ReplyMarkdown, { key: i, preferredBrowser: "default", children: text }))));
  await show(["one", "two", "th"]);
  parsed.mockClear();
  await show(["one", "two", "three"]);
  expect(parsed.mock.calls.flat()).toEqual(["three"]);
  await act(async () => root.unmount());
});

it("reads the thin spaces some models write as normal ones", async () => {
  const root = createRoot(document.createElement("div"));
  parsed.mockClear();
  await act(async () => root.render(createElement(ReplyMarkdown, { preferredBrowser: "default", children: "Open\u202findex.html\u202fin a\u2009browser" })));
  expect(parsed.mock.calls.flat()).toEqual(["Open index.html in a browser"]);
  await act(async () => root.unmount());
});
