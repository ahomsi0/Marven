// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { saveConversations, loadConversations } from "./storage";
import type { Conversation } from "@/types";

function makeConversation(withImage: boolean): Conversation {
  return {
    id: "c1",
    name: "Test",
    mode: "chat",
    createdAt: new Date("2020-01-01").toISOString(),
    updatedAt: new Date("2020-01-01").toISOString(),
    messages: [
      {
        id: "m1",
        role: "user",
        content: "hello",
        timestamp: new Date("2020-01-01"),
        ...(withImage
          ? { attachments: [{ base64: "data:image/png;base64,AAAA", mimeType: "image/png" as const, name: "x.png" }] }
          : {}),
      },
    ],
  };
}

describe("saveConversations", () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    vi.spyOn(Storage.prototype, "getItem").mockImplementation((k) => store[k] ?? null);
  });
  afterEach(() => vi.restoreAllMocks());

  it("saves and round-trips normally", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((k, v) => {
      store[k] = v;
    });
    const result = saveConversations([makeConversation(false)]);
    expect(result).toEqual({ ok: true, trimmed: false });
    expect(loadConversations()[0].messages[0].content).toBe("hello");
  });

  it("degrades gracefully on quota error by dropping attachments but keeping text", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((k, v) => {
      if (v.includes('"base64"')) {
        const e = new Error("quota");
        e.name = "QuotaExceededError";
        throw e;
      }
      store[k] = v;
    });
    const result = saveConversations([makeConversation(true)]);
    expect(result.ok).toBe(true);
    expect(result.trimmed).toBe(true);
    // Persisted payload keeps the message text but not the image blob.
    const persisted = loadConversations();
    expect(persisted[0].messages[0].content).toBe("hello");
    expect(persisted[0].messages[0].attachments).toBeUndefined();
  });

  it("reports failure when even the trimmed payload cannot be stored", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      const e = new Error("quota");
      e.name = "QuotaExceededError";
      throw e;
    });
    const result = saveConversations([makeConversation(true)]);
    expect(result.ok).toBe(false);
  });
});

describe("loadConversations: messages saved mid-reply", () => {
  beforeEach(() => localStorage.clear());

  it("clears the streaming flag and drops empty interrupted bubbles", () => {
    localStorage.setItem(
      "marven_conversations",
      JSON.stringify([
        {
          id: "c1",
          name: "x",
          mode: "chat",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messages: [
            { id: "u", role: "user", content: "hi", timestamp: "2026-01-01T00:00:00Z" },
            { id: "a", role: "assistant", content: "partial answer", isStreaming: true, timestamp: "2026-01-01T00:00:01Z" },
            { id: "e", role: "assistant", content: "  ", isStreaming: true, timestamp: "2026-01-01T00:00:02Z" },
          ],
        },
      ]),
    );
    const [c] = loadConversations();
    expect(c.messages.map((m) => m.id)).toEqual(["u", "a"]);
    expect(c.messages[1].isStreaming).toBe(false);
    expect(c.messages[1].content).toBe("partial answer");
  });
});

describe("nextConversationAfterDelete", () => {
  const c = (id: string, mode: "chat" | "agent", updatedAt: string) =>
    ({ id, name: id, mode, messages: [], createdAt: updatedAt, updatedAt }) as never;
  it("opens the most recent conversation of the same kind", async () => {
    const { nextConversationAfterDelete } = await import("./storage");
    const list = [c("a1", "agent", "2026-01-01"), c("c1", "chat", "2026-03-01"), c("a2", "agent", "2026-02-01"), c("a3", "agent", "2026-04-01")];
    expect(nextConversationAfterDelete(list, "a3")).toBe("a2");
    expect(nextConversationAfterDelete(list, "c1")).toBe("a3"); // no chats left: most recent of any kind
    expect(nextConversationAfterDelete([c("x", "chat", "2026-01-01")], "x")).toBeNull();
  });
});
