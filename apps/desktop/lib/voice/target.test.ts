import { describe, expect, it } from "vitest";
import { voiceTarget } from "./target";

const chat = { mode: "chat" } as const;
const agent = { mode: "agent" } as const;

describe("where a spoken request goes", () => {
  it.each([
    "what time is it?", "What's the weather like tomorrow?", "open Spotify", "Set a timer for 10 minutes", "volume up", "Who won the match yesterday?",
    "Tell me a joke.", "write an email to my landlord", "How do I make pasta?", "translate good morning to French", "add milk to my shopping list",
    "remind me to call Sam", "explain what an API is", "what is a function in Python?", "give me an idea for a game", "write a poem about my home",
    "change the subject", "make a plan for the weekend", "can you make me a quiz about history", "كم الساعة الآن", "ما هي عاصمة فرنسا", "اكتب رسالة لصديقي",
  ])("Chats, wherever the user is: %s", (text) => {
    expect(voiceTarget(text, chat)).toBe("chat");
    expect(voiceTarget(text, agent)).toBe("chat");
  });

  it.each([
    "fix the bug in the login page", "Run the tests.", "can you refactor this function", "add a unit test for the parser", "commit and push my code",
    "please install the npm dependencies", "fix the login page", "git status", "rename this component", "update the readme", "ask the agent to look at the logs",
    "أصلح الخطأ في الكود", "شغل الاختبارات",
  ])("Agents, wherever the user is: %s", (text) => {
    expect(voiceTarget(text, chat)).toBe("agent");
    expect(voiceTarget(text, agent)).toBe("agent");
  });

  it.each([
    "build me a landing page for my cafe", "Create a website.", "can you make a simple todo app", "make a new game", "اعمل لي موقع للمطعم",
  ])("a new project: %s", (text) => {
    expect(voiceTarget(text, chat)).toBe("new-project");
    expect(voiceTarget(text, agent)).toBe("new-project");
  });

  it.each([
    "make the header blue", "change it to green", "yes", "go ahead", "continue please", "why does this test fail?", "explain the code here", "undo that", "add a button",
  ])("Agents only with a project in front of the user: %s", (text) => {
    expect(voiceTarget(text, chat)).toBe("chat");
    expect(voiceTarget(text, agent)).toBe("agent");
  });

  it("finds its way back to the project after a question in Chats", () => {
    expect(voiceTarget("make the header blue", { mode: "chat", project: true })).toBe("agent");
    expect(voiceTarget("yes", { mode: "chat", project: true })).toBe("chat");
    expect(voiceTarget("write an email to my landlord", { mode: "chat", project: true })).toBe("chat");
  });

  it("does what it's told", () => {
    expect(voiceTarget("in chat, fix the code in this function", agent)).toBe("chat");
    expect(voiceTarget("tell the agent what time it is", chat)).toBe("agent");
  });
});
