import { describe, expect, it } from "vitest";
import { createRequire } from "module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { createSileroVad, FRAME_SAMPLES } = require("./sileroVad") as {
  createSileroVad: (o?: unknown) => { warm(): Promise<boolean>; frame(id: string, s: Float32Array): Promise<number>; reset(id: string): void };
  FRAME_SAMPLES: number;
};

async function maxProb(vad: ReturnType<typeof createSileroVad>, id: string, audio: Float32Array): Promise<number> {
  let max = 0;
  for (let i = 0; i + FRAME_SAMPLES <= audio.length; i += FRAME_SAMPLES) {
    max = Math.max(max, await vad.frame(id, audio.slice(i, i + FRAME_SAMPLES)));
  }
  return max;
}

/** 16-bit PCM WAV → floats (skips the 44-byte header afconvert writes). */
function readWav(file: string): Float32Array {
  const buf = fs.readFileSync(file);
  const dataAt = buf.indexOf("data") + 8;
  const n = (buf.length - dataAt) >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(dataAt + i * 2) / 32768;
  return out;
}

describe("Silero VAD", () => {
  it("scores noise and a steady hum as not speech", async () => {
    const vad = createSileroVad();
    expect(await vad.warm()).toBe(true);
    const noise = Float32Array.from({ length: 16000 * 2 }, () => (Math.random() * 2 - 1) * 0.3);
    const hum = Float32Array.from({ length: 16000 * 2 }, (_, i) => Math.sin((i / 16000) * 2 * Math.PI * 120) * 0.5);
    expect(await maxProb(vad, "n", noise)).toBeLessThan(0.5);
    expect(await maxProb(vad, "h", hum)).toBeLessThan(0.5);
  });

  it.runIf(process.platform === "darwin")("scores spoken words as speech", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-vad-"));
    const aiff = path.join(dir, "s.aiff");
    const wav = path.join(dir, "s.wav");
    execFileSync("say", ["-o", aiff, "Hey Marven, open the settings please"]);
    execFileSync("afconvert", [aiff, wav, "-f", "WAVE", "-d", "LEI16@16000", "-c", "1"]);
    const vad = createSileroVad();
    expect(await maxProb(vad, "s", readWav(wav))).toBeGreaterThan(0.8);
    fs.rmSync(dir, { recursive: true, force: true });
    // `say` plus loading the model can pass Vitest's 5 s default on a busy machine.
  }, 30_000);

  it("rejects malformed frames, and reports when the model can't load", async () => {
    const vad = createSileroVad();
    await expect(vad.frame("x", new Float32Array(10))).rejects.toThrow(/512/);
    const broken = createSileroVad({ loadOrt: () => { throw new Error("no runtime"); }, log: { warn: () => {} } });
    expect(await broken.warm()).toBe(false);
    await expect(broken.frame("x", new Float32Array(512))).rejects.toThrow(/no runtime/);
  });
});
