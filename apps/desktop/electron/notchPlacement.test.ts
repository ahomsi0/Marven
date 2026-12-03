import { describe, it, expect } from "vitest";
import { createRequire } from "module";

// notchPlacement.js is CommonJS (Electron main process).
const require = createRequire(import.meta.url);
type Rect = { x: number; y: number; width: number; height: number };
const P = require("./notchPlacement") as {
  notchLayout: (d: { bounds: Rect; workArea: Rect; internal?: boolean }) => {
    x: number; y: number; width: number; height: number; topInset: number; notched: boolean;
  };
  sanitizeNotchStatus: (v: unknown) => { state: string; text: string };
  WINDOW_WIDTH: number;
  BODY_HEIGHT: number;
};

const display = (bounds: Rect, menuBar: number, internal: boolean) => ({
  bounds,
  workArea: { x: bounds.x, y: bounds.y + menuBar, width: bounds.width, height: bounds.height - menuBar - 70 },
  internal,
});

describe("notchLayout", () => {
  it("hangs from the top center of a notched built-in display, text below the notch", () => {
    const l = P.notchLayout(display({ x: 0, y: 0, width: 1512, height: 982 }, 37, true));
    expect(l.notched).toBe(true);
    expect(l.topInset).toBe(37);
    expect(l.y).toBe(0);
    expect(l.x + l.width / 2).toBe(756);
    expect(l.height).toBe(37 + P.BODY_HEIGHT);
  });

  it("treats a regular menu bar or an external display as no notch", () => {
    for (const d of [
      display({ x: 0, y: 0, width: 1440, height: 900 }, 24, true),
      display({ x: 0, y: 0, width: 1440, height: 900 }, 30, true),
      display({ x: 1512, y: -200, width: 2560, height: 1440 }, 37, false),
    ]) {
      const l = P.notchLayout(d);
      expect(l.notched).toBe(false);
      expect(l.topInset).toBe(0);
      expect(l.y).toBe(d.bounds.y);
      expect(l.x).toBe(Math.round(d.bounds.x + (d.bounds.width - P.WINDOW_WIDTH) / 2));
    }
  });

  it("leaves room for a possible notch when a built-in display hides its menu bar", () => {
    const l = P.notchLayout(display({ x: 0, y: 0, width: 1512, height: 982 }, 0, true));
    expect(l.notched).toBe(false);
    expect(l.topInset).toBeGreaterThan(0);
  });

  it("never gets wider than a tiny display", () => {
    const l = P.notchLayout(display({ x: 0, y: 0, width: 300, height: 400 }, 24, false));
    expect(l.width).toBe(300);
    expect(l.x).toBe(0);
  });
});

describe("sanitizeNotchStatus", () => {
  it("keeps known states and trims text", () => {
    expect(P.sanitizeNotchStatus({ state: "thinking", text: "  what's\nup  " })).toEqual({ state: "thinking", text: "what's up" });
    expect(P.sanitizeNotchStatus({ state: "reply", text: "x".repeat(500) }).text).toHaveLength(200);
  });

  it("turns anything else into idle", () => {
    for (const v of [null, "speaking", { state: "explode" }, { state: "__proto__" }]) {
      expect(P.sanitizeNotchStatus(v)).toEqual({ state: "idle", text: "" });
    }
    expect(P.sanitizeNotchStatus({ state: "listening", text: 42 })).toEqual({ state: "listening", text: "" });
  });
});
