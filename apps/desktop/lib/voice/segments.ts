// When the wake listener cuts the mic into pieces to transcribe.
//
// A piece normally ends at a pause. With constant sound around (a TV, people
// talking) there may be no pause for minutes, so a piece is also cut once it
// has run WAKE_SEGMENT_MS; the next one starts at once while the old one keeps
// recording WAKE_OVERLAP_MS longer, so a wake phrase spoken across the cut is
// still whole in one of them.

/** A pause this long ends a piece. */
export const SPEECH_END_MS = 600;
/** Continuous sound is cut into pieces this long. */
export const WAKE_SEGMENT_MS = 6000;
/** How long consecutive pieces overlap when cut mid-sound. */
export const WAKE_OVERLAP_MS = 1500;

/**
 * In a quiet room a piece starts afresh, so that it never holds more than about
 * the sum of these before the first word: after 15 s of quiet, speech engines
 * hear "Goodbye" for "Deny", and after a minute nothing at all. The next piece
 * runs along for the second one, so the start of a word is never cut off.
 */
export const QUIET_PIECE_MS = 2000;
export const QUIET_OVERLAP_MS = 1000;

/** How much quiet is kept before an answer that is listened to again. */
export const HEAR_AGAIN_LEADS_MS = [600, 1000];

/** 16 kHz sound with `leadMs` of quiet before the words; `quietMs` is what it has. Silence is added when that is less. */
export function withLead(audio: Float32Array, quietMs: number, leadMs: number): Float32Array {
  const extra = Math.round((leadMs - quietMs) * 16);
  if (extra <= 0) return audio.slice(-extra);
  const padded = new Float32Array(extra + audio.length);
  padded.set(audio, extra);
  return padded;
}

export type SegmentAction = "none" | "end" | "roll";

/**
 * @param s.speaking  sound has been heard since the current piece's last cut
 * @param s.silenceMs how long it has been quiet (0 while there's sound)
 * @param s.soundMs   how long ago the sound in the current piece began
 */
export function wakeSegmentAction(s: { speaking: boolean; silenceMs: number; soundMs: number }): SegmentAction {
  if (!s.speaking) return "none";
  if (s.silenceMs >= SPEECH_END_MS) return "end";
  if (s.soundMs >= WAKE_SEGMENT_MS) return "roll";
  return "none";
}

// ── After the wake phrase ────────────────────────────────────────────────────
// Once "Hey Marven" is heard, the same open mic keeps recording and every
// following piece is added to the command until the speaker stops. Commands
// used to be cut at a piece boundary (the 6 s cut, or a 600 ms pause) and the
// rest thrown away, and the mic was closed and reopened before a command that
// came after a pause, losing its first words.

/** Silence after speech that ends the command. */
export const COMMAND_END_SILENCE_MS = 2000;
/** With part of the command already heard, how long to wait for more. */
export const FOLLOW_WAIT_WITH_COMMAND_MS = 1200;
/** After a bare "Hey Marven", how long to wait for the command to start. */
export const FOLLOW_WAIT_EMPTY_MS = 5000;
/** Hard limit for one command. */
export const COMMAND_MAX_MS = 15000;

export type FollowAction = "wait" | "finish";

/**
 * @param f.heardSpeech  speech since the wake phrase was recognised
 * @param f.silenceMs    quiet since the last speech (0 while speaking)
 * @param f.elapsedMs    time since the wake phrase was recognised
 * @param f.hasCommand   words already heard after the wake phrase
 */
export function followAction(f: { heardSpeech: boolean; silenceMs: number; elapsedMs: number; hasCommand: boolean }): FollowAction {
  if (f.elapsedMs >= COMMAND_MAX_MS) return "finish";
  if (f.heardSpeech) return f.silenceMs >= COMMAND_END_SILENCE_MS ? "finish" : "wait";
  const wait = f.hasCommand ? FOLLOW_WAIT_WITH_COMMAND_MS : FOLLOW_WAIT_EMPTY_MS;
  return f.elapsedMs >= wait ? "finish" : "wait";
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");

/**
 * Joins the transcript of the next piece onto the command so far. When the
 * pieces overlap (cut mid-sound, the earlier one ran on past the cut), the
 * words both heard are kept once.
 */
export function joinTranscripts(sofar: string, next: string, overlapped: boolean): string {
  const a = sofar.trim();
  const b = next.trim();
  if (!a) return b;
  if (!b) return a;
  if (overlapped) {
    const aw = a.split(/\s+/);
    const bw = b.split(/\s+/);
    const max = Math.min(12, aw.length, bw.length);
    for (let k = max; k >= 1; k--) {
      const tail = aw.slice(aw.length - k).map(norm).join(" ");
      const head = bw.slice(0, k).map(norm).join(" ");
      if (tail && tail === head) return [...aw, ...bw.slice(k)].join(" ");
    }
  }
  return `${a} ${b}`;
}

// ── Speech threshold that follows the room ───────────────────────────────────
// A fixed threshold never sees "silence" in a noisy room, so every capture ran
// to the limit with background chatter in it. The floor tracks the quiet
// level and speech must rise clearly above it.

/** Lowest level that counts as speech in a quiet room. */
export const MIN_SPEECH_RMS = 0.006;

/** The noise floor after one more level reading (only quiet readings move it). */
export function nextNoiseFloor(floor: number, rms: number): number {
  if (floor <= 0) return rms;
  if (rms > speechThreshold(floor)) return floor; // speech: leave the floor alone
  const rate = rms < floor ? 0.05 : 0.01; // fall quickly, rise slowly
  return floor + (rms - floor) * rate;
}

export function speechThreshold(floor: number): number {
  return Math.max(MIN_SPEECH_RMS, floor * 2.5);
}

/** Pieces with less speech than this aren't transcribed (Whisper invents words in near-silence). */
export const MIN_VOICED_MS = 250;
