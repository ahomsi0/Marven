import { describe, expect, it } from "vitest";
import { addTimer, loadTimers, saveTimers, timeLeft, timerLength, timerName, TIMERS_KEY } from "./timers";

const store = (value?: string) => {
  const data: Record<string, string> = value === undefined ? {} : { [TIMERS_KEY]: value };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
};

describe("timers", () => {
  it("come back after a restart with the same end time", () => {
    const s = store();
    saveTimers(s, addTimer([], 300_000, "Tea", 1000));
    expect(loadTimers(s)).toMatchObject([{ name: "Tea", ms: 300_000, endsAt: 301_000 }]);
  });

  it("ignores anything in storage that isn't a timer", () => {
    expect(loadTimers(store("{oops"))).toEqual([]);
    expect(loadTimers(store('{"a":1}'))).toEqual([]);
    const good = { id: "a", name: "", ms: 1000, endsAt: 5 };
    expect(loadTimers(store(JSON.stringify([null, { ...good, endsAt: "5" }, { ...good, ms: 0 }, good])))).toEqual([good]);
  });

  it("keeps the soonest first", () => {
    expect(addTimer(addTimer([], 600_000, "b", 0), 60_000, "a", 0).map((t) => t.name)).toEqual(["a", "b"]);
  });

  it("takes the name from the request", () => {
    expect(timerName("set a timer for 5 minutes for tea")).toBe("Tea");
    expect(timerName("timer 10 min to call the bank.")).toBe("Call the bank");
    expect(timerName("set a timer for 5 minutes")).toBe("");
  });

  it("says its length in the largest whole unit", () => {
    expect(timerLength(300_000)).toEqual({ unit: "minute", n: 5 });
    expect(timerLength(7_200_000)).toEqual({ unit: "hour", n: 2 });
    expect(timerLength(5_400_000)).toEqual({ unit: "minute", n: 90 });
    expect(timerLength(90_000)).toEqual({ unit: "second", n: 90 });
  });

  it("counts down", () => {
    expect(timeLeft(272_000, 0)).toBe("4:32");
    expect(timeLeft(3_872_000, 0)).toBe("1:04:32");
    expect(timeLeft(100, 0)).toBe("0:01");
    expect(timeLeft(0, 5)).toBe("0:00");
  });
});
