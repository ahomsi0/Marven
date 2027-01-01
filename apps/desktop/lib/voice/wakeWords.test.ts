import { describe, expect, it } from "vitest";
import { addWakeWords, heardAsWakeWord, storedWakeWords } from "./wakeWords";

describe("the user's wake words", () => {
  it("keeps the one word from before there was a list", () => {
    expect(storedWakeWords({ customWakeWord: " doby " })).toEqual(["doby"]);
    expect(storedWakeWords({ customWakeWord: "" })).toEqual([]);
    expect(storedWakeWords(null)).toEqual([]);
  });
  it("the list wins over the old word, also when it was emptied", () => {
    expect(storedWakeWords({ customWakeWord: "doby", customWakeWords: ["Jarvis", 3, "jarvis", ""] })).toEqual(["Jarvis"]);
    expect(storedWakeWords({ customWakeWord: "doby", customWakeWords: [] })).toEqual([]);
  });
  it("adds one or several, once each", () => {
    expect(addWakeWords(["doby"], "Hey  Assistant")).toEqual(["doby", "Hey Assistant"]);
    expect(addWakeWords(["doby"], "jarvis, Doby, كمبيوتر")).toEqual(["doby", "jarvis", "كمبيوتر"]);
    expect(addWakeWords([], "Hey, Jarvis")).toEqual(["Jarvis"]);
  });
  it("never takes something that would match everything", () => {
    for (const typed of ["", " ", ".", "a", "!!!"]) expect(addWakeWords(["doby"], typed)).toEqual(["doby"]);
  });
});

it("offers what was heard instead of a wake word", () => {
  expect(heardAsWakeWord("Hey, Charles.")).toBe("Charles");
  expect(heardAsWakeWord("Don't guess")).toBe("Don't guess");
  expect(heardAsWakeWord("what a lovely day it is")).toBeNull();
  expect(heardAsWakeWord("Hey.")).toBeNull();
});
