// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useOwnSpeech } from "./useOwnSpeech";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const voice = { current: { pause: vi.fn(), resume: vi.fn() } };
let sources: ReturnType<typeof useOwnSpeech>;
let root: Root;
function Probe() {
  sources = useOwnSpeech(voice);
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
  act(() => sources.setSpeaking(true)); // a reply
  act(() => sources.setSpeaking(true)); // a build update cuts it off
  expect(sources.speaking).toBe(true);
  act(() => sources.setSpeaking(false));
  expect(sources.speaking).toBe(false);
  expect(voice.current.pause).toHaveBeenCalledTimes(1);
  expect(voice.current.resume).toHaveBeenCalledTimes(1);
});

it("doesn't get in the way of the microphone when the user talks over it", () => {
  act(() => sources.setSpeaking(true));
  act(() => sources.interrupted());
  expect(sources.speaking).toBe(false);
  expect(voice.current.resume).not.toHaveBeenCalled();
  // Nothing is left behind: the next speech pauses the wake word again.
  act(() => sources.setSpeaking(true));
  expect(voice.current.pause).toHaveBeenCalledTimes(2);
});
