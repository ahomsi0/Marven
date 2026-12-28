// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UsageIndicator } from "./UsageIndicator";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
beforeEach(() => { box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); });

function openAt(left: number, windowWidth: number, props: Record<string, unknown> = {}) {
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(windowWidth);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left, right: left + 240, width: 240 } as DOMRect);
  act(() => root.render(createElement(UsageIndicator, {
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, contextTokens: 100_000 }, provider: "claudecode", model: "opus", align: "left", ...props,
  } as never)));
  act(() => box.querySelector("button")!.click());
  return box.querySelector<HTMLElement>("[data-usage-popover]")!;
}

it("moves the box back inside the window when it would be cut off", () => {
  expect(openAt(322, 550).style.transform).toBe("translateX(-20px)");
});

it("leaves it at the ring when there's room", () => {
  expect(openAt(322, 900).style.transform).toBe("");
});

it("never pushes it off the other side", () => {
  expect(openAt(20, 200).style.transform).toBe("translateX(-12px)");
  act(() => root.render(null));
  expect(openAt(-30, 900).style.transform).toBe("translateX(38px)");
});

it("names Claude Code and knows how much its models hold", () => {
  expect(openAt(0, 900).textContent).toContain("Claude Code");
  expect(box.textContent).toContain("100.0K / 1.00M");
  act(() => root.render(null));
  expect(openAt(0, 900, { model: "haiku" }).textContent).toContain("100.0K / 200.0K");
});
