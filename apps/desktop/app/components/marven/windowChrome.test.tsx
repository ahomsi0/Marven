// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateInfo } from "@/hooks/useUpdateStatus";
import { AccountBar } from "./AccountBar";
import { ErrorBoundary } from "./ErrorBoundary";
import { ErrorScreen } from "./ErrorScreen";
import { TitleBar } from "./TitleBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
const render = (node: ReactNode) => act(async () => root.render(node));
const button = (name: string) =>
  [...box.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(name));
const setElectron = (bridge: unknown) => {
  (window as never as { marvenElectron: unknown }).marvenElectron = bridge;
};

beforeEach(() => {
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  setElectron(undefined);
  vi.restoreAllMocks();
});

describe("window buttons", () => {
  it.each([["win32", 3], ["linux", 3], ["darwin", 0]])("on %s: %i of Marven's own", async (platform, count) => {
    const close = vi.fn();
    setElectron({ platform, close });
    await render(createElement(TitleBar));
    expect(box.querySelectorAll("button")).toHaveLength(count);
    if (count) {
      act(() => button("Close")!.click());
      expect(close).toHaveBeenCalled();
    }
  });
});

describe("the sidebar's button", () => {
  it.each(["win32", "darwin", "no Electron"])("is in the title bar on %s, whether it is open or not", async (platform) => {
    setElectron(platform === "no Electron" ? undefined : { platform });
    const toggle = vi.fn();
    await render(createElement(TitleBar, { sidebar: { open: true, toggle } }));
    act(() => button("Close sidebar")!.click());
    expect(toggle).toHaveBeenCalledOnce();
    await render(createElement(TitleBar, { sidebar: { open: false, toggle } }));
    expect(button("Open sidebar")).toBeDefined();
  });
});

it("is drawn on the server too, where there is no window", () => {
  vi.stubGlobal("window", undefined);
  try {
    expect(renderToString(createElement(TitleBar, { sidebar: { open: true, toggle: () => {} } }))).toContain("h-9");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("the menu under your name leaves your profile to Settings", async () => {
  await render(createElement(AccountBar, { userName: "Sam", onOpenSettings: vi.fn() }));
  act(() => button("Sam")!.click());
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent ?? "");
  expect(items.some((item) => item.startsWith("Settings"))).toBe(true);
  expect(items).not.toContain("Profile");
});

describe("a waiting update", () => {
  const show = async (now: UpdateInfo | null) => {
    let tell: (info: UpdateInfo) => void = () => {};
    setElectron({ getUpdateStatus: async () => now, onUpdateStatus: (cb: typeof tell) => { tell = cb; return () => {}; } });
    await render(createElement(AccountBar, { userName: "Sam", onOpenSettings: vi.fn() }));
    return (info: UpdateInfo) => act(async () => tell(info));
  };

  it("shows on the account row and in its menu", async () => {
    const tell = await show(null);
    expect(button("An update is ready")).toBeUndefined();
    await tell({ type: "ready", version: "9.9.9" });
    act(() => button("An update is ready")!.click());
    expect(button("Update to v9.9.9")).toBeDefined();
  });

  it("shows its version and the time left while it downloads", async () => {
    const tell = await show({ type: "available", version: "9.9.9" });
    act(() => button("Sam")!.click());
    expect(button("Downloading v9.9.9")).toBeDefined();
    await tell({ type: "progress", version: "9.9.9", percent: 40, transferred: 40, total: 100, secondsLeft: 170 });
    expect(button("Downloading v9.9.9")!.textContent).toContain("40% · About 3 minutes left");
  });

  it("shows when it was downloaded before the window opened", async () => {
    await show({ type: "ready", version: "9.9.9" });
    expect(button("An update is ready")).toBeDefined();
  });
});

describe("display errors", () => {
  let broken = true;
  function Part() {
    if (broken) throw new Error("bad data");
    return "all fine";
  }
  beforeEach(() => {
    broken = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("stay inside the part that failed, which can be tried again", async () => {
    await render(createElement("div", null, "neighbour ", createElement(ErrorBoundary, null, createElement(Part))));
    expect(box.textContent).toContain("neighbour");
    expect(box.querySelector("[role=alert]")).not.toBeNull();
    broken = false;
    act(() => button("Try again")!.click());
    expect(box.textContent).toBe("neighbour all fine");
  });

  it("clear by themselves when the content changes", async () => {
    await render(createElement(ErrorBoundary, { resetKey: "half", children: createElement(Part) }));
    expect(box.querySelector("[role=alert]")).not.toBeNull();
    broken = false;
    await render(createElement(ErrorBoundary, { resetKey: "whole", children: createElement(Part) }));
    expect(box.textContent).toBe("all fine");
  });

  it("of the whole window offer a reload", async () => {
    await render(createElement(ErrorScreen, { error: new Error("bad data") }));
    expect(button("Reload Marven")).toBeDefined();
    expect(box.textContent).toContain("bad data");
  });
});
