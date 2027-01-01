// electron/companionPlacement.js
//
// Pure geometry for the Mini Me companion window. No Electron imports, so it
// can be unit-tested. Rects and work areas are in screen points; a display is
// `{ id, workArea: { x, y, width, height } }`.

// Frame size of each art style, in sprite pixels (lib/companion/art/*.json `size`).
const ART_SIZES = { detailed: 48, chibi: 32, chibiLarge: 48 };
const DEFAULT_ART_STYLE = 'chibiLarge'; // DEFAULT_LOOK.artStyle in lib/companion/look.ts
const BUBBLE_SPACE = 320;    // room above the sprite for his box (up to 300px, its gap and shadow)
// The box room that must stay on the screen. The rest may hang above it, so he
// can still sit high up; the page then makes the box shorter (see boxSpace).
const MIN_BUBBLE_SPACE = 184;
const OVERHANG = BUBBLE_SPACE - MIN_BUBBLE_SPACE;
const WINDOW_WIDTH = 360;
const DOCK_TOLERANCE = 24;   // how close to the strip a drop counts as "on the Dock"
const SCALES = [2, 3, 4];

/** Screen pixels per sprite pixel for a size step; same as pixelScale in lib/companion/sprite.ts. */
function pixelScale(size, scale) {
  return Math.max(1, Math.round((32 * scale) / size));
}

/** The window for a size step (2/3/4) and art style; unknown values fall back to 3 and the default style. */
function windowSize(scale, artStyle) {
  const n = Number(scale);
  const s = SCALES.includes(n) ? n : 3;
  const size = Object.prototype.hasOwnProperty.call(ART_SIZES, artStyle) ? ART_SIZES[artStyle] : ART_SIZES[DEFAULT_ART_STYLE];
  return { width: WINDOW_WIDTH, height: BUBBLE_SPACE + size * pixelScale(size, s) };
}

/** Where the window walks: its bottom edge on the work area's bottom edge (just above the Dock). */
function dockStrip(workArea, size) {
  const minX = workArea.x;
  return {
    minX,
    maxX: Math.max(minX, workArea.x + workArea.width - size.width),
    y: workArea.y + workArea.height - size.height,
  };
}

function overlapArea(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The display the rect overlaps most, or the one whose centre is closest. */
function nearestDisplay(rect, displays) {
  let best = displays[0];
  let bestScore = -Infinity;
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  for (const d of displays) {
    const wa = d.workArea;
    const overlap = overlapArea(rect, wa);
    const score = overlap > 0
      ? overlap
      : -Math.hypot(cx - (wa.x + wa.width / 2), cy - (wa.y + wa.height / 2));
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** Where the window may be: its bottom edge on the screen first, then all but the OVERHANG at its top. */
function clampToWorkArea(rect, wa) {
  return {
    x: Math.round(Math.max(wa.x, Math.min(rect.x, wa.x + wa.width - rect.width))),
    y: Math.round(Math.min(Math.max(rect.y, wa.y - OVERHANG), wa.y + wa.height - rect.height)),
  };
}

function clampToDisplays(rect, displays) {
  // The overhang doesn't count: on stacked displays it lies over the one above.
  const d = nearestDisplay({ ...rect, y: rect.y + OVERHANG, height: rect.height - OVERHANG }, displays);
  return { ...clampToWorkArea(rect, d.workArea), displayId: d.id };
}

/** How much of the room above the sprite is on the screen, for a window at `y`. */
function boxSpace(y, workArea) {
  return Math.max(0, Math.min(BUBBLE_SPACE, BUBBLE_SPACE - (workArea.y - y)));
}

function isInDockStrip(rect, workArea) {
  return Math.abs(rect.y - dockStrip(workArea, rect).y) <= DOCK_TOLERANCE;
}

function defaultPosition(primary, size) {
  const strip = dockStrip(primary.workArea, size);
  return { x: Math.max(strip.minX, strip.maxX - 40), y: strip.y, displayId: primary.id };
}

/**
 * With `dockOnly` ("fall back to the Dock" mode) a saved spot off the Dock strip is snapped onto it, same x.
 * His feet stay where they were if the window's height has changed since (spots saved
 * without a height are from when it was OVERHANG shorter).
 */
function restorePosition(saved, displays, primaryId, size, { dockOnly = false } = {}) {
  const primary = displays.find((d) => d.id === primaryId) || displays[0];
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return defaultPosition(primary, size);
  const display = displays.find((d) => d.id === saved.displayId);
  if (!display) return defaultPosition(primary, size);
  const savedHeight = Number.isFinite(saved.height) ? saved.height : size.height - OVERHANG;
  const pos = clampToWorkArea({ x: saved.x, y: saved.y + savedHeight - size.height, ...size }, display.workArea);
  if (dockOnly) pos.y = dockStrip(display.workArea, size).y;
  return { ...pos, displayId: display.id };
}

function stepToward(current, target, maxStep) {
  maxStep = Math.max(1, maxStep);
  if (Math.abs(target - current) <= maxStep) return target;
  return current + Math.sign(target - current) * maxStep;
}

/** What a drop away from the Dock does: "stay" (perch there) or "dock" (fall back). Anything else is "stay". */
function dropMode(value) {
  return value === 'dock' ? 'dock' : 'stay';
}

/** Pixels to fall on the nth tick (0-based) of a fall: starts gentle, accelerates, capped. */
function fallSpeed(tick, { start = 6, accel = 2, max = 40 } = {}) {
  return Math.min(max, start + Math.max(0, tick) * accel);
}

module.exports = {
  dropMode,
  fallSpeed,
  ART_SIZES,
  DEFAULT_ART_STYLE,
  pixelScale,
  BUBBLE_SPACE,
  MIN_BUBBLE_SPACE,
  boxSpace,
  clampToWorkArea,
  WINDOW_WIDTH,
  windowSize,
  dockStrip,
  nearestDisplay,
  clampToDisplays,
  isInDockStrip,
  defaultPosition,
  restorePosition,
  stepToward,
};
