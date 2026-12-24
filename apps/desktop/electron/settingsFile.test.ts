import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSettingsFile } from "./settingsFile";

const KEYS = { openaiApiKey: "enc:v2:abc", theme: "dark" };
const quiet = { warn() {}, error() {}, log() {} } as unknown as Console;

let dir: string;
let file: string;
const store = (over: Partial<typeof fs> = {}) =>
  createSettingsFile(() => file, { fs: { ...fs, ...over } as typeof fs, log: quiet });
const json = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-settings-"));
  file = path.join(dir, "settings.json");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("settings file", () => {
  it("starts empty without calling that a problem", () => {
    const s = store();
    expect(s.read()).toEqual({});
    expect(s.takeProblem()).toBeNull();
  });

  it.each(["", "{\"openaiApiKey\": \"enc", "null", "[]"])("keeps the keys when the file is damaged (%j)", (damage) => {
    store().write(KEYS);
    fs.writeFileSync(file, damage);
    const s = store();
    expect(s.read()).toEqual(KEYS);
    expect(s.takeProblem()).toBe("restored");
    expect(s.takeProblem()).toBeNull();
    // The save after it is what used to wipe them.
    s.write({ ...s.read(), theme: "light" });
    expect(json("settings.json")).toEqual({ ...KEYS, theme: "light" });
    expect(fs.readFileSync(path.join(dir, "settings.damaged.json"), "utf8")).toBe(damage);
  });

  it("restores a file that disappeared", () => {
    store().write(KEYS);
    fs.unlinkSync(file);
    expect(store().read()).toEqual(KEYS);
  });

  it("sets the damaged file aside when there is no copy", () => {
    fs.writeFileSync(file, "{\"openaiApiKey\": \"enc:v2:abc\"");
    const s = store();
    expect(s.read()).toEqual({});
    expect(s.takeProblem()).toBe("reset");
    s.write({ theme: "dark" });
    expect(fs.readFileSync(path.join(dir, "settings.damaged.json"), "utf8")).toContain("enc:v2:abc");
  });

  it("never writes over a file it can't read right now", () => {
    store().write(KEYS);
    const denied = store({
      readFileSync: ((p: string, o: never) => {
        if (p === file) throw Object.assign(new Error("denied"), { code: "EACCES" });
        return fs.readFileSync(p, o);
      }) as typeof fs.readFileSync,
    });
    expect(denied.read()).toEqual(KEYS);
    expect(() => denied.write({})).toThrow();
    expect(json("settings.json")).toEqual(KEYS);
  });

  it("leaves the old file whole when a write fails, and says so", () => {
    store().write(KEYS);
    const full = store({ writeFileSync: (() => { throw new Error("ENOSPC"); }) as typeof fs.writeFileSync });
    full.read();
    expect(() => full.write({ theme: "light" })).toThrow("ENOSPC");
    expect(full.takeProblem()).toBe("write-failed");
    expect(json("settings.json")).toEqual(KEYS);
    expect(fs.readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.bak"]);
  });

  it("doesn't leave a removed key in the copy", () => {
    const s = store();
    s.write(KEYS);
    s.write({ theme: "dark" });
    expect(json("settings.json.bak")).toEqual({ theme: "dark" });
  });

  it("makes a copy for settings from an older version, readable only by the user", () => {
    fs.writeFileSync(file, JSON.stringify(KEYS));
    store().ensureCopy();
    expect(json("settings.json.bak")).toEqual(KEYS);
    if (process.platform !== "win32") expect(fs.statSync(`${file}.bak`).mode & 0o777).toBe(0o600);
  });
});
