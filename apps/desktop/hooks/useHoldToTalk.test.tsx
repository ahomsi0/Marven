// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PushToTalkContext, useHoldToTalk, type PushToTalkControls } from "./useHoldToTalk";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Mic({ onClick }: { onClick: () => void }) {
  return createElement("button", { type: "button", ...useHoldToTalk(onClick) }, "mic");
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function mount(onClick: () => void, ptt: PushToTalkControls | null): HTMLButtonElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const mic = createElement(Mic, { onClick });
  act(() => root!.render(ptt ? createElement(PushToTalkContext.Provider, { value: ptt }, mic) : mic));
  return host.querySelector("button")!;
}
const fire = (el: Element, type: string, init: MouseEventInit = {}) =>
  act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })); });

afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

describe("useHoldToTalk", () => {
  it("presses on pointer down and releases once on pointer up", () => {
    const press = vi.fn(), release = vi.fn(), onClick = vi.fn();
    const b = mount(onClick, { press, release });
    fire(b, "pointerdown", { button: 0 });
    expect(press).toHaveBeenCalledTimes(1);
    fire(b, "pointerup");
    fire(b, "pointercancel");
    expect(release).toHaveBeenCalledTimes(1);
    // The mouse click that follows doesn't toggle listening a second time.
    fire(b, "click", { detail: 1 });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keeps keyboard activation as a plain click", () => {
    const press = vi.fn(), onClick = vi.fn();
    const b = mount(onClick, { press, release: vi.fn() });
    fire(b, "click", { detail: 0 });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(press).not.toHaveBeenCalled();
  });

  it("ignores right clicks", () => {
    const press = vi.fn();
    const b = mount(vi.fn(), { press, release: vi.fn() });
    fire(b, "pointerdown", { button: 2 });
    expect(press).not.toHaveBeenCalled();
  });

  it("falls back to a click outside the provider", () => {
    const onClick = vi.fn();
    const b = mount(onClick, null);
    fire(b, "click", { detail: 1 });
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
