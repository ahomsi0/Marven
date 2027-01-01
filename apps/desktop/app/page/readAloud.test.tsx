// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useReadAloud } from "./useReadAloud";
import { useSpeechOutput } from "./useSpeechOutput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const voice = vi.hoisted(() => ({ speak: vi.fn(), stopSpeaking: vi.fn() }));
vi.mock("@/lib/speak", () => voice);

const thread = [{ id: "u1", role: "user" }, { id: "a1", role: "assistant" }, { id: "a2", role: "assistant" }];
const resume = vi.fn();
let root: Root;
let speech: ReturnType<typeof useSpeechOutput>;
let read: (id: string, text: string) => void;

function Harness({ messages }: { messages: typeof thread }) {
  speech = useSpeechOutput();
  read = useReadAloud({
    messages,
    readingId: speech.readingId,
    say: (text, id) => speech.startSpeech(text, id, resume),
    stop: () => { speech.stopSpeech(); resume(); },
  });
  return null;
}
const show = (messages = thread) => act(() => root.render(createElement(Harness, { messages })));
const finish = (call: number) => act(() => voice.speak.mock.calls[call][1]());

beforeEach(() => {
  voice.speak.mockReset();
  voice.stopSpeaking.mockReset();
  resume.mockReset();
  root = createRoot(document.createElement("div"));
  show();
});
afterEach(() => act(() => root.unmount()));

it("reads a message although replies aren't read by themselves, and says when it's over", () => {
  expect(speech.speechEnabled).toBe(false);
  act(() => read("a1", "one"));
  expect(voice.speak.mock.calls[0][0]).toBe("one");
  expect([speech.readingId, speech.isSpeakingNow]).toEqual(["a1", true]);
  finish(0);
  expect([speech.readingId, speech.isSpeakingNow]).toEqual([null, false]);
  expect(resume).toHaveBeenCalledTimes(1);
});

it("isn't left on when there is nothing to say", () => {
  voice.speak.mockImplementation((_text: string, onEnd: () => void) => onEnd());
  act(() => read("a1", "```code```"));
  expect(speech.readingId).toBeNull();
});

it("stops when pressed again", () => {
  act(() => read("a1", "one"));
  act(() => read("a1", "one"));
  expect(speech.readingId).toBeNull();
  expect(voice.stopSpeaking).toHaveBeenCalledTimes(1);
  expect(voice.speak).toHaveBeenCalledTimes(1);
});

it("goes over to another message, whose reading the first can't end", () => {
  act(() => read("a1", "one"));
  act(() => read("a2", "two"));
  finish(0);
  expect(speech.readingId).toBe("a2");
  // A reply read by itself takes over too, and has no message marked.
  act(() => speech.startSpeech("reply", null, resume));
  expect([speech.readingId, speech.isSpeakingNow]).toEqual([null, true]);
});

it("stops when a message is sent or its own goes away, not when a reply comes", () => {
  act(() => read("a1", "one"));
  show([...thread, { id: "a3", role: "assistant" }]);
  expect(speech.readingId).toBe("a1");
  show([...thread, { id: "u2", role: "user" }]);
  expect([speech.readingId, resume.mock.calls.length]).toEqual([null, 1]);

  act(() => read("a2", "two"));
  show([thread[0], thread[1]]);
  expect([speech.readingId, resume.mock.calls.length]).toEqual([null, 2]);
});
