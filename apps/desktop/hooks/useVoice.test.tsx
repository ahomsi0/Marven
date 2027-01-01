// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useVoice } from "./useVoice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("only empties the message box of words that voice put there", async () => {
  const onInterim = vi.fn();
  let voice!: ReturnType<typeof useVoice>;
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(() => {
    voice = useVoice(vi.fn(), undefined, onInterim);
    return null;
  })));

  // Read aloud pauses voice first, while the user may have typed something.
  act(() => voice.pauseVoiceCapture());
  expect(onInterim).not.toHaveBeenCalled();

  // A microphone that is still opening.
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia: () => new Promise(() => {}) } });
  await act(async () => voice.startManualListen());
  expect(onInterim.mock.calls).toEqual([["Listening..."]]);
  act(() => voice.pauseVoiceCapture());
  act(() => voice.pauseVoiceCapture());
  expect(onInterim.mock.calls).toEqual([["Listening..."], [""]]);

  act(() => root.unmount());
  vi.unstubAllGlobals();
});
