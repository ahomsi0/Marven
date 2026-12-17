import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import { synthesizeLocal, windowsScript, linuxCommands, type Exec } from "./localTts";

/** A fake engine: writes a WAV-sized file to the path after `flag`. */
function writer(flag: string, ok: (file: string) => boolean = () => true): Exec & ReturnType<typeof vi.fn> {
  return vi.fn(async (file: string, args: readonly string[]) => {
    if (!ok(file)) throw Object.assign(new Error("not found"), { code: "ENOENT" });
    if (file === "powershell.exe") {
      const script = Buffer.from(String(args[args.length - 1]), "base64").toString("utf16le");
      const out = /SetOutputToWaveFile\('([^']+)'\)/.exec(script)![1];
      fs.writeFileSync(out, Buffer.alloc(100, 1));
      return;
    }
    fs.writeFileSync(String(args[args.indexOf(flag) + 1]), Buffer.alloc(100, 1));
  }) as never;
}

describe("local text-to-speech", () => {
  it("speaks on Windows with the system voice and returns WAV", async () => {
    const exec = writer("");
    const r = await synthesizeLocal("Hello 'there'", { arabic: false, platform: "win32", exec });
    expect(r?.mime).toBe("audio/wav");
    expect(r?.audio.length).toBe(100);
    const [file, args, opts] = exec.mock.calls[0];
    expect(file).toBe("powershell.exe");
    expect(args).toContain("-EncodedCommand");
    expect(opts).toMatchObject({ windowsHide: true });
    // The text itself never reaches the command line.
    expect(Buffer.from(String(args.at(-1)), "base64").toString("utf16le")).not.toContain("Hello");
  });

  it("quotes paths safely and picks a voice by language on Windows", () => {
    const s = windowsScript("C:\\Users\\O'Neil\\t.txt", "C:\\Users\\O'Neil\\o.wav", true);
    expect(s).toContain("ReadAllText('C:\\Users\\O''Neil\\t.txt'");
    expect(s).toContain("$lang = 'ar'");
  });

  it("tries Linux engines in order until one is installed", async () => {
    const exec = writer("-w", (f) => f === "espeak");
    const r = await synthesizeLocal("Hello", { arabic: false, platform: "linux", exec });
    expect(r?.mime).toBe("audio/wav");
    expect(exec.mock.calls.map((c) => c[0])).toEqual(["espeak-ng", "espeak"]);
  });

  it("uses an Arabic voice on Linux and never pico2wave for Arabic", () => {
    const cmds = linuxCommands("/t.txt", "/o.wav", true, "مرحبا");
    expect(cmds.map((c) => c[0])).toEqual(["espeak-ng", "espeak"]);
    expect(cmds[0][1]).toEqual(["-v", "ar", "-s", "165", "-w", "/o.wav", "-f", "/t.txt"]);
  });

  it("keeps text that looks like an option away from pico2wave", () => {
    expect(linuxCommands("/t", "/o", false, "--help").map((c) => c[0])).not.toContain("pico2wave");
    expect(linuxCommands("/t", "/o", false, "hi").at(-1)).toEqual(["pico2wave", ["-l", "en-US", "-w", "/o", "--", "hi"]]);
  });

  it("returns null when no Linux engine is installed", async () => {
    const r = await synthesizeLocal("Hello", { arabic: false, platform: "linux", exec: writer("-w", () => false) });
    expect(r).toBeNull();
  });

  it("returns null on other systems", async () => {
    expect(await synthesizeLocal("Hi", { arabic: false, platform: "freebsd", exec: writer("") })).toBeNull();
  });

  it.runIf(process.platform === "darwin")("still speaks with say on macOS", async () => {
    const r = await synthesizeLocal("Hello from Marven", { arabic: false });
    expect(r && r.audio.length > 1000).toBe(true);
    expect(["audio/mpeg", "audio/mp4"]).toContain(r?.mime);
  }, 30_000);
});
