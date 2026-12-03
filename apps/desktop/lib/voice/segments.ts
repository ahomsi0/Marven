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
