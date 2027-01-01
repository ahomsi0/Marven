// Where the notch indicator window goes. Pure, so it can be unit tested.
//
// Electron doesn't report the notch itself, so it's inferred: on a notched
// MacBook the built-in display's menu bar is 33-38 pt tall (24-30 pt elsewhere).
// The window hangs from the top edge of the display, centered; the page draws
// a black pill whose top `topInset` points sit behind the notch, so the text
// starts just below it. Displays without a notch get the same pill, starting
// at the top edge.

const WINDOW_WIDTH = 440;
/** Room for the tallest pill: a question with its choices. The rest of the window lets clicks through. */
const BODY_HEIGHT = 300;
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

/** Windows: free space above the pill, and below it for its shadow. */
const FLOAT_GAP = 10;
const FLOAT_SHADOW = 30;

/**
 * Windows has no notch to hang from, so the pill floats just below the top edge,
 * or below the taskbar when that is at the top.
 * @param {{ workArea: {x:number,y:number,width:number,height:number} }} display
 */
function floatingLayout({ workArea }) {
  const width = Math.min(WINDOW_WIDTH, workArea.width);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y,
    width,
    height: FLOAT_GAP + BODY_HEIGHT + FLOAT_SHADOW,
    topInset: 0,
    notched: false,
    floating: true,
  };
}

const NOTCH_STATES = new Set(['idle', 'listening', 'transcribing', 'thinking', 'speaking', 'reply', 'error', 'approval', 'choose']);
const MAX_TEXT = 300;
const MAX_LABEL = 80;
const MAX_ID = 200;
const MAX_OPTIONS = 80;

const line = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Status from the main window's renderer, reduced to what the notch page accepts. */
function sanitizeNotchStatus(value) {
  if (!value || typeof value !== 'object' || !NOTCH_STATES.has(value.state)) return { state: 'idle', text: '' };
  const status = { state: value.state, text: line(value.text, MAX_TEXT) };
  for (const key of ['title', 'note', 'hint', 'step']) {
    const said = line(value[key], key === 'note' ? MAX_TEXT : MAX_LABEL);
    if (said) status[key] = said;
  }
  if (value.listening === true) status.listening = true;
  if (value.state !== 'approval' && value.state !== 'choose') return status;
  // An answer is for this question only.
  if (typeof value.id !== 'string' || !value.id || value.id.length > MAX_ID) return { state: 'idle', text: '' };
  status.id = value.id;
  if (value.state === 'approval') {
    // Cut short here, it can't be judged from the pill.
    status.answerable = value.answerable === true && typeof value.text === 'string' && value.text.trim().length <= MAX_TEXT;
    return status;
  }
  status.options = (Array.isArray(value.options) ? value.options : [])
    .filter((o) => o && typeof o === 'object' && typeof o.id === 'string' && o.id && o.id.length <= MAX_ID)
    .slice(0, MAX_OPTIONS)
    .map((o) => ({ id: o.id, label: line(o.label, MAX_LABEL), hint: line(o.hint, MAX_LABEL) }));
  status.more = value.more === true;
  return status;
}

/** A button pressed in the pill, if it belongs to the question it shows; else null. */
function sanitizeNotchAnswer(answer, status) {
  if (!answer || typeof answer !== 'object' || !status.id || answer.id !== status.id) return null;
  const { value } = answer;
  const known = status.state === 'approval'
    ? status.answerable && (value === 'approve' || value === 'deny')
    : value === 'cancel' || (value === 'more' && status.more) || status.options.some((o) => o.id === value);
  return known ? { id: status.id, value, always: status.state === 'choose' && answer.always === true } : null;
}

module.exports = { notchLayout, floatingLayout, sanitizeNotchStatus, sanitizeNotchAnswer, WINDOW_WIDTH, BODY_HEIGHT };
