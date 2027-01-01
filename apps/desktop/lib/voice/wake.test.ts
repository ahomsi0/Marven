import { describe, it, expect } from "vitest";
import { findWake, withoutWake } from "./wake";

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
    expect(findWake("hey marvin, doby, mute", ["doby"])).toEqual({ command: "mute", custom: false });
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

  it("isn't called by any sentence that starts with the name", () => {
    for (const text of [
      "Marvin called me yesterday.", "Marvin can't come tonight.", "Marvin just texted me.", "Marvin got a new job.", "Marvin should be here soon.", "Marvin needs a new car.", "Marvin sent me the report.",
      "Marvin hasn't called.", "Marvin wasn't there.", "Marvin set the table.", "Marvin did the dishes.", "Marvin does it every day.", "Marvin is the best.", "Where is Marvin?", "Call Marvin.", "Okay. Marvin called me.", "Marvin read the book.", "We are hiring, computer people.", "Thanks, Sam. I saw Marvin.",
      "مارفن ذهب إلى المدرسة", "مارفن اتصل بي أمس", "مارفن وسارة هنا", "مارفن، وسارة", "مارفن لا يعمل",
      "Computer science is hard.", "Computer games are fun.", "Computer crashed again.", "Phone, computer, charger, everything's packed.", "I turned off the computer.",
    ]) expect(findWake(text, ["computer"]), text).toBeNull();
  });

  it("is called in the ways people do", () => {
    for (const [text, command] of [
      ["What time is it, Marven?", "What time is it?"], ["Open YouTube, Marven.", "Open YouTube."], ["What's on, Jarvis?", "What's on?"], ["What is the capital of France? Jarvis.", "What is the capital of France?"], ["We are late. Open my calendar, please, Marven.", "Open my calendar, please."],
      ["Good morning, Marvin. What's the weather?", "What's the weather?"], ["Well, Marven, what time is it", "what time is it"], ["Hey there Marven, what time is it", "what time is it"],
      ["Marven is the door locked?", "is the door locked?"], ["Marven, lights off", "lights off"], ["Marven!", ""], ["Jarvis play some jazz", "play some jazz"], ["Jarvis set a timer for ten minutes", "set a timer for ten minutes"],
      ["Hey. Marven. Mute", "Mute"],
      ["مرحبا مارفن، كم الساعة", "كم الساعة"], ["طيب يا مارفن كم الساعة", "كم الساعة"], ["مارفن من هو رئيس فرنسا", "من هو رئيس فرنسا"], ["يا مارفن من فضلك افتح يوتيوب", "من فضلك افتح يوتيوب"], ["يا مرفن كم الساعة", "كم الساعة"],
      ["كم الساعة يا مارفن؟", "كم الساعة؟"], ["كم الساعة، يا مارفن؟", "كم الساعة؟"], ["كم الساعة؟ يا مارفن.", "كم الساعة؟"], ["افتح يوتيوب يا مارفن", "افتح يوتيوب"], ["شكرا يا مارفن", "شكرا"],
      ["يا مارفن ممكن تفتح يوتيوب", "ممكن تفتح يوتيوب"], ["يا مارفن ما الطقس اليوم", "ما الطقس اليوم"], ["يا مارفن حط موسيقى", "حط موسيقى"], ["يا مارفن وين المطعم", "وين المطعم"],
    ]) expect(findWake(text, ["Jarvis"])?.command, text).toBe(command);
  });

  it("keeps a request whole when a Marvin comes up in it", () => {
    expect(findWake("Hey Marven, write an email to Sam. Marvin needs the report by Friday.")?.command).toBe("write an email to Sam. Marvin needs the report by Friday.");
    expect(findWake("Marven, write to Sam. Marvin, the boss, wants it.")?.command).toBe("write to Sam. Marvin, the boss, wants it.");
    expect(withoutWake("Write an email to Sam. Marvin called and wants a refund.")).toBe("Write an email to Sam. Marvin called and wants a refund.");
    expect(withoutWake("Write to Sam. Marvin, what a name.")).toBe("Write to Sam. Marvin, what a name.");
    expect(withoutWake("hey marven, hey marven open youtube")).toBe("open youtube");
    expect(withoutWake("Jarvis, Marven, mute", ["Jarvis"])).toBe("mute");
    expect(withoutWake("Marven")).toBe("");
  });

  it("stays quick with a long transcript", () => {
    const long = "so um well hey there good morning computer what ".repeat(400);
    const start = performance.now();
    findWake(long, ["computer", "Jarvis", "Hey Assistant"]);
    findWake("please ".repeat(700), ["computer"]);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("knows the user's own word in the ways speech engines write it", () => {
    // What two engines made of "Jarvis" in fourteen voices.
    for (const [text, command] of [
      ["Jovis", ""], ["Hey, Jovis.", ""], ["Hey drivers", ""], ["Drivers what time is it", "what time is it"], ["Javis, what time is it?", "what time is it?"],
      ["Jovis, open YouTube.", "open YouTube."], ["Jervous", ""], ["Hey Travis, call Javis", "call Javis"],
    ]) expect(findWake(text, ["Jarvis"]), text).toEqual({ command, custom: "Jarvis" });
    expect(findWake("hey javis, mute", ["Hey Jarvis"])?.command).toBe("mute");
    for (const text of ["Drivers are paid well.", "What do you think, Travis?", "The service was slow.", "Nervous, are you?", "Call Travis."]) expect(findWake(text, ["Jarvis"]), text).toBeNull();
    expect(findWake("Never, what a day", ["Nova"])).toBeNull();
  });
});

it("leaves somebody else's name further on in the request", () => {
  expect(findWake("Hey Jarvis, write an email: Hello Travis, the invoice is attached.", ["Jarvis"])?.command).toBe("write an email: Hello Travis, the invoice is attached.");
  expect(findWake("Hey Jovis, write an email: Hello Travis, see you.", ["Jarvis"])?.command).toBe("write an email: Hello Travis, see you.");
  expect(withoutWake("write an email: Hello Travis, see you.", ["Jarvis"])).toBe("write an email: Hello Travis, see you.");
  expect(withoutWake("Hey Jovis, mute", ["Jarvis"])).toBe("mute");
});

it("doesn't hear a name in everyday words", () => {
  const heard: [string, string][] = [["Simon", "Someone please open the door."], ["Simon", "Hey, someone is at the door."], ["Claude", "Hey, could you pass me the salt?"], ["Claude", "Okay, could we go now?"], ["Dexter", "Doctor, what do you think?"], ["Master", "Mister."], ["Friday", "Fired."]];
  for (const [word, text] of heard) expect(findWake(text, [word]), text).toBeNull();
  expect(findWake("Computer, what time is it?", ["Computer"])).not.toBeNull();
});
