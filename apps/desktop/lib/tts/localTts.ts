// Speech made on this computer, with what each system ships:
//   macOS   — `say` (neural voices), encoded to MP3 or AAC with afconvert
//   Windows — the built-in SAPI voices through PowerShell's System.Speech
//   Linux   — espeak-ng, espeak or pico2wave, whichever is installed
// The text always goes through a file, never a command line, so it can't be
// read as arguments or code.

import fs from "fs";
import os from "os";
import path from "path";
import { execFileSanitized } from "@/lib/agent/sanitizedEnv";

export type Exec = (file: string, args: readonly string[], options?: { timeout?: number; windowsHide?: boolean }) => Promise<unknown>;

export interface LocalTtsOptions {
  arabic: boolean;
  /** A macOS voice name the caller picked (already checked against the allow-list). */
  voice?: string;
  platform?: NodeJS.Platform;
  exec?: Exec;
}

export interface LocalTtsResult {
  audio: Buffer;
  mime: string;
}

// macOS voices in preference order — all use the high-quality neural engine
export const MAC_VOICES = ["Daniel", "Karen", "Samantha", "Alex"];
// Arabic voices — macOS ships Maged (Saudi) by default; Tarik may be installed
export const MAC_ARABIC_VOICES = ["Maged", "Tarik", "Majed"];

const TIMEOUT_MS = 60_000;

function tmpFiles() {
  const id = `marven_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const at = (ext: string) => path.join(os.tmpdir(), `${id}.${ext}`);
  return { txt: at("txt"), aiff: at("aiff"), mp3: at("mp3"), m4a: at("m4a"), wav: at("wav") };
}

/** Speech for `text` made on this computer, or null when no engine is available. */
export async function synthesizeLocal(text: string, opts: LocalTtsOptions): Promise<LocalTtsResult | null> {
  const platform = opts.platform ?? process.platform;
  const exec: Exec = opts.exec ?? ((file, args, o) => execFileSanitized(file, args, o));
  const files = tmpFiles();
  fs.writeFileSync(files.txt, text, "utf8");
  try {
    if (platform === "darwin") return await mac(files, opts, exec);
    if (platform === "win32") return await windows(files, opts, exec);
    if (platform === "linux") return await linux(files, opts, exec);
    return null;
  } finally {
    for (const f of Object.values(files)) {
      try { fs.unlinkSync(f); } catch { /* already gone */ }
    }
  }
}

type Files = ReturnType<typeof tmpFiles>;

async function mac(files: Files, opts: LocalTtsOptions, exec: Exec): Promise<LocalTtsResult | null> {
  const base = opts.arabic ? MAC_ARABIC_VOICES : MAC_VOICES;
  const voices = opts.voice && !base.includes(opts.voice) ? [opts.voice, ...base] : base;
  let generated = false;
  for (const v of voices) {
    try {
      await exec("say", ["-v", v, "-f", files.txt, "-o", files.aiff], { timeout: TIMEOUT_MS });
      generated = true;
      break;
    } catch (e) {
      console.warn(`[tts] say -v ${v} failed:`, e instanceof Error ? e.message : e);
    }
  }
  if (!generated) return null;
  // Try MP3 first (broadly compatible). macOS 15+ removed MP3 encoding from
  // afconvert, so fall back to AAC/m4a — every browser <audio> supports it.
  try {
    await exec("afconvert", [files.aiff, files.mp3, "-d", "mp3", "-f", "MPG3"]);
    return { audio: fs.readFileSync(files.mp3), mime: "audio/mpeg" };
  } catch (mp3Err) {
    console.warn("[tts] mp3 encode failed, falling back to AAC:", mp3Err instanceof Error ? mp3Err.message : mp3Err);
    await exec("afconvert", [files.aiff, files.m4a, "-d", "aac", "-f", "m4af"]);
    return { audio: fs.readFileSync(files.m4a), mime: "audio/mp4" };
  }
}

/** A PowerShell single-quoted string literal. */
const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The PowerShell that reads the text file and writes a WAV with the system voice. */
export function windowsScript(txt: string, wav: string, arabic: boolean): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    `$text = [IO.File]::ReadAllText(${psQuote(txt)}, [Text.Encoding]::UTF8)`,
    // Prefer an installed voice in the text's language; otherwise the default.
    `$lang = ${psQuote(arabic ? "ar" : "en")}`,
    "$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $lang } | Select-Object -First 1",
    "if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }",
    `$s.SetOutputToWaveFile(${psQuote(wav)})`,
    "$s.Speak($text)",
    "$s.Dispose()",
  ].join("; ");
}

async function windows(files: Files, opts: LocalTtsOptions, exec: Exec): Promise<LocalTtsResult | null> {
  const script = windowsScript(files.txt, files.wav, opts.arabic);
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  try {
    await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      timeout: TIMEOUT_MS,
      windowsHide: true,
    });
    return { audio: fs.readFileSync(files.wav), mime: "audio/wav" };
  } catch (e) {
    console.warn("[tts] Windows speech failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Linux engines to try in order, as [command, args]. pico2wave has no Arabic. */
export function linuxCommands(txt: string, wav: string, arabic: boolean, text: string): [string, string[]][] {
  const lang = arabic ? "ar" : "en-us";
  const cmds: [string, string[]][] = [
    ["espeak-ng", ["-v", lang, "-s", "165", "-w", wav, "-f", txt]],
    ["espeak", ["-v", arabic ? "ar" : "en-us", "-s", "165", "-w", wav, "-f", txt]],
  ];
  // pico2wave only takes text as an argument; keep it to plain English that
  // can't be read as an option.
  if (!arabic && !text.startsWith("-")) cmds.push(["pico2wave", ["-l", "en-US", "-w", wav, "--", text.slice(0, 4000)]]);
  return cmds;
}

async function linux(files: Files, opts: LocalTtsOptions, exec: Exec): Promise<LocalTtsResult | null> {
  const text = fs.readFileSync(files.txt, "utf8");
  for (const [cmd, args] of linuxCommands(files.txt, files.wav, opts.arabic, text)) {
    try {
      await exec(cmd, args, { timeout: TIMEOUT_MS });
      const audio = fs.readFileSync(files.wav);
      if (audio.length > 44) return { audio, mime: "audio/wav" };
    } catch {
      // Not installed or failed: try the next one.
    }
  }
  return null;
}
