// Push-to-talk: hold the mic button (or a chosen key) to talk, let go to send.
// A short press keeps the old behaviour: listening starts and ends on its own
// when you stop speaking.

/** Presses shorter than this are taps, not holds. */
export const HOLD_MS = 350;
/** A held recording can run this long before it stops on its own. */
export const HOLD_MAX_MS = 60_000;

export const PUSH_TO_TALK_KEYS = ["off", "AltRight", "ControlRight", "F8", "F9"] as const;
export type PushToTalkKey = (typeof PUSH_TO_TALK_KEYS)[number];

/** A saved `pushToTalkKey` setting, or "off" when it's missing or unknown. */
export function parsePushToTalkKey(v: unknown): PushToTalkKey {
  return (PUSH_TO_TALK_KEYS as readonly string[]).includes(v as string) ? (v as PushToTalkKey) : "off";
}

/** Whether a key event is the chosen push-to-talk key, matched by physical key. */
export function isPushToTalkKey(e: { code: string }, key: PushToTalkKey): boolean {
  return key !== "off" && e.code === key;
}

/** What letting go of the button means, given how long it was held. */
export function releaseKind(pressedAt: number, releasedAt: number): "tap" | "hold" {
  return releasedAt - pressedAt >= HOLD_MS ? "hold" : "tap";
}
