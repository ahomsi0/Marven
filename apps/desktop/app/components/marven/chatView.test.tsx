// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import packageJson from "@/package.json";
import { getRelease } from "@/lib/changelog";
import { OPEN_SETTINGS_EVENT } from "@/lib/settingsNav";
import { saveProfile } from "@/lib/userProfile";
import { CodeBlock } from "./CodeBlock";
import { Message } from "./Message";
import { WhatsNewCard } from "./WhatsNewCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);

beforeEach(() => {
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

describe("a failed reply", () => {
  const show = (error: "key" | "other", onRetry = vi.fn()) => {
    act(() => root.render(createElement(Message, {
      message: { id: "1", role: "assistant", content: "Groq rejected the key.", timestamp: new Date(), error },
      onRetry, onRetryWith: vi.fn(), onChangeModel: vi.fn(),
    })));
    return onRetry;
  };

  it("offers a retry, another model and the key page", () => {
    const onRetry = show("key");
    const opened = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, (e) => opened((e as CustomEvent).detail.page), { once: true });
    act(() => button("Try again")!.click());
    act(() => button("Check the API key")!.click());
    expect(onRetry).toHaveBeenCalledOnce();
    expect(opened).toHaveBeenCalledWith("keys-ai");
    expect(button("Change model")).toBeTruthy();
  });

  it("doesn't mention a key when that isn't the problem", () => {
    show("other");
    expect(button("Check the API key")).toBeUndefined();
  });
});

describe("a code block", () => {
  it("names its language, colours it and copies it exactly", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const code = "const a = 1;\n\nreturn a;";
    await act(async () => root.render(createElement(CodeBlock, null, createElement("code", { className: "language-js" }, `${code}\n`))));
    await vi.waitFor(() => expect(host.querySelector(".tok-keyword")).toBeTruthy());
    expect(host.querySelector("pre")!.textContent).toBe(code);
    await act(async () => button("Copy code")!.click());
    expect(writeText).toHaveBeenCalledWith(code);
    vi.unstubAllGlobals();
  });
});

describe("What's New", () => {
  const show = () => act(() => root.render(createElement(WhatsNewCard)));
  it.runIf(getRelease(packageJson.version))("isn't for someone who has just installed Marven", () => {
    show();
    expect(host.textContent).toBe("");
    act(() => root.render(null));
    saveProfile({ name: "Sam" });
    localStorage.removeItem("marven_last_seen_version");
    show();
    expect(host.textContent).toContain(packageJson.version);
  });
});
