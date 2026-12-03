import { describe, it, expect } from "vitest";
import { deriveNotchStatus, notchLine, NEW_SESSION, type NotchInputs, type VoiceSession } from "./status";

const quiet: NotchInputs = { listening: false, transcribing: false, busy: false, speaking: false, lastAssistant: null };
const sent: VoiceSession = { heard: "what's the weather", replyAfterId: "a1", error: null };
const old = { id: "a1", content: "An older answer" };
const fresh = { id: "a2", content: "**Sunny**, 21°C.\n\nMore detail below." };

describe("deriveNotchStatus", () => {
  it("is idle without a session", () => {
    expect(deriveNotchStatus(null, { ...quiet, listening: true })).toEqual({ state: "idle", text: "" });
  });

  it("follows a request from the mic to the reply", () => {
    expect(deriveNotchStatus(NEW_SESSION, { ...quiet, listening: true }).state).toBe("listening");
    expect(deriveNotchStatus(NEW_SESSION, { ...quiet, transcribing: true }).state).toBe("transcribing");
    expect(deriveNotchStatus(NEW_SESSION, quiet).state).toBe("transcribing");
    expect(deriveNotchStatus(sent, { ...quiet, busy: true, lastAssistant: old })).toEqual({ state: "thinking", text: "what's the weather" });
    expect(deriveNotchStatus(sent, { ...quiet, speaking: true, lastAssistant: fresh })).toEqual({ state: "speaking", text: "Sunny, 21°C." });
    expect(deriveNotchStatus(sent, { ...quiet, lastAssistant: fresh })).toEqual({ state: "reply", text: "Sunny, 21°C." });
  });

  it("doesn't mistake the previous answer for the reply", () => {
    expect(deriveNotchStatus(sent, { ...quiet, lastAssistant: old }).state).toBe("thinking");
  });

  it("shows a voice error", () => {
    expect(deriveNotchStatus({ ...NEW_SESSION, error: "Microphone blocked" }, { ...quiet, listening: true }))
      .toEqual({ state: "error", text: "Microphone blocked" });
  });
});

describe("notchLine", () => {
  it("keeps the first readable line without markdown", () => {
    expect(notchLine("## Plan\n- step one")).toBe("Plan");
    expect(notchLine("```js\ncode()\n```\nSee [the docs](https://x.y) and `npm i`")).toBe("See the docs and npm i");
    expect(notchLine("")).toBe("");
  });

  it("shortens long lines", () => {
    const line = notchLine("word ".repeat(100), 40);
    expect(line.length).toBeLessThanOrEqual(40);
    expect(line.endsWith("…")).toBe(true);
  });
});
