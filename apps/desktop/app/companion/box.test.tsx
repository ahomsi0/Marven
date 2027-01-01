// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMiniMeHandoff } from "@/app/page/useMiniMe";
import type { AgentWaiting } from "@/lib/companion/bridge";
import { HISTORY_KEY } from "@/lib/companion/brain";
import { loadChats } from "@/lib/companion/handover";
import { loadTimers, TIMERS_KEY } from "@/lib/companion/timers";
import type { AgentEvent, AgentMessage } from "@/types";
import CompanionPage from "./page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
/** What main would send: channel → the page's callback. */
let on: Record<string, (data?: unknown) => void>;
let companion: Record<string, ReturnType<typeof vi.fn>>;
/** Write to the answer being streamed. */
let reply: { write: (text: string) => void; end: () => void };
let signal: AbortSignal | null;

const subscribe = (name: string) => vi.fn((cb: (data?: unknown) => void) => {
  on[name] = cb;
  return () => {};
});

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  on = {};
  signal = null;
  companion = {
    getSettings: vi.fn(async () => null),
    getPosition: vi.fn(async () => null),
    onHoldMic: vi.fn(() => () => {}),
    getHoldMic: vi.fn(async () => false),
    getAgentWaiting: vi.fn(async () => null),
    listProjects: vi.fn(async () => []),
    openInMarven: vi.fn(async () => ({ ok: true })),
    readClipboard: vi.fn(async () => "some copied text"),
    onAgentWaiting: subscribe("agentWaiting"),
    onSettings: subscribe("settings"),
    onPosition: subscribe("position"),
    onOpenInput: subscribe("openInput"),
    onListen: subscribe("listen"),
    onPreviewOpenInMarven: subscribe("previewOpen"),
  };
  for (const name of ["setInteractive", "setHitRects", "setFocusable", "setBubbleRect", "walkTo", "stop", "drag", "drop", "returnHome", "openSettings", "previewReload", "reviewAgent"]) {
    companion[name] = vi.fn();
  }
  (window as unknown as { marvenElectron: unknown }).marvenElectron = { platform: "darwin", companion };
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "/api/chat") return new Response("{}");
    signal = init!.signal as AbortSignal;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        reply = { write: (text) => c.enqueue(new TextEncoder().encode(text)), end: () => c.close() };
      },
    });
    return new Response(body, { headers: { "content-type": "text/plain" } });
  }));
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as unknown as { marvenElectron?: unknown }).marvenElectron;
});

const wait = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = async () => {
  await act(async () => root.render(createElement(CompanionPage)));
  // Quiet: speech isn't part of these.
  await act(async () => on.settings({ speak: false, scale: 3, activity: "still", drop: "stay", personality: "playful", sleepMinutes: 5, wakeWord: false, projectsDir: "", look: null }));
};
const button = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`no "${name}" button in: ${box.textContent}`);
  await act(async () => b.click());
  await wait();
};
const pressHim = async () => {
  const him = box.querySelector("canvas")!.parentElement!;
  act(() => void him.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  act(() => void him.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })));
  await wait(300); // he waits out a double-click
};
const type = (text: string) => {
  const input = box.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
};
const ask = async (text: string) => {
  const input = type(text);
  await act(async () => void input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await wait();
};
const isOpen = () => !!box.querySelector("input");

describe("answers", () => {
  it("stay until the box is closed", async () => {
    await mount();
    await pressHim();
    await ask("What does port in use mean?");
    expect(box.textContent).toContain("Thinking…");
    reply.write("Another app has that address.");
    reply.end();
    await wait();
    await wait(10 * 60_000);
    expect(box.textContent).toContain("What does port in use mean?");
    expect(box.textContent).toContain("Another app has that address.");
    expect(button("Copy")).toBeTruthy();
    expect(button("Read aloud")).toBeTruthy();

    await click("Open in chat");
    expect(companion.openInMarven).toHaveBeenCalledWith(
      [
        expect.objectContaining({ role: "user", content: "What does port in use mean?" }),
        expect.objectContaining({ role: "assistant", content: "Another app has that address." }),
      ],
      "chat",
    );
    expect(isOpen()).toBe(false);
    await pressHim();
    expect(box.textContent).not.toContain("Another app has that address.");
  });

  it("aren't cancelled by pressing him or closing the box; the box comes back with them", async () => {
    await mount();
    await pressHim();
    await ask("Tell me a story");
    reply.write("Once upon");
    await wait();
    await pressHim();
    expect(isOpen()).toBe(false);
    expect(signal!.aborted).toBe(false);
    await pressHim();
    expect(box.textContent).toContain("Once upon");
    await click("Close");
    reply.write(" a time.");
    reply.end();
    await wait();
    expect(signal!.aborted).toBe(false);
    await pressHim();
    expect(box.textContent).toContain("Once upon a time.");
  });

  it("are kept for Marven's Chats, one chat for each time the box was open", async () => {
    await mount();
    await pressHim();
    await ask("set a timer for 5 minutes");
    await click("Close");
    await pressHim();
    expect(loadChats(localStorage).flatMap((c) => c.messages)).toEqual([]);

    await ask("set a timer for 6 minutes");
    for (const [question, answer] of [["Is the moon far?", "Yes."], ["How far?", "384,400 km"]]) {
      await ask(question);
      reply.write(answer);
      reply.end();
      await wait();
    }
    await click("Close");
    await pressHim();
    await ask("Hi there");
    reply.write("Hello.");
    reply.end();
    await wait();

    const [first, second] = loadChats(localStorage);
    expect(first.messages.map((m) => m.content).filter((_, i) => i % 2 === 0)).toEqual(["set a timer for 6 minutes", "Is the moon far?", "How far?"]);
    expect(second.messages.map((m) => m.content)).toEqual(["Hi there", "Hello."]);
    expect(new Set([...first.messages, ...second.messages].map((m) => m.id)).size).toBe(8);
  });

  it("from before Marven kept them come along as one chat, once", async () => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify([{ role: "user", content: "Old" }, { role: "assistant", content: "Answer" }]));
    await mount();
    act(() => root.unmount());
    root = createRoot(box);
    await mount();
    expect(loadChats(localStorage).map((c) => c.messages.map((m) => m.content))).toEqual([["Old", "Answer"]]);
  });

  it("don't include timers from before a restart", async () => {
    await mount();
    await pressHim();
    await ask("set a timer for 5 minutes");
    act(() => root.unmount());
    root = createRoot(box);
    await mount();
    expect(loadChats(localStorage).flatMap((c) => c.messages)).toEqual([]);
  });

  it("keep their buttons in the scrolling part when the box is short", async () => {
    await mount();
    await pressHim();
    await ask("Tell me a story");
    reply.write("Once upon a time.");
    reply.end();
    await wait();
    const inScroll = () => !!button("Copy")!.closest(".marven-scroll");
    expect(inScroll()).toBe(false);
    act(() => on.position({ boxSpace: 184 }));
    expect(inScroll()).toBe(true);
  });

  it("end with Stop, keeping what has arrived", async () => {
    await mount();
    await pressHim();
    await ask("Tell me a story");
    reply.write("Once upon");
    await wait();
    await click("Stop");
    expect(signal!.aborted).toBe(true);
    expect(box.textContent).toContain("Once upon");
    expect(box.textContent).not.toContain("Thinking…");
    expect(button("Copy")).toBeTruthy();
  });

  it("explain what was copied", async () => {
    await mount();
    await pressHim();
    await click("Explain what I copied");
    const sent = JSON.parse(vi.mocked(fetch).mock.calls.find(([url]) => url === "/api/chat")![1]!.body as string);
    expect(sent.messages.at(-1).content).toContain("some copied text");
    expect(box.textContent).toContain("Explain what I copied");
  });
});

describe("timers", () => {
  it("run from the quick jobs, can be cancelled, and wait for the user when they end", async () => {
    await mount();
    await pressHim();
    await click("Timer");
    await click("10 min");
    expect(box.textContent).toContain("10 minute timer");
    await click("Cancel timer");
    expect(loadTimers(localStorage)).toEqual([]);

    await click("Timer");
    await click("5 min");
    await wait(2000);
    expect(box.textContent).toContain("4:58 left");
    await click("Close");
    await wait(5 * 60_000);
    expect(box.textContent).toContain("Time's up");
    expect(box.textContent).toContain("5 minute timer");
    await wait(30 * 60_000);
    expect(box.textContent).toContain("Time's up");

    await click("5 more minutes");
    expect(box.textContent).not.toContain("Time's up");
    await wait(5 * 60_000 + 1000);
    await click("Done");
    expect(box.textContent).not.toContain("Time's up");
    expect(loadTimers(localStorage)).toEqual([]);
  });

  it("end on time in a hidden page, where repeating timers are slowed down", async () => {
    await mount();
    await pressHim();
    await click("Timer");
    vi.spyOn(globalThis, "setInterval").mockReturnValue(0 as never);
    await click("5 min");
    await wait(5 * 60_000 + 10);
    expect(box.textContent).toContain("Time's up");
  });

  it("leave the field alone when one ends while the user is typing", async () => {
    await mount();
    await pressHim();
    await click("Timer");
    await click("5 min");
    const input = type("how do I");
    await wait(5 * 60_000 + 1000);
    expect(box.textContent).toContain("Time's up");
    expect(box.querySelector("input")).toBe(input);
    expect(input.value).toBe("how do I");
  });

  it("carry on after a restart, and those that ended meanwhile show as ended", async () => {
    const now = Date.now();
    localStorage.setItem(TIMERS_KEY, JSON.stringify([
      { id: "a", name: "Tea", ms: 300_000, endsAt: now - 3_600_000 },
      { id: "b", name: "Oven", ms: 1_500_000, endsAt: now + 60_000 },
    ]));
    await mount();
    expect(box.textContent).toContain("Time's up: Tea");
    expect(box.textContent).not.toContain("Oven");
    await wait(61_000);
    expect(box.textContent).toContain("Time's up: Oven");
  });
});

describe("the agent waiting for an answer", () => {
  it("is a card in the box, with Review bringing up Marven", async () => {
    companion.getAgentWaiting.mockResolvedValue({ kind: "command", detail: "npm test" });
    await mount();
    await pressHim();
    expect(box.textContent).toContain("Agent is waiting");
    expect(box.textContent).toContain("Run npm test");
    await click("Review");
    expect(companion.reviewAgent).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);

    await act(async () => on.agentWaiting(null));
    await pressHim();
    expect(box.textContent).not.toContain("Agent is waiting");
    expect(box.textContent).toContain("Ready");
  });

  it("is told by the main window, which shows that conversation on Review", () => {
    const told: (AgentWaiting | null)[] = [];
    let review = () => {};
    (window as unknown as { marvenElectron: unknown }).marvenElectron = {
      onCompanionOpenThread: () => () => {},
      onCompanionOpenSettings: () => () => {},
      onCompanionReviewAgent: (cb: () => void) => { review = cb; return () => {}; },
      companionAgentWaiting: (w: AgentWaiting | null) => told.push(w),
    };
    const setActiveConversationId = vi.fn();
    const ref = <T,>(current: T) => ({ current });
    const render = (agentStreamMessages: AgentMessage[]) => act(() => root.render(createElement(function Main() {
      useMiniMeHandoff({
        conversationsRef: ref([]), agentMessagesByConvRef: ref(new Map()), lastAgentConvIdRef: ref("agent-1"), agentStreamLoadMessagesRef: ref(() => {}), agentRunningRef: ref(true), workspaceFilesRef: ref([]),
        activeConversationId: "chat-1", activeMode: "chat", setActiveConversationId, agentStreamIsRunning: true, agentStreamMessages, workspaceRoot: null, workspaceFiles: [],
      } as unknown as Parameters<typeof useMiniMeHandoff>[0]);
      return null;
    })));
    const turn = (status: string): AgentMessage[] => [{ id: "a", role: "assistant", content: "", toolCalls: [{ callId: "c", tool: "run_command", args: { command: "npm test" }, status }] } as AgentMessage];
    render(turn("awaiting_approval"));
    expect(told.at(-1)).toEqual({ id: "c", kind: "command", detail: "npm test", whole: true });
    review();
    expect(setActiveConversationId).toHaveBeenCalledWith("agent-1");
    render(turn("running"));
    expect(told.at(-1)).toBeNull();
  });
});

describe("builds", () => {
  it("show the step and a bar once the total is known, and the result stays", async () => {
    let send!: (event: AgentEvent) => void;
    let end!: () => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/workspace/new-project") return Response.json({ root: "/p/tip-calculator" });
      if (url !== "/api/agent/stream") return new Response("{}");
      return new Response(new ReadableStream<Uint8Array>({
        start(c) {
          send = (e) => c.enqueue(new TextEncoder().encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
          end = () => c.close();
        },
      }));
    }));
    await mount();
    await pressHim();
    await ask("build a tip calculator");
    send({ type: "tool_call", callId: "1", tool: "list_files", args: {} });
    await wait();
    expect(box.textContent).toContain("Step 1: Looking at the files…");
    expect(box.querySelector('[role="progressbar"]')).toBeNull();
    send({ type: "tool_call", callId: "2", tool: "update_tasks", args: { tasks: [{ title: "Page", status: "done" }, { title: "Add the buttons", status: "in_progress" }] } });
    await wait();
    expect(box.textContent).toContain("Step 2 of 2: Add the buttons");
    expect(box.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("1");
    send({ type: "text_delta", delta: "All set." } as AgentEvent);
    send({ type: "done", toolCallCount: 2 });
    end();
    await wait();
    await wait(10 * 60_000);
    expect(box.textContent).toContain("tip calculator is ready");
    expect(box.textContent).toContain("All set.");
    expect(button("Show preview")).toBeTruthy();
    expect(button("Open in Marven")).toBeTruthy();
    await ask("thanks, what else can you do?");
    expect(button("Show")).toBeUndefined(); // it would throw the answer away
    await click("Close");
    await pressHim();
    expect(box.textContent).not.toContain("tip calculator is ready");
  });
});
