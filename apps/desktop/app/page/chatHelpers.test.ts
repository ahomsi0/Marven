import { describe, expect, it } from "vitest";
import type { Message } from "@/types";
import { EARLIER_DOCS_CHARS, HISTORY_TURNS, buildHistory, firstSentMessageId } from "./chatHelpers";

const msg = (content: string, doc?: { name: string; text: string }): Message => ({
  id: content, role: "user", content, timestamp: new Date(), ...(doc ? { docs: [{ ...doc, mimeType: "text/plain" }] } : {}),
});
const doc = (name: string, size = 0) => ({ name, text: `text of ${name} `.padEnd(size, name[0]) });

describe("documents in the chat history", () => {
  it("are still there for a follow-up question, once each", () => {
    const history = buildHistory([msg("summarize", doc("plan.pdf")), msg("again", doc("plan.pdf")), msg("what about step 2?")]);
    const all = history.map((h) => h.content).join("\n");
    expect(all.split("text of plan.pdf")).toHaveLength(2);
    expect(history[2].content).toBe("what about step 2?");
  });

  it("stay when their message is no longer in the window", () => {
    const later = Array.from({ length: 30 }, (_, i) => msg(`q${i}`));
    const history = buildHistory([msg("read", doc("plan.pdf")), ...later]);
    expect(history).toHaveLength(20);
    expect(history[0].content).toContain("text of plan.pdf");
  });

  it("send the current message's whole, and earlier ones newest first within the limit", () => {
    const big = EARLIER_DOCS_CHARS * 2;
    const [oldest, older, now] = buildHistory([msg("1", doc("a.txt", 100)), msg("2", doc("b.txt", big)), msg("3", doc("c.txt", big))]);
    expect(now.content.length).toBeGreaterThan(big);
    expect(older.content.length).toBeLessThan(EARLIER_DOCS_CHARS + 300);
    expect(older.content).toContain("The rest of this document is left out");
    expect(oldest.content).toContain("a.txt was attached earlier, but there is no room");
  });
});

describe("failed replies", () => {
  const say = (role: "user" | "assistant", content: string, extra: Partial<Message> = {}): Message =>
    ({ id: content, role, content, timestamp: new Date(), ...extra });
  const failed = say("assistant", "bad key", { error: "key" });

  it("never reach the model, and the messages still alternate", () => {
    const history = buildHistory([say("user", "hi"), say("assistant", "hello"), say("user", "one"), failed, failed, say("user", "two")]);
    expect(history.map((m) => [m.role, m.content])).toEqual([["user", "hi"], ["assistant", "hello"], ["user", "one\n\ntwo"]]);
  });

  it("keep the part of a reply that did arrive", () => {
    const history = buildHistory([say("user", "one"), say("assistant", "half"), failed, say("user", "two")]);
    expect(history.map((m) => m.content)).toEqual(["one", "half", "two"]);
  });
});

describe("firstSentMessageId", () => {
  const thread = (n: number): Message[] =>
    Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? "assistant" : "user", content: `${i}`, timestamp: new Date() }));

  it("is null while everything is sent, then names the oldest message that goes with the next one", () => {
    expect(firstSentMessageId(thread(HISTORY_TURNS - 1))).toBeNull();
    const longer = thread(HISTORY_TURNS + 4);
    const next: Message = { id: "next", role: "user", content: "next", timestamp: new Date() };
    const sent = buildHistory([...longer, next]);
    expect(firstSentMessageId(longer)).toBe(`m${sent[0].content}`);
  });
});
