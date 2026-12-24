// @vitest-environment jsdom
// The editor hooks against the real file route and real folders: every case
// here once lost or overwrote someone's work.
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import type { AgentMessage, Conversation } from "@/types";
import { __resetAgentSessionsForTests } from "@/lib/agentSession";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { setActiveWorkspaceRoot } from "@/lib/workspaceState";
import * as filesRoute from "@/app/api/workspace/files/route";
import { useAgentSessionCache, useAgentSessionSync } from "./useAgentSessions";
import { useEditorTabs } from "./useEditorTabs";
import { useWorkspaceFolder, type FolderChangeGuard } from "./useWorkspaceFolder";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conversation = (id: string, workspaceRoot: string | null) =>
  ({ id, name: id, mode: "agent", messages: [], workspaceRoot }) as unknown as Conversation;
const NO_MESSAGES: AgentMessage[] = [];
const loadNothing = () => null;
const updateNothing = () => {};

let root: Root;
let dir: string;
let A: string;
let B: string;
let api: ReturnType<typeof useEditorTabs> & ReturnType<typeof useWorkspaceFolder>;
let notices: Notice[];
let started = 0;
let running = 0;
let puts: Array<Record<string, unknown>>;
let beforePut: (() => Promise<Response | void>) | null;
let watch: ((e: { relPath: string }) => void) | null;
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

function Harness({ active, conversations }: { active: string; conversations: Conversation[] }) {
  const guard = useRef<FolderChangeGuard | null>(null);
  const cache = useAgentSessionCache();
  const folder = useWorkspaceFolder({
    activeConversationId: active, activeMode: "agent", setConversations: () => {}, folderChangeGuardRef: guard,
  });
  const editor = useEditorTabs(folder);
  guard.current = { confirmLeave: editor.confirmLeaveFolder, closeFiles: editor.closeFileTabs };
  useAgentSessionSync({
    cache, agentStreamMessages: NO_MESSAGES, agentStreamLoadMessages: loadNothing, agentStreamUpdateMessages: updateNothing,
    activeConversationId: active, activeMode: "agent", conversations, ...editor, ...folder,
  });
  api = { ...editor, ...folder };
  return null;
}

/**
 * Lets fetches, file reads and the renders they cause finish: waits until
 * nothing was running or started for `ms`, however slow the machine is.
 */
const settle = (ms = 40) => act(async () => {
  const giveUp = Date.now() + 4_000;
  let before: number;
  do {
    before = started;
    await new Promise((r) => setTimeout(r, ms));
  } while ((running > 0 || started !== before) && Date.now() < giveUp);
});
const run = async (fn: () => unknown) => {
  await act(async () => { void fn(); });
  await settle();
};
const show = (active: string, conversations: Conversation[]) =>
  run(() => root.render(createElement(Harness, { active, conversations })));
const disk = (folder: string, file: string) => fs.readFile(path.join(folder, file), "utf8");
const write = (folder: string, file: string, text: string | Buffer) => fs.writeFile(path.join(folder, file), text);
const type = (text: string) => run(() => api.updateActiveFileContent(text));
const buffer = (file: string) => api.fileBuffers.get(file);

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "marven-editor-"));
  A = path.join(dir, "a");
  B = path.join(dir, "b");
  await fs.mkdir(path.join(A, "nested"), { recursive: true });
  await fs.mkdir(B);
  await write(A, "notes.txt", "A");
  await write(A, "nested/notes.txt", "nested");
  await write(B, "notes.txt", "B");
  localStorage.clear();
  __resetAgentSessionsForTests();
  notices = [];
  puts = [];
  beforePut = null;
  watch = null;
  window.addEventListener(NOTICE_EVENT, onNotice);
  (window as unknown as { marvenElectron: unknown }).marvenElectron = {
    getSettings: async () => ({ codebaseIndexEnabled: false }),
    workspaceWatchStart: async () => ({ ok: true }),
    workspaceWatchStop: async () => {},
    onWorkspaceFileEvent: (cb: typeof watch) => { watch = cb; return () => {}; },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!url.startsWith("/api/workspace/files")) return new Response("{}");
    const method = (init?.method ?? "GET") as "GET" | "POST" | "PUT" | "PATCH";
    const body = init?.body ? JSON.parse(init.body as string) : {};
    if (method === "PUT") {
      puts.push(body);
      const answer = await beforePut?.();
      if (answer) return answer;
    }
    // Not counted while beforePut holds a save back on purpose.
    started++;
    running++;
    try {
      return await filesRoute[method]({ url: `http://x${url}`, json: async () => body } as never);
    } finally {
      running--;
    }
  }));
  root = createRoot(document.createElement("div"));
  await show("one", [conversation("one", A)]);
});

afterEach(async () => {
  await settle(); // so nothing still running reaches the next test
  act(() => root.unmount());
  window.removeEventListener(NOTICE_EVENT, onNotice);
  vi.unstubAllGlobals();
  setActiveWorkspaceRoot(null);
  await fs.rm(dir, { recursive: true, force: true });
});

describe("saving", () => {
  it("writes the edit and clears the unsaved mark", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("edited");
    await run(() => api.saveAgentFile());
    expect(await disk(A, "notes.txt")).toBe("edited");
    expect(buffer("notes.txt")?.dirty).toBe(false);
    // The version from the first save is the base of the second.
    await type("again");
    await run(() => api.saveAgentFile());
    expect(await disk(A, "notes.txt")).toBe("again");
    expect(api.diskConflictPath).toBeNull();
  });

  it.each([
    ["an error answer", async () => new Response('{"error":"disk full"}', { status: 500 })],
    ["no answer", async () => { throw new TypeError("Failed to fetch"); }],
  ])("keeps the edit unsaved and says so after %s", async (_, answer) => {
    await run(() => api.openFileTab("notes.txt"));
    await type("edited");
    beforePut = answer;
    await run(() => api.saveAgentFile());
    expect(buffer("notes.txt")).toMatchObject({ content: "edited", dirty: true });
    expect(notices).toHaveLength(1);
    expect(notices[0].tone).toBe("error");
  });

  it("keeps what was typed while the save ran", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("first");
    beforePut = async () => { beforePut = null; act(() => api.updateActiveFileContent("first, more")); };
    await run(() => api.saveAgentFile());
    expect(await disk(A, "notes.txt")).toBe("first");
    expect(buffer("notes.txt")).toMatchObject({ content: "first, more", dirty: true });
    await run(() => api.saveAgentFile());
    expect(await disk(A, "notes.txt")).toBe("first, more");
  });

  it("two quick saves don't conflict with each other", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("one");
    await run(() => {
      void api.saveAgentFile();
      act(() => api.updateActiveFileContent("two"));
      void api.saveAgentFile();
    });
    expect(await disk(A, "notes.txt")).toBe("two");
    expect(api.diskConflictPath).toBeNull();
    expect(buffer("notes.txt")?.dirty).toBe(false);
  });

  it("writes nothing while the file is loading, or when nothing was edited", async () => {
    await run(() => { api.openFileTab("notes.txt"); void api.saveAgentFile(); });
    await run(() => api.saveAgentFile());
    expect(puts).toEqual([]);
    expect(await disk(A, "notes.txt")).toBe("A");
  });

  it("never rewrites an image", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe]);
    await write(A, "logo.png", png);
    await run(() => api.openFileTab("logo.png"));
    await run(() => api.saveAgentFile());
    await type("typed over it");
    await run(() => api.saveAgentFile());
    expect((await fs.readFile(path.join(A, "logo.png"))).equals(png)).toBe(true);
    expect(notices).toHaveLength(1);
  });
});

describe("changes on disk", () => {
  it("doesn't mix up files with the same name", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("unsaved");
    await run(() => api.openFileTab("nested/notes.txt"));
    await write(A, "nested/notes.txt", "nested, changed");
    await run(() => api.refreshFileBuffer("nested/notes.txt"));
    expect(buffer("nested/notes.txt")?.content).toBe("nested, changed");
    expect(buffer("notes.txt")).toMatchObject({ content: "unsaved", dirty: true });
    await run(() => api.closeTab(1));
    expect(buffer("notes.txt")).toMatchObject({ content: "unsaved", dirty: true });
  });

  it("asks before saving over a newer file, and each answer does what it says", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("mine");
    await write(A, "notes.txt", "theirs");
    await run(() => api.saveAgentFile());
    expect(api.diskConflictPath).toBe("notes.txt");
    expect(await disk(A, "notes.txt")).toBe("theirs");

    await run(() => api.handleDiskConflictKeep());
    expect(buffer("notes.txt")).toMatchObject({ content: "mine", dirty: true });
    await run(() => api.saveAgentFile());
    expect(await disk(A, "notes.txt")).toBe("mine");

    await type("mine again");
    await write(A, "notes.txt", "theirs again");
    await run(() => api.saveAgentFile());
    await run(() => api.handleDiskConflictReload());
    expect(buffer("notes.txt")).toMatchObject({ content: "theirs again", dirty: false });
  });

  it("doesn't take its own save for someone else's change", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("saved");
    await run(() => api.saveAgentFile());
    await type("saved, and typing on");
    watch!({ relPath: "notes.txt" });
    await settle(320);
    expect(api.diskConflictPath).toBeNull();
    await write(A, "notes.txt", "someone else");
    watch!({ relPath: "notes.txt" });
    await settle(320);
    expect(api.diskConflictPath).toBe("notes.txt");
  });

  it("clicking an open file again shows its current text", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await write(A, "notes.txt", "pulled");
    await run(() => api.openFileTab("notes.txt"));
    expect(buffer("notes.txt")?.content).toBe("pulled");
  });
});

describe("closing a tab", () => {
  beforeEach(async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("unsaved");
    await run(() => api.closeTab(0));
  });

  it("asks first, and Cancel keeps everything", async () => {
    expect(api.unsavedPrompt?.paths).toEqual(["notes.txt"]);
    await run(() => api.unsavedPrompt!.settle("cancel"));
    expect(api.openTabs).toHaveLength(1);
    expect(buffer("notes.txt")?.content).toBe("unsaved");
  });

  it("Save writes it, then closes", async () => {
    await run(() => api.unsavedPrompt!.settle("save"));
    expect(api.openTabs).toHaveLength(0);
    expect(await disk(A, "notes.txt")).toBe("unsaved");
  });

  it("stays open when the save fails", async () => {
    beforePut = async () => new Response("{}", { status: 500 });
    await run(() => api.unsavedPrompt!.settle("save"));
    expect(api.openTabs).toHaveLength(1);
    expect(buffer("notes.txt")?.dirty).toBe(true);
  });

  it("Don't save closes and leaves the file alone", async () => {
    await run(() => api.unsavedPrompt!.settle("discard"));
    expect(api.openTabs).toHaveLength(0);
    expect(await disk(A, "notes.txt")).toBe("A");
  });
});

describe("opening another folder", () => {
  it("closes the old folder's files, so none is saved into the new one", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await run(() => api.openWorkspaceFolder(B));
    expect(api.workspaceRoot).toBe(B);
    expect(api.openTabs).toEqual([]);
    await run(() => api.openFileTab("notes.txt"));
    expect(buffer("notes.txt")?.content).toBe("B");
  });

  it("asks about unsaved edits first; Save puts them in the folder they came from", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("edit in A");
    await run(() => api.openWorkspaceFolder(B));
    expect(api.workspaceRoot).toBe(A);
    await run(() => api.unsavedPrompt!.settle("cancel"));
    expect(api.workspaceRoot).toBe(A);
    expect(buffer("notes.txt")?.content).toBe("edit in A");

    await run(() => api.openWorkspaceFolder(B));
    await run(() => api.unsavedPrompt!.settle("save"));
    expect(api.workspaceRoot).toBe(B);
    expect(await disk(A, "notes.txt")).toBe("edit in A");
    expect(await disk(B, "notes.txt")).toBe("B");
  });

  it("stays put and says so when the folder is gone", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await run(() => api.openWorkspaceFolder(path.join(dir, "gone")));
    expect(api.workspaceRoot).toBe(A);
    expect(api.openTabs).toHaveLength(1);
    expect(notices).toHaveLength(1);
  });
});

describe("switching agent conversations", () => {
  const both = () => [conversation("one", A), conversation("two", B)];

  it("shows each one's own folder and files, re-read from disk", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await show("two", both());
    expect(api.workspaceRoot).toBe(B);
    expect(api.openTabs).toEqual([]);
    await write(A, "notes.txt", "pulled");
    await show("one", both());
    expect(api.workspaceRoot).toBe(A);
    expect(buffer("notes.txt")).toMatchObject({ content: "pulled", dirty: false });
  });

  it("keeps unsaved edits, and still notices the file changed meanwhile", async () => {
    await run(() => api.openFileTab("notes.txt"));
    await type("mine");
    await show("two", both());
    await write(A, "notes.txt", "theirs");
    await show("one", both());
    expect(buffer("notes.txt")).toMatchObject({ content: "mine", dirty: true });
    await run(() => api.saveAgentFile());
    expect(api.diskConflictPath).toBe("notes.txt");
    expect(await disk(A, "notes.txt")).toBe("theirs");
  });

  it("closes the previous project when the next one's folder is gone", async () => {
    await show("two", [conversation("one", A), conversation("two", path.join(dir, "gone"))]);
    expect(api.workspaceRoot).toBeNull();
    expect(api.workspaceFiles).toEqual([]);
    expect(notices).toHaveLength(1);
    const res = await filesRoute.GET({ url: "http://x/api/workspace/files" } as never);
    expect((await res.json()).root).toBeNull();
  });

  it("the last one picked wins when switching quickly", async () => {
    await act(async () => { root.render(createElement(Harness, { active: "two", conversations: both() })); });
    await show("one", both());
    expect(api.workspaceRoot).toBe(A);
  });
});

it("after a restart, reads files again and brings back only unsaved edits", async () => {
  await run(() => api.openFileTab("nested/notes.txt"));
  await run(() => api.openFileTab("notes.txt"));
  await type("unsaved");
  act(() => { window.dispatchEvent(new Event("beforeunload")); });
  act(() => root.unmount());
  await write(A, "nested/notes.txt", "pulled");
  setActiveWorkspaceRoot(null);
  __resetAgentSessionsForTests();

  root = createRoot(document.createElement("div"));
  await show("one", [conversation("one", A)]);
  expect(buffer("nested/notes.txt")).toMatchObject({ content: "pulled", dirty: false });
  expect(buffer("notes.txt")).toMatchObject({ content: "unsaved", dirty: true });
  await run(() => api.saveAgentFile());
  expect(await disk(A, "notes.txt")).toBe("unsaved");
});
