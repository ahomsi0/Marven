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

  it("answers to the name alone when he is being called", () => {
    expect(findWake("Marven, open my downloads.")).toEqual({ command: "open my downloads.", custom: false });
    expect(findWake("Marvin.")).toEqual({ command: "", custom: false });
    expect(findWake("marven what time is it")?.command).toBe("what time is it");
    expect(findWake("That was good. Marvin, can you turn it up?")?.command).toBe("can you turn it up?");
    expect(findWake("Hi Marven, tell me a joke")?.command).toBe("tell me a joke");
    expect(findWake("Um, Marvin, mute")?.command).toBe("mute");
  });

  it("hears a question as one, with or without the comma", () => {
    for (const [name, own] of [["Marven", []], ["Jarvis", ["Jarvis"]]] as const)
      for (const ask of ["who painted the Mona Lisa?", "is it raining?", "will it rain?", "did they win?", "could you mute?", "what's on?", "in Tokyo, what time is it?"])
        expect(findWake(`${name}, ${ask}`, [...own])?.command, `${name} ${ask}`).toBe(ask);
    expect(findWake("marven is it raining")?.command).toBe("is it raining");
    expect(findWake("marven who won the match")?.command).toBe("who won the match");
  });

  it("isn't called when somebody talks about him, or about something else", () => {
    for (const text of [
      "Marvin went to the shops", "Marvin is late again", "Marvin's car broke down", "Marvin and Sue are here", "Marvin, and then Sue", "I told Marvin to come",
      "we watched Marvin yesterday", "My app Marven is nice", "I think we should eat at seven tonight.", "Hey Martin, can you hear me?", "Marvellous, let's go", "Thank you.", ".",
    ]) expect(findWake(text), text).toBeNull();
  });

  it("still needs a word boundary", () => {
    expect(findWake("They're more than...")).toBeNull();
    expect(findWake("whey marvin")).toBeNull();
    expect(findWake("hey marvellous day")).toBeNull();
    expect(findWake("")).toBeNull();
  });

  it("answers to the user's own words, as whole words", () => {
    const own = ["doby", "Hey Assistant", "computer"];
    expect(findWake("hello there, Doby. Play music", own)).toEqual({ command: "Play music", custom: "doby" });
    expect(findWake("hey doby mute", own)).toEqual({ command: "mute", custom: "doby" });
    expect(findWake("so yeah okay doby open youtube", own)).toEqual({ command: "open youtube", custom: "doby" });
    expect(findWake("well hey assistant, lock the screen", own)).toEqual({ command: "lock the screen", custom: "Hey Assistant" });
    expect(findWake("Computer, mute", own)).toEqual({ command: "mute", custom: "computer" });
    expect(findWake("Marven, mute", own)).toEqual({ command: "mute", custom: false });
    expect(findWake("adobe photoshop", own)).toBeNull();
    expect(findWake("dobyx", own)).toBeNull();
  });

  it("doesn't react to one of them inside ordinary talk", () => {
    for (const text of ["I bought a new computer yesterday", "Computer is broken again", "the computer and the phone", "we saw doby on tv"])
      expect(findWake(text, ["doby", "computer"]), text).toBeNull();
  });

  it("treats regex characters in a custom phrase literally", () => {
    expect(findWake("ok (bot) go", ["(bot)"])).toEqual({ command: "go", custom: "(bot)" });
    expect(findWake("ok bot go", ["(bot)"])).toBeNull();
  });

  it("prefers whichever wake phrase comes last", () => {
    expect(findWake("doby, hey marvin, mute", ["doby"])).toEqual({ command: "mute", custom: false });
    expect(findWake("hey marvin, doby mute", ["doby"])).toEqual({ command: "mute", custom: "doby" });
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

  it("answers to the name alone, as a whole word", () => {
    expect(findWake("مارفن افتح الإعدادات")?.command).toBe("افتح الإعدادات");
    expect(findWake("يا مارفن، كم الساعة")?.command).toBe("كم الساعة");
    expect(findWake("مارفن هو تطبيق")).toBeNull();
    expect(findWake("رأيت مارفن أمس")).toBeNull();
    expect(findWake("هاي مارفنات")).toBeNull();
  });
});
