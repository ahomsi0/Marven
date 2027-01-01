#!/usr/bin/env node
/**
 * Generates:
 *   electron/assets/icon.png       – 1024×1024 dock / window icon (flat navy tile + blue logo)
 *   electron/assets/icon-win.png   – the same for Windows, without the empty border of the Mac one
 *   electron/assets/tray.png       – 44×44 menu-bar tray icon (transparent bg, white logo)
 *
 * Uses only Node.js built-ins (zlib, fs, path, crypto). No npm packages needed.
 */

const zlib   = require("zlib");
const fs     = require("fs");
const path   = require("path");

// ─── CRC32 ───────────────────────────────────────────────────────────────────
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ─── Minimal PNG writer ───────────────────────────────────────────────────────
function pngChunk(type, data) {
  const t   = Buffer.from(type, "ascii");
  const len = Buffer.allocUnsafe(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.allocUnsafe(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function writePNG(pixels, w, h, filePath) {
  // pixels = Uint8ClampedArray or Buffer, RGBA, row-major
  const sig  = Buffer.from([137,80,78,71,13,10,26,10]);

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8]  = 8; // bit depth
  ihdr[9]  = 6; // colour type: RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  // Prepend filter byte 0 (None) to every scanline
  const stride = w * 4;
  const raw    = Buffer.allocUnsafe(h * (1 + stride));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + stride)] = 0;
    Buffer.from(pixels).copy(raw, y * (1 + stride) + 1, y * stride, (y + 1) * stride);
  }

  // zlib.deflateSync produces RFC-1950 format which PNG requires
  const idat = zlib.deflateSync(raw, { level: 9 });

  const out = Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, out);
}

// ─── Pixel canvas helpers ─────────────────────────────────────────────────────
function makeCanvas(w, h) {
  const buf = new Uint8ClampedArray(w * h * 4); // all transparent
  return {
    buf, w, h,
    set(x, y, r, g, b, a) {
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = (y * w + x) * 4;
      // alpha-composite over existing pixel
      const sa = a / 255, da = buf[i+3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa < 1e-6) return;
      buf[i]   = Math.round((r * sa + buf[i]   * da * (1 - sa)) / oa);
      buf[i+1] = Math.round((g * sa + buf[i+1] * da * (1 - sa)) / oa);
      buf[i+2] = Math.round((b * sa + buf[i+2] * da * (1 - sa)) / oa);
      buf[i+3] = Math.round(oa * 255);
    },
  };
}

/** Paints `colour` wherever `distance(x, y)` is negative, with a one-pixel soft edge. */
function fillShape(cv, distance, [r, g, b]) {
  for (let y = 0; y < cv.h; y++) {
    for (let x = 0; x < cv.w; x++) {
      const cover = Math.min(1, 0.5 - distance(x + 0.5, y + 0.5));
      if (cover > 0) cv.set(x, y, r, g, b, Math.round(255 * cover));
    }
  }
}

// ─── Shapes, as the distance to their edge (negative inside) ─────────────────
function roundedSquare(x0, y0, size, radius) {
  const half = size / 2, mx = x0 + half, my = y0 + half;
  return (x, y) => {
    const qx = Math.abs(x - mx) - (half - radius);
    const qy = Math.abs(y - my) - (half - radius);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  };
}

function toSegment(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

// Open hexagon + centre dot, in the 32×32 units of MarvenLogo.tsx. Drawn in one
// go: painting it piece by piece darkens the soft edges and makes them jagged.
const LOGO_PATH = [[24.5, 8.9], [16, 4], [5.6, 10], [5.6, 22], [16, 28], [26.4, 22], [26.4, 15.5]];

function logo(cx, cy, size) {
  const s = size / 32;
  const points = LOGO_PATH.map(([x, y]) => [cx + (x - 16) * s, cy + (y - 16) * s]);
  return (x, y) => {
    let d = Math.hypot(x - cx, y - cy) - 3.5 * s;
    for (let i = 1; i < points.length; i++) d = Math.min(d, toSegment(x, y, points[i - 1], points[i]) - 1.2 * s);
    return d;
  };
}

// ─── 1. App icons (1024×1024, flat navy tile with ~22% corner radius) ────────
// On the macOS icon grid the tile is 824px with a 100px margin. Windows leaves
// no such border around its icons, so there ours would look small beside others.
for (const [file, tile] of [["icon.png", 824], ["icon-win.png", 976]]) {
  const W = 1024;
  const cv = makeCanvas(W, W);
  fillShape(cv, roundedSquare((W - tile) / 2, (W - tile) / 2, tile, tile * 0.2245), [15, 23, 41]);
  // The mark takes up three quarters of the tile's height, as in other apps' icons.
  fillShape(cv, logo(W / 2, W / 2, tile * 0.9), [106, 166, 248]);

  const outPath = path.join(__dirname, "assets", file);
  writePNG(cv.buf, W, W, outPath);
  console.log(`✓  ${file}  →`, outPath);
}

// ─── 2. Tray icon (44×44, transparent bg, white logo for template) ────────────
{
  const W = 44;
  const cv = makeCanvas(W, W);
  fillShape(cv, logo(W / 2, W / 2, 52), [255, 255, 255]);

  const outPath = path.join(__dirname, "assets", "tray.png");
  writePNG(cv.buf, W, W, outPath);
  console.log("✓  tray.png  →", outPath);
}
