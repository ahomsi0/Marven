import { describe, it, expect } from "vitest";
import { wakeSegmentAction, SPEECH_END_MS, WAKE_SEGMENT_MS, WAKE_OVERLAP_MS } from "./segments";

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
