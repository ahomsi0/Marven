// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findMicrophone, getMicrophone, listMicrophones, micProblem, microphoneToUse, openMicrophone, setMicrophone } from "./microphone";
import { meterShare } from "./micTest";

const input = (deviceId: string, label: string) => ({ kind: "audioinput", deviceId, label });
let devices: ReturnType<typeof input>[] = [];
const getUserMedia = vi.fn(async (constraints: unknown) => ({ constraints }));

beforeEach(() => {
  localStorage.clear();
  getUserMedia.mockClear();
  // As Windows lists them: two entries that stand for one of the others.
  devices = [
    input("default", "Standard - Mikrofon (Realtek(R) Audio)"),
    input("communications", "Kommunikation - Headset (Jabra)"),
    input("a", "Mikrofon (Realtek(R) Audio)"),
    input("b", "Headset (Jabra)"),
    { kind: "audiooutput", deviceId: "c", label: "Speakers" },
  ];
  vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices: async () => devices, getUserMedia } });
});
afterEach(() => vi.unstubAllGlobals());

const asked = () => getUserMedia.mock.calls.map(([c]) => c);
const denied = (name: string) => Object.assign(new Error(name), { name });

describe("the list", () => {
  it("has each microphone once, and the name of the system's", async () => {
    expect(await listMicrophones()).toEqual({
      list: [{ id: "a", label: "Mikrofon (Realtek(R) Audio)" }, { id: "b", label: "Headset (Jabra)" }],
      systemName: "Mikrofon (Realtek(R) Audio)",
    });
  });

  it("finds a microphone whose id changed by its name, unless two share it", () => {
    const list = [{ id: "x", label: "Headset" }, { id: "y", label: "Webcam" }];
    expect(findMicrophone({ id: "old", label: "Headset" }, list)).toEqual(list[0]);
    expect(findMicrophone({ id: "old", label: "Headset" }, [...list, { id: "z", label: "Headset" }])).toBeNull();
    expect(findMicrophone({ id: "old", label: "" }, [{ id: "x", label: "" }])).toBeNull();
  });
});

describe("opening it", () => {
  it("uses the system's until one is chosen", async () => {
    await openMicrophone();
    setMicrophone({ id: "b", label: "Headset (Jabra)" });
    expect((await openMicrophone()).key).toBe("b");
    expect(asked()).toEqual([{ audio: true }, { audio: { deviceId: { exact: "b" } } }]);
    setMicrophone(null);
    expect(getMicrophone()).toBeNull();
  });

  it("falls back to the system's while the chosen one is unplugged, and remembers it", async () => {
    setMicrophone({ id: "gone", label: "USB" });
    await openMicrophone();
    expect(asked()).toEqual([{ audio: true }]);
    expect(getMicrophone()).toEqual({ id: "gone", label: "USB" });
  });

  it("says so when the chosen one is blocked or in use, instead of quietly using another", async () => {
    setMicrophone({ id: "b", label: "Headset (Jabra)" });
    getUserMedia.mockRejectedValueOnce(denied("NotReadableError"));
    await expect(openMicrophone()).rejects.toThrow("NotReadableError");
    getUserMedia.mockRejectedValueOnce(denied("OverconstrainedError"));
    await openMicrophone();
    expect(asked().at(-1)).toEqual({ audio: true });
  });

  it("knows when the system's becomes another one, and when there is none", async () => {
    const before = await microphoneToUse();
    devices[0] = input("default", "Standard - Headset (Jabra)");
    expect((await microphoneToUse()).key).not.toBe(before.key);
    devices = devices.slice(4);
    expect(await microphoneToUse()).toMatchObject({ id: "", connected: false });
  });

  it("names the problem", () => {
    expect(["NotAllowedError", "NotFoundError", "NotReadableError", "TypeError"].map((n) => micProblem(denied(n)))).toEqual(
      ["denied", "missing", "busy", "other"]);
  });
});

it("shows speech in the middle of the meter and silence as nothing", () => {
  expect([0, 0.0005, 1].map(meterShare)).toEqual([0, 0, 1]);
  expect(meterShare(0.03)).toBeGreaterThan(0.4);
  expect(meterShare(0.03)).toBeLessThan(0.8);
});
