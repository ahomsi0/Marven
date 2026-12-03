// Where the notch indicator window goes. Pure, so it can be unit tested.
//
// Electron doesn't report the notch itself, so it's inferred: on a notched
// MacBook the built-in display's menu bar is 33-38 pt tall (24-30 pt elsewhere).
// The window hangs from the top edge of the display, centered; the page draws
// a black pill whose top `topInset` points sit behind the notch, so the text
// starts just below it. Displays without a notch get the same pill, starting
// at the top edge.

const WINDOW_WIDTH = 440;
/** Room for the pill's status row, one line of text and its rounded bottom. */
const BODY_HEIGHT = 76;
/** Notched MacBook menu bars are 33-38 pt; others are 24-30 pt (30 on recent macOS). */
const NOTCH_MENU_BAR_MIN = 32;
/** Used for a built-in display whose menu bar is hidden: it may hide a notch. */
const HIDDEN_MENU_BAR_INSET = 32;

/**
 * @param {{ bounds: {x:number,y:number,width:number,height:number}, workArea: {x:number,y:number,width:number,height:number}, internal?: boolean }} display
 */
function notchLayout(display) {
  const menuBar = Math.max(0, display.workArea.y - display.bounds.y);
  const internal = !!display.internal;
  const notched = internal && menuBar >= NOTCH_MENU_BAR_MIN;
  let topInset = 0;
  if (notched) topInset = menuBar;
  else if (internal && menuBar === 0) topInset = HIDDEN_MENU_BAR_INSET;
  const width = Math.min(WINDOW_WIDTH, display.bounds.width);
  return {
    x: Math.round(display.bounds.x + (display.bounds.width - width) / 2),
    y: display.bounds.y,
    width,
    height: topInset + BODY_HEIGHT,
    topInset,
    notched,
  };
}

const NOTCH_STATES = new Set(['idle', 'listening', 'transcribing', 'thinking', 'speaking', 'reply', 'error']);

/** Status from the main window's renderer, reduced to what the notch page accepts. */
function sanitizeNotchStatus(value) {
  if (!value || typeof value !== 'object' || !NOTCH_STATES.has(value.state)) return { state: 'idle', text: '' };
  const text = typeof value.text === 'string' ? value.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  return { state: value.state, text };
}

module.exports = { notchLayout, sanitizeNotchStatus, WINDOW_WIDTH, BODY_HEIGHT };
