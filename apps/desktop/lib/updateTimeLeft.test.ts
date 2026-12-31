import { afterEach, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { updateTimeLeft } from "./updateTimeLeft";

const left = (secondsLeft?: number, more = {}) =>
  updateTimeLeft({ type: "progress", transferred: 1, total: 100, secondsLeft, ...more }, i18n.t, i18n.language);

afterEach(async () => {
  await i18n.changeLanguage("en");
});

it("rounds the time left", () => {
  expect([3, 12, 50, 52, 80, 170, 80 * 60, 100 * 60, 5 * 3600].map((s) => left(s))).toEqual([
    "A few seconds left",
    "About 20 seconds left",
    "About 50 seconds left",
    "About 1 minute left",
    "About 1 minute left",
    "About 3 minutes left",
    "About 80 minutes left",
    "About 2 hours left",
    "About 5 hours left",
  ]);
});

it("says what it is waiting for when there is no estimate", () => {
  expect(left(undefined)).toBe("");
  expect(left(undefined, { stalled: true })).toBe("Waiting for the internet…");
  expect(left(0, { transferred: 100 })).toBe("Finishing…");
});

it("speaks Arabic", async () => {
  await i18n.changeLanguage("ar");
  expect(left(170)).toBe("الوقت المتبقي: 3 دقائق تقريبًا");
});
