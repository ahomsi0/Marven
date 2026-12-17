import { describe, expect, it } from "vitest";
import { autoFixAttemptOf, buildAutoFixPrompt, verifyCommandFailed } from "./autoFix";

describe("auto-fix helpers", () => {
  it("recognises failed checks", () => {
    expect(verifyCommandFailed("FAIL src/a.test.ts\n[exit code: 1]")).toBe(true);
    expect(verifyCommandFailed("Command failed to start: npm")).toBe(true);
    expect(verifyCommandFailed("...\n[killed: timed out after 30000ms]")).toBe(true);
    expect(verifyCommandFailed("All good\n[exit code: 0]")).toBe(false);
  });

  it("builds a prompt with each failure's end, capped in size", () => {
    const long = "x".repeat(10_000) + "\nError: expected 2 to be 3";
    const p = buildAutoFixPrompt([{ command: "npm test", output: long }, { command: "npm run lint", output: "lint error" }], 1);
    expect(p.startsWith("Auto-fix (attempt 1 of 2):")).toBe(true);
    expect(p).toContain("$ npm test");
    expect(p).toContain("Error: expected 2 to be 3");
    expect(p).toContain("$ npm run lint");
    expect(p.length).toBeLessThan(10_500);
    expect(p).toMatch(/Don't weaken, skip or delete tests/);
    expect(autoFixAttemptOf(p)).toBe(1);
    expect(autoFixAttemptOf("please fix")).toBeNull();
  });
});
