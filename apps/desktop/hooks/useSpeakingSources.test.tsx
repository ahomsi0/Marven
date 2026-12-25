// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSpeakingSources } from "./useSpeakingSources";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const voice = { current: { pause: vi.fn(), resume: vi.fn() } };
let sources: ReturnType<typeof useSpeakingSources>;
let root: Root;
function Probe() {
  sources = useSpeakingSources(voice);
  return null;
}
beforeEach(async () => {
  voice.current.pause.mockClear();
  voice.current.resume.mockClear();
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("listens again once a build update that replaced a reply is stopped", () => {
  act(() => sources.setSpeaking("mini-me", true)); // a reply
  act(() => sources.setSpeaking("mini-me", true)); // a build update cuts it off
  expect(sources.speaking).toBe(true);
  act(() => sources.setSpeaking("mini-me", false));
  expect(sources.speaking).toBe(false);
  expect(voice.current.pause).toHaveBeenCalledTimes(1);
  expect(voice.current.resume).toHaveBeenCalledTimes(1);
});

it("stays paused while the main window is still talking", () => {
  act(() => sources.setSpeaking("main", true));
  expect(sources.speaking).toBe(false);
  act(() => sources.setSpeaking("mini-me", true));
  act(() => sources.setSpeaking("mini-me", false));
  expect(voice.current.resume).not.toHaveBeenCalled();
  act(() => sources.setSpeaking("main", false));
  expect(voice.current.resume).toHaveBeenCalledTimes(1);
});

it("doesn't get in the way of the microphone when the user talks over it", () => {
  act(() => sources.setSpeaking("mini-me", true));
  act(() => sources.interrupted());
  expect(sources.speaking).toBe(false);
  expect(voice.current.resume).not.toHaveBeenCalled();
  // Nothing is left behind: the next speech pauses the wake word again.
  act(() => sources.setSpeaking("mini-me", true));
  expect(voice.current.pause).toHaveBeenCalledTimes(2);
});
