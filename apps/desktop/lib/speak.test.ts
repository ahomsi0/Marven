import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// A minimal Audio stand-in that behaves like Chromium's: clearing `src` on an
// element fires its `error` event.
class FakeAudio {
  static last: FakeAudio | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src: string;
  constructor(src: string) {
    this._src = src;
    FakeAudio.last = this;
  }
  get src() {
    return this._src;
  }
  set src(value: string) {
    this._src = value;
    if (value === "") queueMicrotask(() => this.onerror?.());
  }
  play() {
    return Promise.resolve();
  }
  pause() {}
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("speak", () => {
  const synth = { speak: vi.fn(), cancel: vi.fn(), getVoices: () => [{ name: "Daniel", lang: "en-GB" }], speaking: false };

  beforeEach(() => {
    vi.resetModules();
    synth.speak.mockClear();
    vi.stubGlobal("window", { speechSynthesis: synth });
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["mp3"]), { status: 200 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("speaks a reply once: finishing the audio doesn't replay it with the fallback voice", async () => {
    const { speak } = await import("./speak");
    const onEnd = vi.fn();
    await speak("Hello there", onEnd);
    FakeAudio.last?.onended?.();
    await flush();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it("still falls back to the system voice when the audio itself fails", async () => {
    const { speak } = await import("./speak");
    await speak("Hello there");
    FakeAudio.last?.onerror?.();
    await flush();
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when stopped while the speech is still loading", async () => {
    const { speak, stopSpeaking } = await import("./speak");
    FakeAudio.last = null;
    let signal: AbortSignal | undefined;
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>((resolve) => { answer = resolve; });
    }));
    const onEnd = vi.fn();
    const spoken = speak("Hello there", onEnd);
    stopSpeaking();
    expect(signal?.aborted).toBe(true);
    // Even an answer that was already on its way.
    answer(new Response(new Blob(["mp3"]), { status: 200 }));
    await spoken;
    expect(FakeAudio.last).toBeNull();
    expect(synth.speak).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("stays quiet when stopped while the request fails", async () => {
    const { speak, stopSpeaking } = await import("./speak");
    let fail: (e: Error) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_, reject) => { fail = reject; })));
    const spoken = speak("Hello there");
    stopSpeaking();
    fail(new DOMException("Aborted", "AbortError"));
    await spoken;
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it("says it's over when something else cuts the system voice off, but not when it was stopped", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    const { speak, stopSpeaking } = await import("./speak");
    const onEnd = vi.fn();
    const cutOff = () => synth.speak.mock.calls.at(-1)![0].onerror({ error: "interrupted" });
    await speak("Hello there", onEnd);
    cutOff();
    expect(onEnd).toHaveBeenCalledTimes(1);

    await speak("Hello again", onEnd);
    stopSpeaking();
    cutOff();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when stopped while waiting for the system's voices", async () => {
    let voicesReady: () => void = () => {};
    vi.stubGlobal("window", {
      speechSynthesis: { ...synth, getVoices: () => [], addEventListener: (_: string, cb: () => void) => { voicesReady = cb; } },
      setTimeout: () => 0,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    const { speak, stopSpeaking } = await import("./speak");
    await speak("Hello there");
    stopSpeaking();
    voicesReady();
    expect(synth.speak).not.toHaveBeenCalled();
  });
});
