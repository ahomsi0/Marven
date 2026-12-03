# Notch voice indicator — design

## Goal

When Marven's window is out of sight (minimized, hidden, behind other apps, or
on another Space or display), saying "Hey Marven, …" should still work, and the
Mac's notch should show what Marven is doing. Marven stays in the background:
the reply is spoken as usual and shown as one line in the notch.

## Decisions

- **Behavior:** stay in the background. Clicking the indicator opens Marven on
  that conversation.
- **What it shows:** a status and one line of text (option B of three):
  Listening → Got it… → Thinking… (with what was heard) → Speaking (with the
  first line of the reply) → the reply line for 6 s, then it collapses. Voice
  errors show for 4 s.
- **When:** only while a voice request is running and Marven's window isn't
  focused. Mini Me keeps priority: while it's on screen with its wake word on,
  it handles voice and the main window's listener stands down (unchanged).
- **Where:** the display under the mouse pointer. On a notched built-in
  display the pill wraps the notch, with text below it; elsewhere the same pill
  hangs from the top center.
- **Platform:** macOS only for now.
- **Approach:** an Electron overlay window (same pattern as Mini Me), not a
  native Swift helper: one codebase, and the pill is wider than the notch, so
  its exact size isn't needed.

## Pieces

- `hooks/useVoice.ts` — the mic level is sampled on a 40 ms timer instead of
  `requestAnimationFrame`, which stops while a window is minimized. Exposes
  `transcribing`.
- `electron/main.js` — `voice:set-background-listening` turns background
  throttling off for the main window while the wake word is on; `notch:update`
  forwards status from the main window (main frame only).
- `lib/notch/status.ts` — pure rules from a voice session and the window's
  state (listening, transcribing, busy, speaking, last assistant message) to
  `{ state, text }`.
- `hooks/useNotchStatus.ts` — tracks the session (starts when the mic opens or
  a voice command is sent; ends after the reply, an error, nothing heard, or
  5 minutes) and reports changes.
- `electron/notchPlacement.js` — pure layout: notch inferred from a built-in
  display whose menu bar is ≥ 30 pt; status sanitizing.
- `electron/notch.js` — the window: transparent, non-focusable panel at
  screen-saver level on all Spaces, mouse ignored except over the pill; placed
  when it appears, hidden after a short collapse animation.
- `electron/notchPreload.js`, `app/notch/page.tsx` — the pill. Click opens
  Marven; hover while speaking shows a stop button.

## Testing

Unit tests for the status rules, line formatting, layout and sanitizing; the
packaged app run with the window minimized to check placement over the notch,
the click-through area, and that the wake listener keeps running.
