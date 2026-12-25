import { describe, it, expect } from "vitest";
import { parseRememberCommand } from "./memoryHelpers";

describe("parseRememberCommand", () => {
  it.each([
    ["remember that I prefer dark mode", "I prefer dark mode"],
    ["Remember: my dog is called Rex.", "my dog is called Rex."],
    ["don't forget that the build runs on Fridays", "the build runs on Fridays"],
    ["Please don\u2019t forget that I use v2.5 of the API", "I use v2.5 of the API"],
  ])("%s", (text, memory) => expect(parseRememberCommand(text)).toEqual({ memory, more: false }));

  it("keeps only the first sentence, and says the message goes on", () => {
    expect(parseRememberCommand("Remember that I use tabs. Now format this file")).toEqual({ memory: "I use tabs", more: true });
    expect(parseRememberCommand("Remember that I use tabs\nformat this:\nx")).toEqual({ memory: "I use tabs", more: true });
  });

  it.each([
    "Remember the login bug? Fix it on Safari too", "remember that login bug? fix it", "Remember to add tests", "what do you remember?", "remember", "hello",
  ])("leaves a request for the model: %s", (text) => expect(parseRememberCommand(text)).toBeNull());
});
