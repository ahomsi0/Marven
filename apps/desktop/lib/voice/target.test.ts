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

  // Talks about code, sites or apps, and still isn't a job for an agent.
  it.each([
    "Create a logo for my website.", "Make a list of good apps.", "Make me a list of websites for cheap flights.", "Create an account on the website.", "Create a marketing plan for my app.",
    "Create a workout program for me.", "Create a project proposal.", "Start a game of trivia.", "Start a new game", "Make a quiz about my favourite apps", "Write an email to my boss about the project.", "اكتب رسالة عن المشروع", "Create a QR code for my wifi.",
    "Change the door code to 1234.", "Write a script for a wedding speech.", "Write a message to my branch manager.", "Remind me to push the project deadline.", "Make a list of python tutorials.",
    "اعمل لي برنامج رياضي", "اعمل صفحة عن تاريخ لبنان",
    "Make me a gym program", "Create a fitness program for me", "Create a 12 week program for weight loss", "Create a study program for my exams", "Make a program for the wedding", "Make a science project for my son",
    "Create a school project about volcanoes", "I need a good website for recipes", "I want a good game to play", "I want a game for my phone", "Start Spotify app", "Make me better at games",
    "بدي برنامج لتخفيف الوزن", "اعمل لي برنامج دراسة", "Set a reminder to push the code tomorrow", "Set a reminder to fix the bug", "Add finish the API to my to-do list", "Add learn Python to my to-do list",
    "Write an article about Python", "Write a report about the project", "Write a resume for a React developer", "Yes, fix it", "It still doesn't work",
  ])("Chats: %s", (text) => expect(voiceTarget(text, chat)).toBe("chat"));
  it.each(["Write an email to the team about the new website", "Write a poem about the color blue", "Write a LinkedIn post about my new website", "Write a message to my branch manager."])(
    "Chats, also with a project: %s", (text) => {
      expect(voiceTarget(text, { mode: "chat", project: true })).toBe("chat");
      expect(voiceTarget(text, { mode: "agent", project: true })).toBe("chat");
    });

  it.each([
    "I want to build a website for my cafe", "Can you help me build a website?", "Help me build an app for tracking water", "Hey can you build me a website?", "Create website for my cafe",
    "Build me an online store", "I want a website for my cafe", "أريد موقع لمطعمي",
    "Build me a website please", "Build me a website now", "Build me a landing page today", "Build me a website selling shoes", "Can you build me a website from scratch?", "Make me a website of my photos",
    "Build me an app I can use to track water", "Build me a game similar to Snake", "I'd like you to build me a website", "I would like you to create an app", "I need to build a website for my cafe", "We need to build a website",
    "Go ahead and build me a website", "Yes build me a website", "Create a new project", "Start a new project", "Create a school website", "Build me a fitness app",
    "من فضلك اعمل لي موقع", "لو سمحت، اعمل لي موقع", "ممكن تعمل لي موقع لمطعمي", "اعملي موقع لمطعمي", "اعمللي تطبيق", "ابنيلي موقع", "أنشئ لي موقعا لمطعمي",
  ])("a new project, never the last one's folder: %s", (text) => {
    for (const project of [true, false]) expect(voiceTarget(text, { mode: "chat", project })).toBe("new-project");
  });

  it.each([
    "Create a new page in my app", "Create a new landing page in this project", "Create a new API endpoint", "Create an API endpoint for users", "Create a contact form for the website", "Make a header for my website",
    "Make a dark mode for the app", "Add a list of products to my site", "Add a message component", "Create a messages page", "Yes, go ahead", "Yes, do it", "Yes, please do", "Okay, continue", "Use the second option", "The first one", "Looks good", "The tests are still failing", "There's a bug in the login page",
    "The login button doesn't work", "Deploy to Vercel", "Push to GitHub", "Start the dev server", "Make the title bigger", "What did you change?",
    "Yes, fix it", "Yes, please fix it", "Yes, make it blue", "No, make it red", "Great, now make it blue", "Yes, use the second one", "It still doesn't work", "That didn't work", "It's not working", "Try a different approach",
  ])("the agent that is open: %s", (text) => expect(voiceTarget(text, { mode: "agent", project: true })).toBe("agent"));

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
