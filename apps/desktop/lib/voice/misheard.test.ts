import { expect, it, vi } from "vitest";
import { approvalAsked, askedTogether, type AskedAloud } from "./misheard";

it("doesn't make a yes of words that were heard well the first time", () => {
  const q = approvalAsked("a", vi.fn());
  expect(["A groove.", "Yes, agreem.", ""].map((first) => q.answer("Approve it.", first))).toEqual(["yes", "yes", "yes"]);
  expect(["Approve it?", "A groove?", "I can’t approve.", "He approved.", "I disapprove.", "Disallow it.", "Nope.", "Reject all.", "I refuse.", "Stop.", "No, the groove.", "لا أعرف"].map((first) => q.answer("Approve it.", first))).toEqual(Array(12).fill(null));
  expect(q.answer("No, deny it.", "No, the luggage.")).toBe("no");
});

it("lets words answer the first of several questions that they fit", () => {
  const missed = vi.fn();
  const model: AskedAloud = { id: "m", answer: (text) => (text === "Claude" ? "claude" : null), missed };
  const both = askedTogether(approvalAsked("a", missed), null, model)!;
  expect([both.id, both.answer("Approve."), both.answer("Claude"), both.answer("Banana")]).toEqual(["a m", "yes", "claude", null]);
  both.missed("Banana");
  expect(missed).toHaveBeenCalledTimes(2);
  expect(askedTogether(null, null)).toBeNull();
});
