import { describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

// notch.js is CommonJS and requires "electron". Load it against a fake Electron
// to check what each platform shows and where. (Nothing here runs a real window.)
const require = createRequire(import.meta.url);

type Handler = (event: { sender: unknown }, arg?: unknown) => void;

function load(platform: string, workArea = { x: 0, y: 0, width: 1920, height: 1032 }, internal = false) {
  const windows: FakeWindow[] = [];
  const handlers = new Map<string, Handler>();
  class FakeWindow {
    visible = false;
    bounds = { x: 0, y: 0, width: 0, height: 0 };
    sent: { status: { state: string }; topInset: number; floating: boolean }[] = [];
    clickThrough = false;
    webContents = {
      id: 7,
      on() {},
      setWindowOpenHandler() {},
      send: (_channel: string, data: FakeWindow["sent"][number]) => this.sent.push(data),
      getURL: () => "http://localhost:3000/notch",
    };
    constructor(readonly opts: Record<string, unknown>) { windows.push(this); }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setIgnoreMouseEvents(on: boolean) { this.clickThrough = on; }
    setBounds(b: FakeWindow["bounds"]) { this.bounds = b; }
    isDestroyed() { return false; }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    loadURL() {}
    on() {}
    destroy() {}
  }
  const electron = {
    BrowserWindow: FakeWindow,
    screen: {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea, internal }),
    },
  };
  const Module = require("module") as { _load: (request: string, ...rest: unknown[]) => unknown };
  const original = Module._load;
  Module._load = (request, ...rest) => (request === "electron" ? electron : original(request, ...rest));
  delete require.cache[require.resolve("./notch.js")];
  const main = { focused: false, isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => main.focused };
  const onOpen = vi.fn();
  const onStop = vi.fn();
  try {
    const { createNotch } = require("./notch.js");
    const notch = createNotch({ appPort: 3000, getMainWindow: () => main, onOpen, onStop, platform });
    notch.registerIpc({ on: (channel: string, fn: Handler) => handlers.set(channel, fn) });
    const page = (channel: string, arg?: unknown) => handlers.get(channel)!({ sender: windows[0].webContents }, arg);
    return { notch, windows, main, onOpen, onStop, page };
  } finally {
    Module._load = original;
  }
}

describe("the voice indicator", () => {
  it("floats below the top edge on Windows, and opens or stops from there", () => {
    const { notch, windows, onOpen, onStop, page } = load("win32");
    notch.update({ state: "listening", text: "" });
    expect(windows[0].visible).toBe(false); // the page isn't ready yet
    page("notch:ready");
    const [win] = windows;
    expect(win.visible).toBe(true);
    expect(win.opts).toMatchObject({ focusable: false, skipTaskbar: true });
    expect(win.opts.type).toBeUndefined();
    expect(win.bounds.y).toBe(0);
    expect(win.bounds.x + win.bounds.width / 2).toBe(960);
    expect(win.sent.at(-1)).toMatchObject({ status: { state: "listening" }, topInset: 0, floating: true });
    expect(win.clickThrough).toBe(true);
    page("notch:set-interactive", true);
    expect(win.clickThrough).toBe(false);
    page("notch:open");
    page("notch:stop");
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("stays clear of a taskbar at the top", () => {
    const { notch, windows, page } = load("win32", { x: 0, y: 48, width: 1920, height: 1032 });
    notch.update({ state: "thinking", text: "Hello" });
    page("notch:ready");
    expect(windows[0].bounds.y).toBe(48);
  });

  it("goes once Marven is in front", () => {
    vi.useFakeTimers();
    try {
      const { notch, windows, main, page } = load("win32");
      notch.update({ state: "listening", text: "" });
      page("notch:ready");
      main.focused = true;
      notch.refresh();
      expect(windows[0].sent.at(-1)).toMatchObject({ status: { state: "idle" }, floating: true });
      vi.advanceTimersByTime(300);
      expect(windows[0].visible).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't come back while Marven quits", () => {
    const { notch, windows, page } = load("win32");
    notch.update({ state: "listening", text: "" });
    page("notch:ready");
    notch.dispose();
    notch.refresh();
    notch.update({ state: "thinking", text: "Hello" });
    expect(windows).toHaveLength(1);
  });

  it("keeps hanging from the top on a Mac, and isn't shown on Linux", () => {
    const mac = load("darwin", { x: 0, y: 38, width: 1920, height: 1042 }, true);
    mac.notch.update({ state: "listening", text: "" });
    mac.page("notch:ready");
    expect(mac.windows[0].opts.type).toBe("panel");
    expect(mac.windows[0].sent.at(-1)).toMatchObject({ topInset: 38, floating: false });
    expect(mac.windows[0].bounds).toMatchObject({ y: 0, height: 114 });
    const linux = load("linux");
    linux.notch.update({ state: "listening", text: "" });
    expect(linux.windows).toEqual([]);
  });
});
