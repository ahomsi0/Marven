// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/lib/i18n";
import { setMicrophone } from "@/lib/voice/microphone";
import { MicTestContext, type MicTest, type MicTestEvent } from "@/lib/voice/micTest";
import { MicrophoneSection } from "./MicrophoneSection";

let download: (mb: { done: number; total: number }) => void;
vi.mock("@/lib/localStt", () => ({ onSpeechModelDownload: (cb: typeof download) => { download = cb; return () => {}; } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLElement;
let root: Root;
let send: (event: MicTestEvent) => void;
let access = "granted";
const openSettings = vi.fn(async () => {});
const mic = { start: vi.fn((cb: typeof send) => { send = cb; }), stop: vi.fn(), toggleWakeWord: vi.fn(), wakeEnabled: false, listening: false } satisfies MicTest;
let visible = false;

const show = () => act(async () => root.render(createElement(MicTestContext.Provider, { value: { ...mic } }, createElement(MicrophoneSection))));
const press = (name: string) => act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === name)!.click());
const says = () => box.querySelector("[role=status]")!.textContent;
const hear = (...list: MicTestEvent[]) => act(async () => list.forEach((e) => send(e)));
const level = (value: number, voiced = false): MicTestEvent => ({ type: "level", level: value, voiced });
const names = () => [...box.querySelectorAll("button")].map((b) => b.textContent);

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  access = "granted";
  visible = false;
  vi.clearAllMocks();
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { enumerateDevices: async () => [{ kind: "audioinput", deviceId: "default", label: "Default - Built-in" }, { kind: "audioinput", deviceId: "a", label: "Built-in" }] },
  });
  (window as unknown as { marvenElectron: unknown }).marvenElectron = {
    platform: "win32",
    microphone: { access: async () => access, openSettings },
    companionStatus: async () => ({ visible, wakeWord: true }),
  };
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  delete (window as unknown as { marvenElectron?: unknown }).marvenElectron;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("says what it hears until the wake word, then that it works", async () => {
  await show();
  await press("Start test");
  await hear(level(0.01));
  expect(says()).toBe('Say "Hey Marven" or one of your wake words.');
  await hear(level(0.1, true));
  expect(says()).toBe("I can hear you…");
  await hear({ type: "working" }, level(0.01), { type: "heard", text: "Hello", wake: false });
  expect(says()).toContain("“Hello”");
  await hear(level(0.1, true), { type: "working" }, { type: "heard", text: "Hey Marven", wake: true });
  expect(says()).toBe('It works: I heard you call me.');
  expect(mic.stop).toHaveBeenCalledOnce();
  expect(names()).toContain("Test again");
});

it("tells a muted microphone from a quiet one and a blocked one", async () => {
  await show();
  const quietFor9s = async (value: number) => {
    await press(names().find((n) => /test/i.test(n ?? ""))!);
    await hear(level(value));
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    await hear(level(value));
  };
  await quietFor9s(0.01);
  expect(says()).toMatch(/no voice/);
  await press("Stop");
  await quietFor9s(0);
  expect(says()).toMatch(/muted/);
  await press("Open sound settings");
  expect(openSettings).toHaveBeenLastCalledWith("sound");
  await press("Stop");
  access = "denied";
  await quietFor9s(0);
  expect(says()).toMatch(/doesn't let Marven/);
  await press("Open privacy settings");
  expect(openSettings).toHaveBeenLastCalledWith("privacy");
});

it("says that Windows blocks it when opening it fails in other words", async () => {
  access = "denied";
  await show();
  await press("Start test");
  await hear({ type: "problem", problem: "busy", message: "Could not start audio source" });
  expect(says()).toMatch(/doesn't let Marven/);
  expect(names()).toContain("Open privacy settings");
});

it("ends with the page, and after a minute", async () => {
  await show();
  await press("Start test");
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  expect(says()).toMatch(/after a minute/);
  expect(mic.stop).toHaveBeenCalledTimes(1);
  await press("Test again");
  await act(async () => root.render(null));
  expect(mic.stop).toHaveBeenCalledTimes(2);
});

it("shows the model's download, and waits for it", async () => {
  await show();
  await press("Start test");
  await hear(level(0.1, true), { type: "working" });
  await act(async () => download({ done: 12, total: 145 }));
  expect(box.textContent).toContain("12 of 145 MB");
  expect(says()).not.toContain("145"); // not read out with every megabyte
  await act(async () => { await vi.advanceTimersByTimeAsync(150_000); });
  await hear(level(0.01), { type: "short" }, level(0.1, true));
  expect(box.textContent).toContain("12 of 145 MB");
  await act(async () => download({ done: 145, total: 145 }));
  expect(says()).toMatch(/Working out/);
  await hear({ type: "heard", text: "Hello", wake: false });
  expect(says()).toContain("“Hello”");
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  expect(says()).toMatch(/after a minute/);
});

it("goes back to waiting when another microphone is chosen while it works", async () => {
  await show();
  await press("Start test");
  await hear(level(0.1, true), { type: "working" }, { type: "moved" });
  expect(says()).toBe('Say "Hey Marven" or one of your wake words.');
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  expect(says()).toMatch(/after a minute/);
});

it("keeps saying why words couldn't be made out", async () => {
  await show();
  await press("Start test");
  await hear(level(0.1, true), { type: "working" });
  await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
  await hear({ type: "failed", message: "Groq API key missing" }, level(0.01));
  expect(says()).toContain("Groq API key missing");
  expect(mic.stop).toHaveBeenCalledOnce();
});

it("only says that Marven is listening when it is", async () => {
  const render = (value: Partial<MicTest>) =>
    act(async () => root.render(createElement(MicTestContext.Provider, { value: { ...mic, ...value } }, createElement(MicrophoneSection))));
  await render({ wakeEnabled: true, listening: true });
  expect(box.textContent).toContain("listening for it now");
  await render({ wakeEnabled: true, listening: false });
  expect(box.textContent).toContain("can't hear right now");
  await render({ wakeEnabled: false });
  expect(box.textContent).toContain("isn't listening");
});

it("names the system's microphone, and a chosen one that isn't connected", async () => {
  await show();
  expect(names()).toContain("System default: Built-in");
  await act(async () => setMicrophone({ id: "b", label: "USB" }));
  expect(names()).toContain("USB (not connected)");
  expect(box.textContent).toContain("until it's back");
});

it("leaves the wake word to Mini Me while he listens for it", async () => {
  visible = true;
  await show();
  const toggle = box.querySelector<HTMLButtonElement>("[role=switch]")!;
  expect(toggle.disabled).toBe(true);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});

it("learns a wake word the way this user's voice is heard", async () => {
  const onTeach = vi.fn();
  await act(async () => root.render(createElement(MicTestContext.Provider, { value: { ...mic } }, createElement(MicrophoneSection, { onTeach }))));
  await press("Start test");
  await hear({ type: "heard", text: "Hey, Charles.", wake: false });
  await press("Answer to “Charles” too");
  expect(onTeach).toHaveBeenCalledWith("Charles");
  expect(says()).toContain("Charles");
  expect(names()).toContain("Test again");
});
