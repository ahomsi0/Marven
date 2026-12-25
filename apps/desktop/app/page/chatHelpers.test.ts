import { describe, expect, it } from "vitest";
import type { Message } from "@/types";
import { EARLIER_DOCS_CHARS, buildHistory } from "./chatHelpers";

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
