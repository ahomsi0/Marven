// @vitest-environment jsdom
// Agent threads against the real route and a real SQLite file. "restart()"
// forgets the window's memory and, unless told otherwise, localStorage too.
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentMessage } from "@/types";
import * as route from "@/app/api/storage/agent-sessions/route";
import {
  __resetAgentSessionsForTests, hydrateAgentSessions, loadAgentSessionsFile, onAgentSessionsAdopted,
  removePersistedSession, saveAgentSessionsFile, sendAgentSessionsNow, upsertPersistedSession, type AdoptedSession,
} from "./agentSession";
import { NOTICE_EVENT, type Notice } from "./notices";
import { __resetConversationStoreForTests, getConversationStore } from "./serverConversationStore";

let dir: string;
let online: boolean;
let notices: Notice[];
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

const msg = (id: string, content = id): AgentMessage => ({ id, role: "user", content });
const thread = (id: string, messages: AgentMessage[], buffers: { path: string; content: string; dirty: boolean }[] = []) =>
  saveAgentSessionsFile(upsertPersistedSession(loadAgentSessionsFile(), id, { messages, openTabs: [], activeTabIndex: -1, buffers }));
const ids = (id: string) => loadAgentSessionsFile()[id]?.messages.map((m) => m.id);
const inDb = (id: string) => (getConversationStore().listAgentSessions()[id]?.messages as AgentMessage[] | undefined)?.map((m) => m.id);
const restart = (keepLocal = false) => {
  __resetAgentSessionsForTests();
  if (!keepLocal) localStorage.clear();
};
/** savedAt has millisecond steps; make sure the next save is later. */
const tick = () => new Promise((r) => setTimeout(r, 3));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-threads-"));
  vi.stubEnv("MARVEN_USER_DATA", dir);
  __resetConversationStoreForTests();
  restart();
  online = true;
  notices = [];
  window.addEventListener(NOTICE_EVENT, onNotice);
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (!online) throw new TypeError("Failed to fetch");
    const req = { headers: new Headers(), json: async () => JSON.parse(init!.body as string) } as never;
    return init?.method === "PUT" ? route.PUT(req) : route.GET(req);
  }));
});
afterEach(() => {
  __resetAgentSessionsForTests();
  __resetConversationStoreForTests();
  window.removeEventListener(NOTICE_EVENT, onNotice);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("agent threads on disk", () => {
  it("come back when browser storage was wiped", async () => {
    thread("c1", [msg("a"), msg("b")]);
    await sendAgentSessionsNow();
    restart();
    expect(ids("c1")).toBeUndefined();
    await hydrateAgentSessions();
    expect(ids("c1")).toEqual(["a", "b"]);
  });

  it("from an older version are copied over on first start", async () => {
    thread("c1", [msg("a")]);
    restart(true);
    await hydrateAgentSessions();
    await sendAgentSessionsNow();
    expect(inDb("c1")).toEqual(["a"]);
  });

  it("aren't overwritten by the empty thread shown while they load", async () => {
    thread("c1", [msg("a"), msg("b")]);
    await sendAgentSessionsNow();
    restart();
    await tick();
    const adopted: AdoptedSession[] = [];
    onAgentSessionsAdopted((list) => adopted.push(...list));
    thread("c1", []); // what the page saves on startup, with a later time
    await sendAgentSessionsNow();
    expect(ids("c1")).toEqual(["a", "b"]);
    expect(inDb("c1")).toEqual(["a", "b"]);
    expect(adopted.map((a) => a.id)).toEqual(["c1"]);
  });

  it("keep messages sent while they load", async () => {
    thread("c1", [msg("a")]);
    await sendAgentSessionsNow();
    restart();
    await tick();
    thread("c1", [msg("new")], [{ path: "x.ts", content: "edit", dirty: true }]);
    await sendAgentSessionsNow();
    expect(inDb("c1")).toEqual(["a", "new"]);
    expect(loadAgentSessionsFile().c1.buffers).toHaveLength(1);
  });

  it("stay cleared when browser storage still has the old ones", async () => {
    thread("c1", [msg("a")]);
    const old = localStorage.getItem("marven_agent_sessions_v1")!;
    await tick();
    thread("c1", []);
    await sendAgentSessionsNow();
    restart();
    localStorage.setItem("marven_agent_sessions_v1", old);
    await hydrateAgentSessions();
    expect(ids("c1")).toEqual([]);
  });

  it("nothing is sent before the stored ones could be read", async () => {
    thread("c1", [msg("a")]);
    await sendAgentSessionsNow();
    restart();
    online = false;
    thread("c1", []);
    await sendAgentSessionsNow();
    online = true;
    expect(inDb("c1")).toEqual(["a"]);
    await sendAgentSessionsNow();
    expect(ids("c1")).toEqual(["a"]);
  });

  it("only the changed one is sent", async () => {
    thread("c1", [msg("a")]);
    thread("c2", [msg("b")]);
    await sendAgentSessionsNow();
    vi.mocked(fetch).mockClear();
    thread("c2", [msg("b"), msg("c")]);
    await sendAgentSessionsNow();
    expect(vi.mocked(fetch).mock.calls).toHaveLength(1);
    expect(Object.keys(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string).sessions)).toEqual(["c2"]);
  });

  it("go when their conversation is deleted, and don't come back", async () => {
    thread("c1", [msg("a")]);
    await sendAgentSessionsNow();
    saveAgentSessionsFile(removePersistedSession(loadAgentSessionsFile(), "c1"));
    getConversationStore().upsertMany([], ["c1"]);
    await sendAgentSessionsNow();
    expect(inDb("c1")).toBeUndefined();
  });

  describe("when browser storage is full", () => {
    beforeEach(() => {
      const set = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
        if (v.length > 5000) throw new DOMException("full", "QuotaExceededError");
        set.call(this, k, v);
      });
    });

    it("every message still reaches the disk", async () => {
      const big = msg("big", "x".repeat(20_000));
      thread("c1", [big]);
      thread("c2", [msg("b")]);
      await sendAgentSessionsNow();
      expect(notices).toEqual([]);
      thread("c2", [msg("b"), msg("c")]);
      // The big one is on disk already, so the small unsent one fits.
      expect(localStorage.getItem("marven_agent_sessions_v1")).toContain('"c2"');
      restart(true);
      await hydrateAgentSessions();
      expect(ids("c1")).toEqual(["big"]);
      expect(ids("c2")).toEqual(["b", "c"]);
    });

    it("warns once when neither place can take them", async () => {
      online = false;
      thread("c1", [msg("big", "x".repeat(20_000))]);
      await sendAgentSessionsNow();
      await sendAgentSessionsNow();
      expect(notices).toHaveLength(1);
    });
  });
});
