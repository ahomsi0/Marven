import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileBuffer } from "./editorBuffers";
import { UNKNOWN_VERSION } from "./editorBuffers";
import { __resetAgentSessionsForTests, buffersToEntries, entriesToBuffers, saveAgentSessionsFile, type PersistedAgentSession } from "./agentSession";

afterEach(() => {
  __resetAgentSessionsForTests();
  vi.unstubAllGlobals();
});

describe("agentSession", () => {
  it("round-trips unsaved edits with their folder and version", () => {
    const buf: FileBuffer = { content: "hello", dirty: true, loading: false, root: "/a", version: "v1" };
    expect(entriesToBuffers(buffersToEntries(new Map([["a.ts", buf]]))).get("a.ts")).toEqual(buf);
  });

  it("doesn't keep the text of files without edits, so an old copy can't come back", () => {
    const clean = { content: "OLD", dirty: false };
    expect(buffersToEntries(new Map([["a.ts", { ...clean, loading: false }]]))).toEqual([]);
    expect(entriesToBuffers([{ path: "a.ts", ...clean }]).size).toBe(0);
  });

  it("treats edits from older versions carefully", () => {
    const restored = entriesToBuffers([
      { path: "a.ts", content: "edited", dirty: true },
      { path: "cut.ts", content: "half a fi\n/* …truncated for storage … */", dirty: true },
    ]);
    expect(restored.get("a.ts")?.version).toBe(UNKNOWN_VERSION);
    expect(restored.has("cut.ts")).toBe(false);
  });

  it("leaves a big buffer out when storage is full, never part of it", () => {
    let stored = "";
    vi.stubGlobal("window", {});
    vi.stubGlobal("fetch", undefined);
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: (_: string, v: string) => {
        if (v.length > 150_000) throw new Error("QuotaExceededError");
        stored = v;
      },
    });
    const session: PersistedAgentSession = {
      messages: [], openTabs: [], activeTabIndex: 0, savedAt: "",
      buffers: [
        { path: "big.ts", content: "x".repeat(200_000), dirty: true },
        { path: "small.ts", content: "y", dirty: true },
      ],
    };
    saveAgentSessionsFile({ c1: session });
    expect(JSON.parse(stored).c1.buffers.map((b: { path: string }) => b.path)).toEqual(["small.ts"]);
  });
});
