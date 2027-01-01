// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ImageAttachment, Message } from "@/types";
import { NOTICE_EVENT } from "@/lib/notices";
import { SCREEN_RE } from "./chatHelpers";
import { useChatSend } from "./useChatSend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("which messages ask about the screen", () => {
  it.each([
    "What's on my screen?", "what’s on my screen right now?", "what is on the display", "analyze my screen", "Look at my screen.",
    "describe my screen please", "Look at my screen and tell me what's wrong", "what's on my screen? Is that an error?",
  ])("%s", (text) => expect(SCREEN_RE.test(text)).toBe(true));
  it.each([
    "Analyze screenshots attached to this ticket", "describe screen reader support in React", "look at screen sizes and suggest breakpoints",
    "what is on screen time limits for kids", "Describe my screenplay", "look at my screen reader code", "analyze the screen component",
  ])("not: %s", (text) => expect(SCREEN_RE.test(text)).toBe(false));
});

let root: Root;
let chat: ReturnType<typeof useChatSend>;
let sent: { url: string; body: { provider?: string; model?: string; messages?: Message[] } | null }[];
let vision: boolean;
let input: string;
let notices: number;
let attached: ImageAttachment[];
let open: Conversation | null = null;
let added: string[] = [];
let errors: (string | undefined)[] = [];
let failedIn: string[] = [];
const onNotice = () => { notices++; };
const picture: ImageAttachment = { base64: "data:image/jpeg;base64,AA", mimeType: "image/jpeg", name: "screen.jpg" };
const urls = () => sent.map((s) => s.url.split("?")[0]);

function Harness() {
  chat = useChatSend({
    activeConversationId: "c", activeConversation: open, activeMode: "chat", messages: [], isLoading: false,
    setInput: (v: unknown) => { input = typeof v === "function" ? v(input) : (v as string); },
    chatSendsRef: { current: new Map() }, setLoadingConvIds: () => {}, provider: "ollama", selectedModel: "llava",
    workspaceRoot: null, memories: { legacy: [], global: [], project: [], conversation: [] }, setMemories: () => {}, userProfile: null, weather: null,
    customShortcuts: [], chatAttachments: attached, setChatAttachments: () => {}, chatDocs: [], setChatDocs: () => {},
    agentStreamIsRunning: false, agentStreamSend: async () => {}, pendingVersionsRef: { current: new Map() },
    upsertConversation: () => {}, addMessageToConversation: (_id: string, m: Message) => { added.push(m.content); errors.push(m.error); }, updateLastAssistantMessage: () => {}, updateMessageContent: () => {},
    finalizeStreamingMessage: () => {}, ensureActiveConversation: () => "c", autoRenameConversation: () => {}, addChatTokens: () => {}, speakReply: () => {}, onReplyFailed: (id: string) => { failedIn.push(id); },
  } as unknown as Parameters<typeof useChatSend>[0]);
  return null;
}
const run = (fn: () => unknown) => act(async () => { void fn(); await new Promise((r) => setTimeout(r, 20)); });
const send = async (text: string) => {
  act(() => root.render(createElement(Harness)));
  await run(() => chat.sendMessage(text));
};

beforeEach(() => {
  sent = [];
  vision = true;
  input = "";
  notices = 0;
  attached = [];
  errors = [];
  failedIn = [];
  localStorage.clear();
  window.addEventListener(NOTICE_EVENT, onNotice);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url, body: init?.body ? JSON.parse(init.body as string) : null });
    if (url.includes("capabilities")) return Response.json({ vision });
    if (url.includes("screen-capture")) return Response.json({ image: picture });
    return Response.json({ reply: "ok" });
  }));
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  window.removeEventListener(NOTICE_EVENT, onNotice);
  vi.unstubAllGlobals();
});

describe("asking about the screen", () => {
  it("takes nothing until the user agrees, then sends it to the chosen model", async () => {
    await send("What's on my screen?");
    expect(chat.screenPrompt).toMatchObject({ provider: "ollama", model: "llava" });
    expect(urls()).toEqual(["/api/models/capabilities"]);
    await run(() => chat.screenPrompt!.settle("send"));
    expect(urls().slice(1)).toEqual(["/api/screen-capture", "/api/chat"]);
    expect(sent[2].body).toMatchObject({ provider: "ollama", model: "llava" });
    expect(sent[2].body!.messages!.at(-1)!.attachments).toEqual([picture]);
    expect(chat.screenPrompt).toBeNull();
  });

  it("can go without the picture, or not go at all", async () => {
    await send("What's on my screen?");
    await run(() => chat.screenPrompt!.settle("without"));
    expect(urls()).toEqual(["/api/models/capabilities", "/api/chat"]);
    expect(sent[1].body!.messages!.at(-1)!.attachments ?? []).toEqual([]);
    sent = [];
    await run(() => chat.sendMessage("What's on my screen?"));
    await run(() => chat.screenPrompt!.settle("cancel"));
    expect(urls()).toEqual(["/api/models/capabilities"]);
    expect(input).toBe("What's on my screen?");
  });

  it("says so instead of asking when the model can't see images", async () => {
    vision = false;
    await send("What's on my screen?");
    expect(chat.screenPrompt).toBeNull();
    expect(urls()).toEqual(["/api/models/capabilities"]);
    expect(notices).toBe(1);
    expect(input).toBe("What's on my screen?");
  });

  it("leaves a message with its own picture alone", async () => {
    attached = [picture];
    await send("What's on the screen?");
    expect(urls()).toEqual(["/api/chat"]);
  });
});

describe("remember that …", () => {
  const replies = () => sent.filter((s) => s.url === "/api/chat").length;

  it("answers the rest of the message too", async () => {
    await send("Remember that I use tabs. Now format this file");
    expect(sent[0]).toMatchObject({ url: "/api/memory", body: { content: "I use tabs" } });
    expect(sent[1].url).toBe("/api/chat");
    expect(sent[1].body!.messages!.at(-1)!.content).toBe("Remember that I use tabs. Now format this file");
  });

  it("doesn't claim a memory was saved when it wasn't", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "disk full" }, { status: 500 })));
    await send("Remember that I use tabs");
    expect(replies()).toBe(0);
    expect(added.at(-1)).toMatch(/couldn't save/);
  });
});

describe("a reply that fails", () => {
  it("is marked as a failure, with the way out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ reply: "Marven couldn't reach Groq: GROQ_API_KEY is not set." }, { status: 503 })));
    await send("hello");
    expect(errors).toEqual([undefined, "key"]);
    expect(failedIn).toEqual(["c"]);
  });

  it("is marked when the server can't be reached at all", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await send("hello");
    expect(errors).toEqual([undefined, "other"]);
  });
});

it("doesn't send an edit that changed nothing, but does send a retry", async () => {
  const messages = [{ id: "u", role: "user", content: "hello" }, { id: "a", role: "assistant", content: "hi" }];
  open = { id: "c", name: "c", messages } as unknown as Conversation;
  act(() => root.render(createElement(Harness)));
  open = null;
  await run(() => chat.handleEditMessage("u", "hello\n"));
  expect(sent).toEqual([]);
  await run(() => chat.handleRetryMessage("a"));
  await run(() => chat.handleEditMessage("u", "hello there"));
  expect(sent.map((s) => s.body!.messages!.at(-1)!.content)).toEqual(["hello", "hello there"]);
});
