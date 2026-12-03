// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { getWakeWordOn, setWakeWordOn } from "./wakeSetting";

describe("wake word setting", () => {
  beforeEach(() => localStorage.clear());

  it("is off until turned on", () => {
    expect(getWakeWordOn()).toBe(false);
  });

  it("remembers the last choice", () => {
    setWakeWordOn(true);
    expect(getWakeWordOn()).toBe(true);
    setWakeWordOn(false);
    expect(getWakeWordOn()).toBe(false);
  });

  it("treats unexpected stored values as off", () => {
    localStorage.setItem("marven-wake-word", "yes");
    expect(getWakeWordOn()).toBe(false);
  });
});
