// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setMicrophone } from "@/lib/voice/microphone";
import { approvalAsked } from "@/lib/voice/misheard";
import type { MicTestEvent } from "@/lib/voice/micTest";

let heard: string | string[] = "";
let transcribeMs = 0;
let onTranscribe = () => {};
/** How long each recording was that was turned into text. */
let lengths: number[] = [];
vi.mock("@/lib/localStt", async (original) => ({
  ...(await original<typeof import("@/lib/localStt")>()),
  blobToFloat32Mono16k: async (blob: Blob) => { lengths.push(blob.size - 4096); return new Float32Array(1); },
  transcribeLocal: async () => {
    onTranscribe();
    const text = Array.isArray(heard) ? heard.shift() ?? "" : heard;
    if (transcribeMs) await new Promise((done) => setTimeout(done, transcribeMs));
    return { text, engine: "test" };
  },
}));
const { useVoice } = await import("./useVoice");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A quiet room. */
const ROOM = 0.001;
// A microphone whose loudness the test sets.
let level = ROOM;
let devices: { kind: string; deviceId: string; label: string }[];
let opened: { id: string; stopped: boolean; end: () => void }[];
let deviceChange: () => void;
const getUserMedia = vi.fn();

function open(id: string) {
  let onEnded = () => {};
  const mic = { id, stopped: false, end: () => onEnded() };
  opened.push(mic);
  const track = { stop: () => { mic.stopped = true; }, addEventListener: (_: string, fn: () => void) => { onEnded = fn; } };
  return { getTracks: () => [track], getAudioTracks: () => [track] };
}
class FakeRecorder {
  static isTypeSupported = () => true;
  state = "recording";
  mimeType = "audio/webm";
  ondataavailable: (e: { data: Blob }) => void = () => {};
  onstop: () => void = () => {};
  startedAt = Date.now();
  static recording = new Set<FakeRecorder>();
  start() { FakeRecorder.recording.add(this); }
  stop() {
    this.state = "inactive";
    FakeRecorder.recording.delete(this);
    this.ondataavailable({ data: new Blob([new Uint8Array(4096 + Date.now() - this.startedAt)]) });
    this.onstop();
  }
}
class FakeContext {
  sampleRate = 48000;
  destination = {};
  createMediaStreamSource = () => ({ connect() {} });
  createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: (b: Float32Array) => b.fill(level) });
  close = async () => {};
}

let voice: ReturnType<typeof useVoice>;
const onCommand = vi.fn();
const onWake = vi.fn();
let waiting = false;
let waitingId = "q";
const missed = vi.fn();
const asked = () => (waiting ? approvalAsked(waitingId, missed) : null);
let root: Root;
let events: MicTestEvent[];
const seen = () => events.map((e) => e.type).filter((t) => t !== "level");
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const live = () => opened.filter((m) => !m.stopped).map((m) => m.id);

/** Say something: a second of sound, then a pause. */
async function say(text: string | string[]) {
  heard = text;
  await wait(200);
  level = 0.2;
  await wait(1000);
  level = ROOM;
  await wait(3000);
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  onCommand.mockClear();
  onWake.mockClear();
  missed.mockClear();
  waiting = false;
  waitingId = "q";
  level = ROOM;
  transcribeMs = 0;
  onTranscribe = () => {};
  lengths = [];
  FakeRecorder.recording.clear();
  opened = [];
  events = [];
  devices = [{ kind: "audioinput", deviceId: "default", label: "Default - Built-in" }, { kind: "audioinput", deviceId: "a", label: "Built-in" }, { kind: "audioinput", deviceId: "b", label: "USB" }];
  getUserMedia.mockReset().mockImplementation(async (c: { audio: true | { deviceId: { exact: string } } }) =>
    open(c.audio === true ? "system" : c.audio.deviceId.exact));
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => devices,
      addEventListener: (_: string, fn: () => void) => { deviceChange = fn; },
      removeEventListener() {},
    },
  });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("AudioContext", FakeContext);
  await mount();
});
async function mount() {
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(() => {
    voice = useVoice(onCommand, onWake, undefined, asked);
    return null;
  })));
}
/** Started again with these settings. */
async function withSettings(settings: Record<string, unknown>) {
  await act(async () => root.unmount());
  vi.stubGlobal("marvenElectron", { getSettings: async () => settings });
  await mount();
}
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const test = () => act(async () => voice.startMicTest((e) => events.push(e)));

it("tells a test what it hears, without doing it", async () => {
  await test();
  await say("The weather is nice");
  await say("Hey Marven, open the door");
  expect(seen()).toEqual(["working", "heard", "working", "heard"]);
  expect(events.filter((e) => e.type === "heard")).toEqual([
    { type: "heard", text: "The weather is nice", wake: false },
    { type: "heard", text: "Hey Marven, open the door", wake: true },
  ]);
  expect(events).toContainEqual({ type: "level", level: expect.closeTo(0.2), voiced: true });
  expect(onCommand).not.toHaveBeenCalled();
  expect(onWake).not.toHaveBeenCalled();
  act(() => voice.stopMicTest());
  expect(live()).toEqual([]);
  expect(voice.voiceState).toBe("idle");
});

it("goes back to listening after a test when it was", async () => {
  await act(async () => voice.toggleWakeWord());
  await test();
  await act(async () => voice.stopMicTest());
  expect(live()).toEqual(["system"]);
  await say("Hey Marven, open the door");
  await wait(4000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
});

it("ends a test when the user talks to Marven", async () => {
  await test();
  await act(async () => voice.startManualListen());
  expect(seen()).toEqual(["stopped"]);
  expect(live()).toHaveLength(1);
  expect(voice.voiceState).toBe("command-listening");
});

it("only tells the test when the microphone can't be opened and the wake word is off", async () => {
  getUserMedia.mockRejectedValue(Object.assign(new Error("no"), { name: "NotAllowedError" }));
  await test();
  expect(events).toEqual([{ type: "problem", problem: "denied", message: "no" }]);
  expect(voice.voiceError).toBeNull();
  expect(voice.micDenied).toBe(false);
});

it("moves to the microphone that is chosen, and back while it is unplugged", async () => {
  await act(async () => voice.toggleWakeWord());
  expect(live()).toEqual(["system"]);
  act(() => setMicrophone({ id: "b", label: "USB" }));
  await wait(500);
  expect(live()).toEqual(["b"]);

  // Unplugged: its track ends, and the list changes.
  const usb = devices.pop()!;
  act(() => opened.at(-1)!.end());
  expect(voice.voiceError).toMatch(/disconnected/);
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual(["system"]);
  expect(voice.voiceError).toBeNull();

  devices.push(usb);
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual(["b"]);
});

it("waits with moving while a command is being spoken", async () => {
  await act(async () => voice.toggleWakeWord());
  await say("Hey Marven");
  expect(voice.voiceState).toBe("command-listening");
  act(() => setMicrophone({ id: "b", label: "USB" }));
  level = 0.2;
  await wait(1000);
  expect(live()).toEqual(["system"]);
  await say("open the door");
  await wait(3000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
  expect(live()).toEqual(["b"]);
});

it("doesn't start the wake listener over a command that is being spoken", async () => {
  await act(async () => voice.toggleWakeWord());
  act(() => voice.pauseVoiceCapture());
  await act(async () => voice.startManualListen());
  await act(async () => voice.resumeWakeWord());
  expect(live()).toHaveLength(1);
  expect(voice.voiceState).toBe("command-listening");
});

it("waits for a microphone when the only one is unplugged, and says so", async () => {
  await act(async () => voice.toggleWakeWord());
  const all = devices;
  devices = [];
  act(() => opened.at(-1)!.end());
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual([]);
  expect(voice.wakeEnabled).toBe(true);
  devices = all;
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual(["system"]);
});

it("keeps the wake word on when there is no microphone at launch", async () => {
  getUserMedia.mockRejectedValueOnce(Object.assign(new Error("none"), { name: "NotFoundError" }));
  await act(async () => voice.toggleWakeWord());
  expect(voice.wakeEnabled).toBe(true);
  expect(voice.voiceError).toMatch(/when one is connected/);
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual(["system"]);
});

it("follows the system when its default becomes another microphone", async () => {
  await act(async () => voice.toggleWakeWord());
  act(() => deviceChange()); // something else: stays
  await wait(500);
  expect(opened).toHaveLength(1);
  devices[0] = { ...devices[0], label: "Default - USB" };
  act(() => deviceChange());
  await wait(500);
  expect(opened).toHaveLength(2);
  expect(live()).toHaveLength(1);
});

it("moves only after the sentence that is being said, unless the sound never stops", async () => {
  await act(async () => voice.toggleWakeWord());
  heard = "Hey Marven, open the door";
  await wait(200);
  level = 0.2;
  await wait(500);
  act(() => setMicrophone({ id: "b", label: "USB" }));
  await wait(1000);
  expect(live()).toEqual(["system"]);
  level = ROOM;
  await wait(4000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
  expect(live()).toEqual(["b"]);

  await wait(200);
  level = 0.2;
  await wait(500);
  act(() => setMicrophone(null));
  await wait(6000);
  expect(live()).toEqual(["system"]);
});

it("moves a test at once, and says so", async () => {
  await test();
  act(() => setMicrophone({ id: "b", label: "USB" }));
  await wait(500);
  expect(seen()).toEqual(["moved"]);
  expect(live()).toEqual(["b"]);
});

it("goes on testing when the wake word is turned off", async () => {
  await act(async () => voice.toggleWakeWord());
  await test();
  await act(async () => voice.toggleWakeWord());
  await say("Hey Marven");
  expect(seen()).toEqual(["working", "heard"]);
  act(() => voice.stopMicTest());
  expect(live()).toEqual([]);
});

it("doesn't listen while the other window has the microphone, whatever happens meanwhile", async () => {
  await act(async () => voice.holdWakeWord(true));
  await act(async () => voice.toggleWakeWord()); // turned on during it
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual([]);
  // A command by button still works, and the wake word waits after it.
  await act(async () => voice.startManualListen());
  await say("open the door");
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
  expect(live()).toEqual([]);
  await act(async () => voice.holdWakeWord(false));
  expect(live()).toEqual(["system"]);

  // Speaking when it is over: starts when that ends.
  act(() => voice.pauseVoiceCapture());
  await act(async () => voice.holdWakeWord(true));
  await act(async () => voice.holdWakeWord(false));
  expect(live()).toEqual([]);
  await act(async () => voice.resumeWakeWord());
  expect(live()).toEqual(["system"]);
});

it("moves only when a slow transcription is done", async () => {
  await act(async () => voice.toggleWakeWord());
  transcribeMs = 9000;
  await say("Hey Marven, open the door");
  act(() => setMicrophone({ id: "b", label: "USB" }));
  await wait(4000);
  expect(live()).toEqual(["system"]);
  await wait(8000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
  expect(live()).toEqual(["b"]);
});

it("doesn't wait forever for a transcription", async () => {
  await act(async () => voice.toggleWakeWord());
  transcribeMs = 10 * 60_000;
  await say("Hello");
  act(() => setMicrophone({ id: "b", label: "USB" }));
  await wait(62_000);
  expect(live()).toEqual(["b"]);
});

it("starts when a microphone is connected, also after Marven was interrupted without one", async () => {
  await act(async () => voice.toggleWakeWord());
  act(() => voice.pauseVoiceCapture()); // it speaks
  const all = devices;
  devices = [];
  getUserMedia.mockRejectedValueOnce(Object.assign(new Error("none"), { name: "NotFoundError" }));
  await act(async () => voice.startManualListen());
  expect(live()).toEqual([]);
  devices = all;
  act(() => deviceChange());
  await wait(500);
  expect(live()).toEqual(["system"]);
});

it("leaves alone what isn't said to him, and answers to his name and to each of the user's words", async () => {
  await withSettings({ customWakeWords: ["Jarvis", "computer"] });
  await act(async () => voice.toggleWakeWord());
  for (const talk of ["What time is dinner?", "I bought a new computer", "Marvin went to the shops", "Thank you.", ""]) await say(talk);
  await wait(6000);
  expect(onWake).not.toHaveBeenCalled();
  expect(onCommand).not.toHaveBeenCalled();
  for (const word of ["Marven", "Hey Marven", "Jarvis", "Computer"]) {
    await say(`${word}, open the door`);
    await wait(6000);
  }
  expect(onCommand.mock.calls).toEqual(Array(4).fill(["open the door", expect.any(Number)]));
});

it("gives Groq no hint about his name: it would hear it in any noise", async () => {
  const sent: FormData[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: FormData }) => { sent.push(init.body); return Response.json({ text: "" }); }));
  await withSettings({ voiceSttProvider: "groq" });
  await act(async () => voice.toggleWakeWord());
  await say("anything");
  expect(sent.map((form) => [...form.keys()])).toEqual([["audio", "language"]]);
});

it("learns a new wake word at once, in Mini Me's window too", async () => {
  let words: string[] = [];
  let changed = () => {};
  await act(async () => root.unmount());
  vi.stubGlobal("marvenElectron", { getSettings: async () => ({ customWakeWords: words }), companion: { onSettings: (cb: () => void) => { changed = cb; return () => {}; } } });
  await mount();
  await act(async () => voice.toggleWakeWord());
  await say("Jarvis, open the door");
  await wait(6000);
  expect(onCommand).not.toHaveBeenCalled();
  words = ["Jarvis"];
  await act(async () => changed());
  await say("Jovis, open the door");
  await wait(6000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
});

it("sends only a little of the quiet before the words: speech engines lose a short answer in it", async () => {
  await act(async () => voice.toggleWakeWord());
  waiting = true;
  for (const quiet of [0, 900, 2300, 15_000, 120_000]) {
    await wait(quiet);
    await say("Approve.");
  }
  expect(onCommand.mock.calls.map((c) => c[0])).toEqual(Array(5).fill("Approve."));
  // A second of speech and the pause after it, and no more than 3 s before.
  for (const ms of lengths) expect(ms).toBeLessThan(1000 + 700 + 3300);
  expect(lengths).toHaveLength(5);
  // Nothing of the words' start is lost either.
  for (const ms of lengths.slice(2)) expect(ms).toBeGreaterThan(1000 + 600 + 900);
  expect(FakeRecorder.recording.size).toBeLessThanOrEqual(2);
  await act(async () => voice.toggleWakeWord());
  expect(FakeRecorder.recording.size).toBe(0);
});

it("keeps the whole command after his name, however long the wait was", async () => {
  await act(async () => voice.toggleWakeWord());
  await wait(60_000);
  await say("Hey Marven, open the door");
  await wait(4000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
  await wait(30_000);
  await say("Hello there");
  expect(FakeRecorder.recording.size).toBeLessThanOrEqual(2);
});

it("listens to an answer again when it came out wrong, and takes it only when both agree", async () => {
  await act(async () => voice.toggleWakeWord());
  const commands = () => onCommand.mock.calls.map((c) => c[0]);
  await say(["Yes, agreem.", "Approve.", "Approve."]); // nothing was asked
  expect([commands(), missed.mock.calls]).toEqual([[], []]);
  waiting = true;
  await say(["Yes, agreem.", "Approve.", "Approve."]);
  expect([commands(), missed.mock.calls]).toEqual([["Approve."], []]);
  await say(["A groove.", "Approve.", "A groove."]);
  await say(["A groove.", "A groove.", "Approve."]);
  await say(["What are we having for dinner", "Approve.", "Approve."]);
  expect(commands()).toHaveLength(1);
  expect(missed.mock.calls.map((c) => c[0])).toEqual(["A groove.", "A groove.", "What are we having for dinner"]);
});

it("still answers to his name while he waits for an answer", async () => {
  await act(async () => voice.toggleWakeWord());
  waiting = true;
  await say("Hey Marven, open the door");
  await wait(4000);
  expect(onCommand).toHaveBeenCalledWith("open the door", expect.any(Number));
});

it("takes nothing from two listens that disagree, or from words that clearly weren't a yes", async () => {
  await act(async () => voice.toggleWakeWord());
  waiting = true;
  const firsts = ["A groove.", "Don.", "Approve it?", "I can't approve."];
  await say(["A groove.", "Yes, approve it.", "No, deny it."]);
  await say(["Don.", "Deny.", "Approve."]);
  await say(["Approve it?", "Approve it.", "Approve it."]);
  await say(["I can't approve.", "I approve.", "I approve."]);
  expect(onCommand).not.toHaveBeenCalled();
  expect(missed.mock.calls.map((c) => c[0])).toEqual(firsts);
  // A no does no harm.
  await say(["No, the luggage.", "No, deny it.", "No, denied."]);
  expect(onCommand).toHaveBeenCalledWith("No, deny it.", expect.any(Number));
});

it("shows what it heard when listening again fails", async () => {
  await act(async () => voice.toggleWakeWord());
  waiting = true;
  let listens = 0;
  onTranscribe = () => { if (++listens > 1) throw new Error("engine gone"); };
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await say("Agreem.");
  log.mockRestore();
  expect(onCommand).not.toHaveBeenCalled();
  expect(missed).toHaveBeenCalledWith("Agreem.");
});

it("drops an answer when another question came up while it listened again", async () => {
  await act(async () => voice.toggleWakeWord());
  waiting = true;
  let listens = 0;
  onTranscribe = () => { if (++listens === 2) waitingId = "next"; };
  await say(["Goodbye.", "Deny.", "Deny."]);
  expect(onCommand).not.toHaveBeenCalled();
  expect(missed).not.toHaveBeenCalled();
});
