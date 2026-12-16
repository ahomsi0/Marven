// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_KEYS, BackupError, addMissing, backupFileName, collectBackup, describeRestore, mergeAgentSessions,
  mergeConversationsForImport, mergeMemories, parseBackup, untrustConnectors,
} from "./backup";
import type { Conversation } from "@/types";

const conv = (id: string, updatedAt: string, name = id): Conversation =>
  ({ id, name, mode: "chat", messages: [], createdAt: "2026-01-01T00:00:00Z", updatedAt }) as Conversation;

beforeEach(() => localStorage.clear());

describe("collectBackup / parseBackup", () => {
  it("round-trips everything a backup holds, and never includes API keys", () => {
    localStorage.setItem(BACKUP_KEYS.conversations, JSON.stringify([conv("a", "2026-01-02T00:00:00Z")]));
    localStorage.setItem(BACKUP_KEYS.folders, JSON.stringify([{ id: "f1", name: "Work", createdAt: "x" }]));
    localStorage.setItem(BACKUP_KEYS.memories, JSON.stringify(["likes tea"]));
    localStorage.setItem(BACKUP_KEYS.customShortcuts, JSON.stringify([{ trigger: "gh", url: "https://github.com" }]));
    localStorage.setItem(BACKUP_KEYS.systemPrompt, "Be brief.");
    localStorage.setItem("marven_groq_api_key", "gsk_secret");
    const b = collectBackup(localStorage, "2.24.0", new Date("2026-12-16T10:00:00Z"));
    const text = JSON.stringify(b);
    expect(text).not.toContain("gsk_secret");
    const back = parseBackup(text);
    expect(back.appVersion).toBe("2.24.0");
    expect(back.data.conversations.map((c) => c.id)).toEqual(["a"]);
    expect(back.data.folders).toHaveLength(1);
    expect(back.data.memories).toEqual(["likes tea"]);
    expect(back.data.customShortcuts).toEqual([{ trigger: "gh", url: "https://github.com" }]);
    expect(back.data.systemPrompt).toBe("Be brief.");
    expect(backupFileName(new Date("2026-12-16T10:00:00Z"))).toBe("marven-backup-2026-12-16.json");
  });

  it("rejects files that aren't backups, and backups from a newer Marven", () => {
    expect(() => parseBackup("not json")).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ hello: 1 }))).toThrow(/isn't a Marven backup/);
    expect(() => parseBackup(JSON.stringify({ format: "marven-backup", version: 99, data: {} }))).toThrow(/newer version/);
  });

  it("drops malformed entries instead of failing the whole restore", () => {
    const b = parseBackup(JSON.stringify({
      format: "marven-backup", version: 1, data: { conversations: [conv("ok", "2026-01-01"), { id: 3 }, { name: "no id" }] },
    }));
    expect(b.data.conversations.map((c) => c.id)).toEqual(["ok"]);
  });
});

describe("merging a restore", () => {
  it("adds new chats, takes newer copies, and keeps newer local ones", () => {
    const current = [conv("a", "2026-03-01", "mine A"), conv("b", "2026-01-01", "old B")];
    const imported = [conv("a", "2026-02-01", "backup A"), conv("b", "2026-05-01", "new B"), conv("c", "2026-01-01")];
    const r = mergeConversationsForImport(current, imported);
    expect(r.conversations.map((c) => `${c.id}:${c.name}`)).toEqual(["a:mine A", "b:new B", "c:c"]);
    expect(r).toMatchObject({ added: 1, updated: 1 });
  });

  it("merges the rest without losing anything", () => {
    expect(addMissing([{ id: "1" }], [{ id: "1" }, { id: "2" }], (x) => x.id)).toEqual({ items: [{ id: "1" }, { id: "2" }], added: 1 });
    expect(mergeMemories(["a"], ["a", "b", "b"])).toEqual({ items: ["a", "b"], added: 1 });
    expect(mergeAgentSessions({ x: "mine", y: "mine" }, { x: "theirs", y: "theirs", z: "theirs" }, new Set(["y"])))
      .toEqual({ x: "mine", y: "theirs", z: "theirs" });
  });

  it("restores connectors switched off and untrusted, so their commands are approved again", () => {
    expect(untrustConnectors([{ id: "m", name: "fs", command: "npx x", enabled: true, trusted: true }]))
      .toEqual([{ id: "m", name: "fs", command: "npx x", enabled: false, trusted: false }]);
  });

  it("says what happened", () => {
    expect(describeRestore({ added: 2, updated: 1, folders: 1, other: 0 })).toBe("Restored: 2 chats added, 1 updated with a newer copy, 1 folder.");
    expect(describeRestore({ added: 0, updated: 0, folders: 0, other: 0 })).toMatch(/already in Marven/);
  });
});
