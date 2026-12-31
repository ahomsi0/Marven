import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUpdateStatus } from "./updateStatus";

it("remembers a waiting update through later checks", () => {
  const send = vi.fn();
  const status = createUpdateStatus(send);
  expect(status.current()).toBeNull();
  status.report({ type: "available", version: "2.0.0" });
  status.report({ type: "progress", percent: 40, transferred: 40, total: 100, bytesPerSecond: 10 });
  // Progress reports don't carry the version; the window still shows it.
  expect(status.current()).toMatchObject({ type: "progress", percent: 40, version: "2.0.0" });
  status.report({ type: "ready", version: "2.0.0" });
  status.report({ type: "error", message: "offline" });
  status.report({ type: "up-to-date" });
  expect(status.current()).toEqual({ type: "ready", version: "2.0.0" });
  expect(send).toHaveBeenLastCalledWith({ type: "ready", version: "2.0.0" });
  status.report({ type: "ready", version: "2.0.1" });
  expect(status.current()).toEqual({ type: "ready", version: "2.0.1" });
});

describe("time left", () => {
  const MB = 1024 * 1024;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function download() {
    const status = createUpdateStatus(vi.fn());
    const started = Date.now();
    let transferred = 0;
    status.report({ type: "available", version: "2.0.0" });
    return {
      status,
      /** Downloads at one speed, reporting every second with the updater's average speed. */
      run(seconds: number, mbPerSecond: number) {
        for (let i = 0; i < seconds; i++) {
          vi.advanceTimersByTime(1000);
          transferred += mbPerSecond * MB;
          const bytesPerSecond = Math.round(transferred / ((Date.now() - started) / 1000));
          status.report({ type: "progress", percent: Math.round(transferred / (2 * MB)), transferred, total: 200 * MB, bytesPerSecond });
        }
        return status.current();
      },
    };
  }

  it("is known from the first report", () => {
    expect(download().run(1, 10)).toMatchObject({ version: "2.0.0", secondsLeft: 19 });
  });

  it("follows the current speed, not the average since the start", () => {
    const d = download();
    expect(d.run(10, 10)).toMatchObject({ secondsLeft: 10 });
    // The connection gets ten times slower: 88 MB left at 1 MB/s.
    expect(d.run(12, 1)).toMatchObject({ bytesPerSecond: MB, secondsLeft: 88 });
  });

  it("goes away when no data arrives, and comes back", () => {
    const d = download();
    d.run(5, 10);
    vi.advanceTimersByTime(10_000);
    expect(d.status.current()).toMatchObject({ type: "progress", version: "2.0.0", stalled: true, bytesPerSecond: 0, secondsLeft: undefined });
    d.run(3, 10);
    expect(d.status.current()!.stalled).toBeUndefined();
    expect(d.status.current()).toMatchObject({ secondsLeft: 12 });
  });

  it("starts over when the download does", () => {
    const { status, run } = download();
    run(10, 10);
    status.report({ type: "progress", percent: 0, transferred: MB, total: 200 * MB, bytesPerSecond: MB });
    expect(status.current()).toMatchObject({ bytesPerSecond: MB, secondsLeft: 199 });
  });

  it("doesn't call a finished or failed download stalled", () => {
    const d = download();
    expect(d.run(20, 10)).toMatchObject({ secondsLeft: 0 });
    vi.advanceTimersByTime(60_000);
    expect(d.status.current()!.stalled).toBeUndefined();
    const failed = download();
    failed.run(2, 10);
    failed.status.report({ type: "error", message: "offline" });
    vi.advanceTimersByTime(60_000);
    expect(failed.status.current()).toMatchObject({ type: "error", message: "offline" });
  });
});
