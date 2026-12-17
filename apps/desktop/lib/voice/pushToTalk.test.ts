import { describe, it, expect } from "vitest";
import { parsePushToTalkKey, isPushToTalkKey, releaseKind, HOLD_MS } from "./pushToTalk";

describe("push-to-talk", () => {
  it("reads the saved key, falling back to off", () => {
    expect(parsePushToTalkKey("AltRight")).toBe("AltRight");
    expect(parsePushToTalkKey("F9")).toBe("F9");
    expect(parsePushToTalkKey("KeyA")).toBe("off");
    expect(parsePushToTalkKey(undefined)).toBe("off");
  });

  it("matches the physical key and never when off", () => {
    expect(isPushToTalkKey({ code: "AltRight" }, "AltRight")).toBe(true);
    expect(isPushToTalkKey({ code: "AltLeft" }, "AltRight")).toBe(false);
    expect(isPushToTalkKey({ code: "F8" }, "off")).toBe(false);
  });

  it("tells a tap from a hold", () => {
    expect(releaseKind(1000, 1000 + HOLD_MS - 1)).toBe("tap");
    expect(releaseKind(1000, 1000 + HOLD_MS)).toBe("hold");
  });
});
