#!/usr/bin/env node
/**
 * TerminalChat icon generator.
 *
 * Renders the app icon (dark rounded square, green terminal prompt `>_`)
 * procedurally and encodes it as PNG, ICO and ICNS with zero external
 * dependencies (PNG chunks + zlib from node:zlib, BMP/PNG entries for ICO,
 * PNG entries for ICNS). Output goes to desktop/src-tauri/icons/.
 *
 * Usage: node scripts/generate-icons.mjs   (run from the repo root)
 */

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "desktop", "src-tauri", "icons");

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const BG = [13, 17, 23]; // #0d1117
const RING = [35, 47, 62]; // subtle inner ring
const GREEN = [63, 185, 80]; // #3fb950

/** Distance from point p to segment [a, b]. */
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  let t = lengthSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** Signed distance to a rounded rectangle centered in [0,s]x[0,s]. */
function roundedRectSdf(x, y, s, inset, radius) {
  const half = s / 2 - inset;
  const qx = Math.abs(x - s / 2) - (half - radius);
  const qy = Math.abs(y - s / 2) - (half - radius);
  const outer = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outer + Math.min(Math.max(qx, qy), 0) - radius;
}

/** Coverage helper: 1 inside, 0 outside, smooth over one pixel. */
function coverage(signedDist) {
  return Math.max(0, Math.min(1, 0.5 - signedDist));
}

/** Render the icon into an RGBA buffer of size s x s. */
function render(s) {
  const data = Buffer.alloc(s * s * 4);
  const cornerRadius = 0.20 * s;
  const strokeHalf = Math.max(1.1, 0.052 * s);

  // Prompt geometry (">" chevron + "_" underscore), in icon coordinates.
  const chevron = {
    p1: [0.27 * s, 0.31 * s],
    p2: [0.49 * s, 0.50 * s],
    p3: [0.27 * s, 0.69 * s],
  };
  const underscore = { x0: 0.55 * s, x1: 0.77 * s, y0: 0.645 * s, y1: 0.645 * s };

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Rounded-square silhouette.
      const bodySdf = roundedRectSdf(px, py, s, 0.02 * s, cornerRadius);
      const alpha = coverage(bodySdf);
      if (alpha <= 0) continue;

      // Base fill with a subtle vertical gradient.
      const grad = 1 - (py / s) * 0.22;
      let r = BG[0] * grad;
      let g = BG[1] * grad;
      let b = BG[2] * grad;

      // Inner ring.
      const ringSdf = Math.abs(roundedRectSdf(px, py, s, 0.06 * s, cornerRadius * 0.82)) - Math.max(0.8, 0.012 * s);
      const ringCov = coverage(ringSdf) * 0.9;
      r = r * (1 - ringCov) + RING[0] * ringCov;
      g = g * (1 - ringCov) + RING[1] * ringCov;
      b = b * (1 - ringCov) + RING[2] * ringCov;

      // Green prompt glyph.
      const dChevron = Math.min(
        distToSegment(px, py, ...chevron.p1, ...chevron.p2),
        distToSegment(px, py, ...chevron.p2, ...chevron.p3)
      );
      const dUnderscore = distToSegment(px, py, underscore.x0, underscore.y0, underscore.x1, underscore.y1);
      const glyphCov = coverage(Math.min(dChevron, dUnderscore) - strokeHalf);
      r = r * (1 - glyphCov) + GREEN[0] * glyphCov;
      g = g * (1 - glyphCov) + GREEN[1] * glyphCov;
      b = b * (1 - glyphCov) + GREEN[2] * glyphCov;

      const i = (y * s + x) * 4;
      data[i] = Math.round(r);
      data[i + 1] = Math.round(g);
      data[i + 2] = Math.round(b);
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  return data;
}

// ---------------------------------------------------------------------------
// PNG encoding
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(rgba, s) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(s, 0);
  ihdr.writeUInt32BE(s, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  // compression 0, filter 0, interlace 0 (already zeroed)

  // Raw scanlines: filter byte 0 + row data.
  const raw = Buffer.alloc(s * (1 + s * 4));
  for (let y = 0; y < s; y++) {
    const rowStart = y * (1 + s * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * s * 4, (y + 1) * s * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// ICO encoding (BMP entries for small sizes, PNG entry for 256)
// ---------------------------------------------------------------------------

function bmpEntry(rgba, s) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); // biSize
  header.writeInt32LE(s, 4); // biWidth
  header.writeInt32LE(s * 2, 8); // biHeight (XOR + AND masks)
  header.writeUInt16LE(1, 12); // biPlanes
  header.writeUInt16LE(32, 14); // biBitCount
  // biCompression = 0 (BI_RGB), rest zeroed

  // XOR mask: BGRA rows, bottom-up.
  const xor = Buffer.alloc(s * s * 4);
  for (let y = 0; y < s; y++) {
    const srcRow = s - 1 - y;
    for (let x = 0; x < s; x++) {
      const src = (srcRow * s + x) * 4;
      const dst = (y * s + x) * 4;
      xor[dst] = rgba[src + 2];
      xor[dst + 1] = rgba[src + 1];
      xor[dst + 2] = rgba[src];
      xor[dst + 3] = rgba[src + 3];
    }
  }

  // AND mask: all zero (alpha channel governs transparency), 4-byte padded rows.
  const andRowBytes = Math.ceil(s / 32) * 4;
  const and = Buffer.alloc(andRowBytes * s);

  return Buffer.concat([header, xor, and]);
}

function encodeIco(images) {
  // images: [{ size, data (entry bytes), isPng }]
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const directory = [];
  const blobs = [];
  let offset = 6 + count * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0; // colors
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    directory.push(entry);
    blobs.push(image.data);
    offset += image.data.length;
  }
  return Buffer.concat([header, ...directory, ...blobs]);
}

// ---------------------------------------------------------------------------
// ICNS encoding (PNG-based entries)
// ---------------------------------------------------------------------------

function encodeIcns(entries) {
  // entries: [{ type, png }]
  const chunks = entries.map(({ type, png }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write("icns", 0, "ascii");
  header.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

mkdirSync(OUT_DIR, { recursive: true });

const rendered = new Map();
const pngOf = (s) => {
  if (!rendered.has(s)) rendered.set(s, { rgba: render(s), png: null });
  const entry = rendered.get(s);
  if (!entry.png) entry.png = encodePng(entry.rgba, s);
  return entry;
};

// Tauri-required PNGs.
writeFileSync(join(OUT_DIR, "32x32.png"), pngOf(32).png);
writeFileSync(join(OUT_DIR, "128x128.png"), pngOf(128).png);
writeFileSync(join(OUT_DIR, "128x128@2x.png"), pngOf(256).png);
writeFileSync(join(OUT_DIR, "icon.png"), pngOf(512).png);

// Windows ICO.
const ico = encodeIco([
  { size: 16, data: bmpEntry(pngOf(16).rgba, 16) },
  { size: 32, data: bmpEntry(pngOf(32).rgba, 32) },
  { size: 48, data: bmpEntry(pngOf(48).rgba, 48) },
  { size: 256, data: pngOf(256).png },
]);
writeFileSync(join(OUT_DIR, "icon.ico"), ico);

// macOS ICNS.
const icns = encodeIcns([
  { type: "icp4", png: pngOf(16).png },
  { type: "icp5", png: pngOf(32).png },
  { type: "ic07", png: pngOf(128).png },
  { type: "ic08", png: pngOf(256).png },
  { type: "ic09", png: pngOf(512).png },
]);
writeFileSync(join(OUT_DIR, "icon.icns"), icns);

console.log(`Icons written to ${OUT_DIR}`);
