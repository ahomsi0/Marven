import { describe, it, expect } from "vitest";
import { wakeSegmentAction, withLead, SPEECH_END_MS, WAKE_SEGMENT_MS, WAKE_OVERLAP_MS } from "./segments";

const base = { speaking: true, silenceMs: 0, soundMs: 0 };

describe("wakeSegmentAction", () => {
  it("waits while nothing has been heard", () => {
    expect(wakeSegmentAction({ speaking: false, silenceMs: 0, soundMs: 0 })).toBe("none");
  });

  it("ends the segment after a pause", () => {
    expect(wakeSegmentAction({ ...base, silenceMs: SPEECH_END_MS - 1, soundMs: 1000 })).toBe("none");
    expect(wakeSegmentAction({ ...base, silenceMs: SPEECH_END_MS, soundMs: 1000 })).toBe("end");
  });

  it("rolls to a new segment when sound goes on without a pause", () => {
    expect(wakeSegmentAction({ ...base, soundMs: WAKE_SEGMENT_MS - 1 })).toBe("none");
    expect(wakeSegmentAction({ ...base, soundMs: WAKE_SEGMENT_MS })).toBe("roll");
  });

  it("prefers ending on a pause over rolling", () => {
    expect(wakeSegmentAction({ ...base, silenceMs: SPEECH_END_MS, soundMs: WAKE_SEGMENT_MS * 2 })).toBe("end");
  });

  it("overlaps segments by more than a spoken wake phrase", () => {
    // "Hey Marven" takes well under a second; it must fit whole in the overlap.
    expect(WAKE_OVERLAP_MS).toBeGreaterThanOrEqual(1200);
    expect(WAKE_OVERLAP_MS).toBeLessThan(WAKE_SEGMENT_MS / 2);
  });
});

describe("after the wake phrase", () => {
  it("waits for the command, and ends after a real pause", async () => {
    const { followAction, COMMAND_END_SILENCE_MS, FOLLOW_WAIT_EMPTY_MS, FOLLOW_WAIT_WITH_COMMAND_MS, COMMAND_MAX_MS } = await import("./segments");
    expect(followAction({ heardSpeech: false, silenceMs: 0, elapsedMs: FOLLOW_WAIT_EMPTY_MS - 1, hasCommand: false })).toBe("wait");
    expect(followAction({ heardSpeech: false, silenceMs: 0, elapsedMs: FOLLOW_WAIT_EMPTY_MS, hasCommand: false })).toBe("finish");
    expect(followAction({ heardSpeech: false, silenceMs: 0, elapsedMs: FOLLOW_WAIT_WITH_COMMAND_MS, hasCommand: true })).toBe("finish");
    // A 600 ms pause mid-command no longer ends it.
    expect(followAction({ heardSpeech: true, silenceMs: 600, elapsedMs: 3000, hasCommand: true })).toBe("wait");
    expect(followAction({ heardSpeech: true, silenceMs: COMMAND_END_SILENCE_MS, elapsedMs: 3000, hasCommand: true })).toBe("finish");
    expect(followAction({ heardSpeech: true, silenceMs: 0, elapsedMs: COMMAND_MAX_MS, hasCommand: true })).toBe("finish");
  });

  it("joins pieces, keeping words two overlapping pieces both heard once", async () => {
    const { joinTranscripts } = await import("./segments");
    expect(joinTranscripts("open the", "settings page", false)).toBe("open the settings page");
    expect(joinTranscripts("open the settings", "the settings page please", true)).toBe("open the settings page please");
    expect(joinTranscripts("Open the Settings.", "settings, page", true)).toBe("Open the Settings. page");
    expect(joinTranscripts("", "hello", true)).toBe("hello");
    expect(joinTranscripts("a b", "c d", true)).toBe("a b c d");
  });

  it("raises the speech threshold in a noisy room and lowers it again", async () => {
    const { nextNoiseFloor, speechThreshold, MIN_SPEECH_RMS } = await import("./segments");
    let floor = 0;
    for (let i = 0; i < 400; i++) floor = nextNoiseFloor(floor, 0.01); // steady background noise
    expect(speechThreshold(floor)).toBeGreaterThan(0.02);
    for (let i = 0; i < 400; i++) floor = nextNoiseFloor(floor, 0.001); // room goes quiet
    expect(speechThreshold(floor)).toBe(MIN_SPEECH_RMS);
    const before = floor;
    expect(nextNoiseFloor(before, 0.5)).toBe(before); // speech doesn't move it
  });
});

it("gives words the asked-for quiet before them, cut off or added", () => {
  const sound = Float32Array.from({ length: 1600 }, (_, i) => i + 1); // 100 ms
  expect([...withLead(sound, 90, 60)].slice(0, 2)).toEqual([481, 482]);
  const added = withLead(sound, 20, 60);
  expect([added.length, added[639], added[640]]).toEqual([2240, 0, 1]);
  expect(withLead(sound, 60, 60)).toEqual(sound);
});
