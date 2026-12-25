import { describe, it, expect } from "vitest";
import { buildSystemPrompt } from "./chatPrompt";

const empty = { global: [], project: [], conversation: [], legacy: [] };
const now = new Date("2026-11-23T10:30:00");

describe("buildSystemPrompt", () => {
  it("introduces Marven and the current date", () => {
    const prompt = buildSystemPrompt(null, empty, { now, platform: "macOS" });
    expect(prompt).toContain("You are Marven");
    expect(prompt).toContain("Current date and time:");
    expect(prompt).not.toContain("The user's name is");
  });
  it("adds the user's name", () => {
    expect(buildSystemPrompt("Ahmad", empty, { now, platform: "macOS" })).toContain("The user's name is Ahmad.");
  });
  it("includes memories", () => {
    const prompt = buildSystemPrompt(null, { ...empty, global: ["Likes mint tea"] }, { now, platform: "macOS" });
    expect(prompt).toContain("Likes mint tea");
  });
  it("never lets the model claim it controlled the computer", () => {
    for (const platform of ["macOS", "Windows", "Linux"] as const) {
      const prompt = buildSystemPrompt(null, empty, { now, platform });
      expect(prompt).toContain(`runs ${platform}`);
      expect(prompt).toContain("Never say you did");
      expect(prompt).not.toMatch(/you always can|Never say you are unable/);
      expect(prompt.includes("volume up")).toBe(platform === "macOS");
    }
  });
  it("lists no commands when a custom prompt has turned them off, and only Mini Me's own there", () => {
    expect(buildSystemPrompt(null, empty, { now, actions: false })).not.toContain("open Spotify");
    expect(buildSystemPrompt(null, empty, { now, actions: "mini-me" })).not.toContain("remember that");
  });
});
