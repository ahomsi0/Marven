import { describe, it, expect } from "vitest";
import { findWake } from "./wake";

describe("findWake", () => {
  it("finds the wake phrase at the start, with or without a command", () => {
    expect(findWake("Hey Marvin.")).toEqual({ command: "", custom: false });
    expect(findWake("Hey Marven, what time is it?")).toEqual({ command: "what time is it?", custom: false });
    expect(findWake("Okay, Marvin, open my downloads.")).toEqual({ command: "open my downloads.", custom: false });
  });

  it("finds it after other speech the mic picked up first", () => {
    // Seen from Parakeet when the phrase followed other talk without a pause.
    expect(findWake("And that was the end of the story. Hey, Marvin, what time is it?"))
      .toEqual({ command: "what time is it?", custom: false });
    expect(findWake("so yeah hey marvin open youtube")).toEqual({ command: "open youtube", custom: false });
  });

  it("takes the command after the last wake phrase", () => {
    expect(findWake("Hey Marvin. Hey Marvin, mute")).toEqual({ command: "mute", custom: false });
  });

  it("still needs the hey/ok prefix and a word boundary", () => {
    expect(findWake("Marvin went to the shops")).toBeNull();
    expect(findWake("They're more than...")).toBeNull();
    expect(findWake("whey marvin")).toBeNull();
    expect(findWake("hey marvellous day")).toBeNull();
    expect(findWake("")).toBeNull();
  });

  it("matches a custom wake phrase anywhere, as whole words", () => {
    expect(findWake("hello there, Doby. Play music", "doby")).toEqual({ command: "Play music", custom: true });
    expect(findWake("Hey assistant, lock the screen", "Hey Assistant")).toEqual({ command: "lock the screen", custom: true });
    expect(findWake("adobe photoshop", "doby")).toBeNull();
    expect(findWake("dobyx", "doby")).toBeNull();
  });

  it("treats regex characters in a custom phrase literally", () => {
    expect(findWake("ok (bot) go", "(bot)")).toEqual({ command: "go", custom: true });
    expect(findWake("ok bot go", "(bot)")).toBeNull();
  });

  it("prefers whichever wake phrase comes last", () => {
    expect(findWake("doby, hey marvin, mute", "doby")).toEqual({ command: "mute", custom: false });
    expect(findWake("hey marvin doby mute", "doby")).toEqual({ command: "mute", custom: true });
  });
});

describe("findWake: near misses", () => {
  it("needs the whole name, and isn't fooled by Marvin Gaye", () => {
    expect(findWake("ok marv, what time is it")).toBeNull();
    expect(findWake("hey marvin gaye is playing")).toBeNull();
    expect(findWake("hey marvin, what time is it")?.command).toBe("what time is it");
  });
});

describe("findWake in Arabic", () => {
  it("hears Hey Marven written in Arabic letters and keeps the command", () => {
    expect(findWake("هاي مارفن افتح الإعدادات")).toEqual({ command: "افتح الإعدادات", custom: false });
    expect(findWake("هي مارفين، ما الطقس اليوم")?.command).toBe("ما الطقس اليوم");
    expect(findWake("أوكي مارفن")?.command).toBe("");
    // How multilingual Whisper actually wrote it from Arabic speech.
    expect(findWake("هاي معرفن افتح الى عدادات من فضلك")?.command).toBe("افتح الى عدادات من فضلك");
  });

  it("needs the hey/ok part and whole words", () => {
    expect(findWake("مارفن افتح الإعدادات")).toBeNull();
    expect(findWake("هاي مارفنات")).toBeNull();
  });
});
