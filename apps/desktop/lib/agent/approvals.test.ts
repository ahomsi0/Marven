import { describe, it, expect, vi, afterEach } from "vitest";
import { registerApproval, registerScopedApproval, resolveApproval, hasPending } from "./approvals";

describe("approvals", () => {
  afterEach(() => vi.useRealTimers());

  it("resolves with accept=true", async () => {
    const p = registerApproval("call-1");
    queueMicrotask(() => resolveApproval("call-1", true));
    await expect(p).resolves.toBe(true);
  });

  it("resolves with accept=false", async () => {
    const p = registerApproval("call-2");
    queueMicrotask(() => resolveApproval("call-2", false));
    await expect(p).resolves.toBe(false);
  });

  it("waits for as long as it takes, until it's answered or the run is stopped", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    let answer: boolean | undefined;
    const p = registerApproval("call-3", stop.signal).then((accept) => { answer = accept; });
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(answer).toBeUndefined();
    expect(hasPending("call-3")).toBe(true);
    stop.abort();
    await p;
    expect(answer).toBe(false);
    expect(hasPending("call-3")).toBe(false);
  });

  it("hasPending returns true while gated, false after resolve", () => {
    registerApproval("call-4");
    expect(hasPending("call-4")).toBe(true);
    resolveApproval("call-4", true);
    expect(hasPending("call-4")).toBe(false);
  });

  it("resolveApproval is a no-op for unknown callId", () => {
    expect(() => resolveApproval("nope", true)).not.toThrow();
  });

  it("collision: second register rejects prior promise", async () => {
    const p1 = registerApproval("call-collision");
    const p2 = registerApproval("call-collision");  // collides
    resolveApproval("call-collision", true);
    await expect(p1).resolves.toBe(false);  // prior rejected
    await expect(p2).resolves.toBe(true);   // current accepted
  });
});

describe("registerScopedApproval", () => {
  it("resolves with the scope the user chose", async () => {
    const p = registerScopedApproval("s1");
    expect(resolveApproval("s1", true, "site")).toBe(true);
    await expect(p).resolves.toEqual({ accept: true, scope: "site" });
  });

  it("defaults to once", async () => {
    const p = registerScopedApproval("s2");
    resolveApproval("s2", true);
    await expect(p).resolves.toEqual({ accept: true, scope: "once" });
  });

  it("leaves boolean approvals unchanged", async () => {
    const p = registerApproval("s4");
    resolveApproval("s4", true, "site");
    await expect(p).resolves.toBe(true);
  });
});
