// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePorcelain } from "@/lib/gitUtils";
import { GitPanel } from "./GitPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("parsePorcelain", () => {
  const z = (...entries: string[]) => entries.map((e) => `${e}\0`).join("");

  it("sorts files into staged, unstaged and untracked", () => {
    expect(parsePorcelain(z(" M a.txt", "M  b.txt", "MM c.txt", "A  d.txt", "?? new file.txt"))).toEqual({
      staged: [{ path: "b.txt", statusCode: "M" }, { path: "c.txt", statusCode: "M" }, { path: "d.txt", statusCode: "A" }],
      unstaged: [{ path: "a.txt", statusCode: "M" }, { path: "c.txt", statusCode: "M" }],
      untracked: [{ path: "new file.txt", statusCode: "?" }],
    });
  });

  it("gives a renamed file its new name and remembers the old one", () => {
    expect(parsePorcelain(z("R  new.ts", "old.ts", " M a.txt"))).toEqual({
      staged: [{ path: "new.ts", statusCode: "R", from: "old.ts" }],
      unstaged: [{ path: "a.txt", statusCode: "M" }],
      untracked: [],
    });
  });

  it("finds nothing in nothing", () => {
    expect(parsePorcelain("")).toEqual({ staged: [], unstaged: [], untracked: [] });
  });
});

describe("GitPanel", () => {
  let box: HTMLDivElement;
  let root: Root;
  let answers: Record<string, { status: number; body: object }>;
  const close = vi.fn();

  const open = async (workspaceRoot = "/shop") => {
    root = createRoot(box);
    await act(async () => root.render(createElement(GitPanel, { key: workspaceRoot, workspaceRoot, onClose: close, provider: "groq", model: "m" })));
  };
  const button = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === text)!;
  const area = () => box.querySelector("textarea")!;
  const write = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), value);
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });

  beforeEach(async () => {
    close.mockClear();
    answers = {
      status: { status: 200, body: { branch: "main", staged: [{ path: "a.txt", statusCode: "M" }], unstaged: [], untracked: [] } },
      commit: { status: 409, body: { error: "lint: 2 problems" } },
      push: { status: 200, body: { ok: true, upToDate: false } },
    };
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      const { status, body } = answers[JSON.parse(init.body).action];
      return { ok: status === 200, json: async () => body };
    }));
    box = document.body.appendChild(document.createElement("div"));
    await open();
  });
  afterEach(async () => {
    write("");
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });

  it("keeps the message and says why when a commit fails, and clears it when one works", async () => {
    write("Fix the cart");
    await act(async () => button("Commit staged").click());
    expect(area().value).toBe("Fix the cart");
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("lint: 2 problems");

    answers.commit = { status: 200, body: { ok: true } };
    await act(async () => button("Commit staged").click());
    expect(area().value).toBe("");
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Committed.");
  });

  it("never calls a refused push a success", async () => {
    answers.push = { status: 409, body: { error: "no upstream branch" } };
    await act(async () => button("Push").click());
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("no upstream branch");
    expect(box.querySelector('[role="status"]')?.textContent).toBe("");
  });

  it("keeps a message for its own folder while the panel is closed", async () => {
    write("Half a message");
    await act(async () => root.unmount());
    await open("/other");
    expect(area().value).toBe("");
    await act(async () => root.unmount());
    await open();
    expect(area().value).toBe("Half a message");
  });

  it("closes with Escape only from inside", async () => {
    act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(close).not.toHaveBeenCalled();
    act(() => void area().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(close).toHaveBeenCalledOnce();
  });
});
