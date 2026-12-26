"use strict";
// Minimal Windows bitmap reader. The native canvas decoder can crash on valid BMP files and libvips has no BMP
// support, so bitmaps are decoded here. Returns RGB or RGBA pixels, or null for a variant that is not supported.
function decodeBmp(b) {
  if (b.length < 54 || b.toString("latin1", 0, 2) !== "BM") return null;
  const start = b.readUInt32LE(10),
    header = b.readUInt32LE(14),
    width = b.readInt32LE(18),
    raw = b.readInt32LE(22),
    height = Math.abs(raw),
    bits = b.readUInt16LE(28),
    mode = b.readUInt32LE(30);
  if (header < 40 || width < 1 || height < 1 || width * height > 300e6 || ![1, 4, 8, 24, 32].includes(bits)) return null;
  let alpha = false;
  if (mode === 3 && bits === 32 && b.length >= 66) {
    if (b.readUInt32LE(54) !== 0xff0000 || b.readUInt32LE(58) !== 0xff00 || b.readUInt32LE(62) !== 0xff) return null;
    alpha = header >= 56 && b.readUInt32LE(66) === 0xff000000;
  } else if (mode !== 0) return null;
  const stride = Math.ceil((width * bits) / 32) * 4;
  if (start + stride * height > b.length) return null;
  const channels = alpha ? 4 : 3,
    out = Buffer.alloc(width * height * channels),
    palette = 14 + header,
    colours = bits <= 8 ? Math.min(b.readUInt32LE(46) || 1 << bits, 1 << bits) : 0;
  if (palette + colours * 4 > start) return null;
  for (let y = 0; y < height; y++) {
    const row = start + (raw > 0 ? height - 1 - y : y) * stride;
    for (let x = 0, o = y * width * channels; x < width; x++, o += channels) {
      let p;
      if (bits <= 8) {
        const i = (b[row + ((x * bits) >> 3)] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
        if (i >= colours) return null;
        p = palette + i * 4;
      } else p = row + (x * bits) / 8;
      out[o] = b[p + 2];
      out[o + 1] = b[p + 1];
      out[o + 2] = b[p];
      if (alpha) out[o + 3] = b[p + 3];
    }
  }
  return { data: out, width, height, channels };
}
module.exports = { decodeBmp };
