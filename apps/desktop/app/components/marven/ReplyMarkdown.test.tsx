import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReplyMarkdown } from "./ReplyMarkdown";

it("draws the thin spaces some models write as normal ones", () => {
  const html = renderToStaticMarkup(createElement(ReplyMarkdown, { preferredBrowser: "default", children: "Open\u202findex.html\u202fin a\u2009browser" }));
  expect(html).toBe("<p>Open index.html in a browser</p>");
});
