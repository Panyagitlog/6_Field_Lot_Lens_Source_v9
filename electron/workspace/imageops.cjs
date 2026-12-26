"use strict";
// Image Studio. All tools save new files and state clearly when the picture content changes.
const fsp = require("node:fs/promises");
const path = require("node:path");
const { sharp } = require("./compress.cjs");
const { fail } = require("./engines.cjs");
const FORMATS = { jpg: (s, q) => s.flatten({ background: "#fff" }).jpeg({ quality: q || 92, mozjpeg: true }), png: (s) => s.png({ compressionLevel: 9 }), webp: (s, q) => s.webp({ quality: q || 90 }), tiff: (s) => s.tiff({ compression: "deflate" }), avif: (s, q) => s.avif({ quality: q || 60 }) };
async function open(file) {
  let b = await fsp.readFile(file);
  const m = await sharp(b).metadata().catch(() => null);
  if (!m) {
    // libvips has no BMP reader.
    const img = require("./bmp.cjs").decodeBmp(b);
    if (!img) throw fail("This image format is not supported or the file is damaged.", "IMAGE");
    b = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: img.channels } }).png().toBuffer();
  }
  const png = b,
    up = await sharp(b).rotate().toBuffer({ resolveWithObject: true });
  return { png, width: up.info.width, height: up.info.height, s: () => sharp(b, { limitInputPixels: 300e6 }).rotate().keepIccProfile() };
}
const extOf = (f) => {
  const e = path.extname(f).slice(1).toLowerCase();
  return { jpeg: "jpg", jpg: "jpg", png: "png", webp: "webp", tif: "tiff", tiff: "tiff", avif: "avif" }[e] || "png";
};
const each = (suffix, fn) => async ({ files, p, ctx }) => {
  const rows = [];
  for (const [i, f] of files.entries()) {
    if (ctx.stopped()) break;
    const name = path.basename(f);
    ctx.progress({ done: i, total: files.length, file: name });
    try {
      const img = await open(f),
        r = await fn(img, p, f),
        ext = r.ext || extOf(f);
      const out = await FORMATS[ext](r.s, p.quality).toBuffer({ resolveWithObject: true });
      const saved = await ctx.emit(path.parse(f).name + suffix, "." + ext, out.data);
      rows.push([name, "Completed", out.info.width + " × " + out.info.height, path.basename(saved)]);
    } catch (e) {
      ctx.log(name + ": " + e.message, "error");
      rows.push([name, "Failed", e.message, ""]);
      if (files.length === 1) throw e;
    }
  }
  return { summary: rows.filter((r) => r[1] === "Completed").length + " of " + files.length + " completed", headers: ["File", "Status", "Size", "Output"], rows };
};
const esc = (s) => String(s).replace(/[<>&"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const area = (img, b) => {
  const left = Math.max(0, Math.round(b.x * img.width)),
    top = Math.max(0, Math.round(b.y * img.height));
  return { left, top, width: Math.max(1, Math.min(img.width - left, Math.round(b.w * img.width))), height: Math.max(1, Math.min(img.height - top, Math.round(b.h * img.height))) };
};
const ops = {
  "img-resize": each("_resized", async (i, p) => ({ s: i.s().resize({ width: p.unit === "percent" ? Math.max(1, Math.round((i.width * p.width) / 100)) : p.width || undefined, height: p.unit === "percent" ? undefined : p.height || undefined, fit: p.fit === "stretch" ? "fill" : "inside", kernel: "lanczos3" }) })),
  "img-upscale": each("_upscaled", async (i, p) => {
    if (i.width * i.height * p.factor ** 2 > 100e6) throw fail("The result would be larger than 100 megapixels.", "IMAGE");
    return { s: i.s().resize({ width: i.width * p.factor, kernel: "lanczos3" }).sharpen({ sigma: 0.8 }) };
  }),
  "img-crop": each("_cropped", async (i, p) => {
    if (!p.boxes.length) throw fail("Draw the area to keep.", "EDIT");
    const up = await i.s().png().toBuffer();
    return { s: sharp(up).keepIccProfile().extract(area(i, p.boxes[0])) };
  }),
  "img-rotate": each("_rotated", async (i, p) => {
    let s = sharp(await i.s().png().toBuffer()).keepIccProfile().rotate(p.angle, { background: "#ffffff" });
    if (p.flip === "horizontal") s = s.flop();
    if (p.flip === "vertical") s = s.flip();
    return { s };
  }),
  "img-convert": each("", async (i, p) => ({ s: i.s(), ext: p.format })),
  "img-watermark": each("_watermarked", async (i, p) => {
    const size = Math.max(12, Math.round((i.width * p.size) / 100));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${i.width}" height="${i.height}"><text x="50%" y="${p.place === "bottom" ? "95%" : "50%"}" text-anchor="middle" font-family="Inter, Segoe UI, Arial, sans-serif" font-weight="700" font-size="${size}" fill="${/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : "#ffffff"}" fill-opacity="${p.opacity / 100}" ${p.place === "diagonal" ? `transform="rotate(-30 ${i.width / 2} ${i.height / 2})"` : ""}>${esc(p.text)}</text></svg>`;
    return { s: i.s().composite([{ input: Buffer.from(svg) }]) };
  }),
  "img-enhance": each("_enhanced", async (i, p) => {
    let s = i.s();
    if (p.normalize) s = s.normalise({ lower: 1, upper: 99 });
    s = s.modulate({ brightness: p.brightness / 100, saturation: p.saturation / 100 });
    if (p.sharpen) s = s.sharpen({ sigma: 1.1 });
    if (p.denoise) s = s.median(3);
    return { s };
  }),
  "img-scan": each("_scan", async (i, p) => {
    // Divide by a blurred background estimate to remove shadows, then stretch contrast.
    const g = await i.s().flatten({ background: "#fff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const raw = { raw: { width: g.info.width, height: g.info.height, channels: g.info.channels } };
    const bg = await sharp(g.data, raw).blur(Math.max(12, g.info.width / 40)).raw().toBuffer();
    const out = Buffer.alloc(g.data.length);
    for (let k = 0; k < out.length; k++) {
      const v = Math.min(255, (g.data[k] * 255) / Math.max(1, bg[k]));
      out[k] = p.mode === "bw" ? (v < 205 ? 0 : 255) : Math.max(0, Math.min(255, (v - 60) * 1.35));
    }
    return { s: sharp(out, raw), ext: p.mode === "bw" ? "png" : undefined };
  }),
  "img-blur": each("_blurred", async (i, p) => {
    if (!p.boxes.length) throw fail("Draw at least one area to hide.", "EDIT");
    const up = await i.s().flatten({ background: "#fff" }).png().toBuffer();
    const layers = [];
    for (const b of p.boxes) {
      const a = area(i, b),
        cut = sharp(up).extract(a);
      // Reduce to a few cells first. A plain blur could be partly reversed.
      const input =
        p.style === "black"
          ? await sharp({ create: { width: a.width, height: a.height, channels: 3, background: "#000" } }).png().toBuffer()
          : await sharp(await cut.resize(Math.max(1, Math.min(6, Math.round(a.width / 40))), Math.max(1, Math.min(4, Math.round(a.height / 40))), { fit: "fill" }).png().toBuffer()).resize(a.width, a.height, { fit: "fill", kernel: "cubic" }).png().toBuffer();
      layers.push({ input, left: a.left, top: a.top });
    }
    return { s: sharp(up).composite(layers) };
  }),
  async "img-stitch"({ files, p, ctx }) {
    if (files.length < 2) throw fail("Add at least two images.", "INPUT");
    const v = p.direction === "vertical",
      imgs = [];
    for (const f of files) imgs.push(await open(f));
    const edge = Math.min(4000, Math.max(...imgs.map((i) => (v ? i.width : i.height)))),
      parts = [];
    let at = 0;
    for (const i of imgs) {
      const { data, info } = await i.s().resize(v ? { width: edge } : { height: edge }).png().toBuffer({ resolveWithObject: true });
      parts.push({ input: data, left: v ? 0 : at, top: v ? at : 0 });
      at += (v ? info.height : info.width) + p.gap;
    }
    at -= p.gap;
    if (at * edge > 200e6) throw fail("The combined image is too large.", "IMAGE");
    const s = sharp({ create: { width: v ? edge : at, height: v ? at : edge, channels: 3, background: "#ffffff" } }).composite(parts);
    await ctx.emit(path.parse(files[0]).name + "_stitched", ".png", await s.png({ compressionLevel: 9 }).toBuffer());
    return { summary: files.length + " images combined" };
  },
  "img-passport": each("_passport", async (i, p) => {
    // 35 x 45 mm photos at 300 DPI, laid out on a 4 x 6 inch sheet or A4.
    const [pw, ph] = p.size === "51x51" ? [602, 602] : [413, 531],
      [sw, sh] = p.sheet === "single" ? [pw, ph] : p.sheet === "a4" ? [2480, 3508] : [1800, 1200];
    let src = i.s();
    if (p.boxes.length) src = sharp(await i.s().png().toBuffer()).extract(area(i, p.boxes[0]));
    const photo = await src.flatten({ background: "#fff" }).resize(pw, ph, { fit: "cover", position: p.boxes.length ? "centre" : "north" }).png().toBuffer();
    if (p.sheet === "single") return { s: sharp(photo).withMetadata({ density: 300 }), ext: "jpg" };
    const gap = 24,
      cols = Math.floor((sw - gap) / (pw + gap)),
      rows = Math.floor((sh - gap) / (ph + gap)),
      ox = Math.round((sw - cols * pw - (cols - 1) * gap) / 2),
      oy = Math.round((sh - rows * ph - (rows - 1) * gap) / 2);
    const layers = Array.from({ length: Math.min(p.count, cols * rows) }, (_, k) => ({ input: photo, left: ox + (k % cols) * (pw + gap), top: oy + Math.floor(k / cols) * (ph + gap) }));
    return { s: sharp({ create: { width: sw, height: sh, channels: 3, background: "#fff" } }).composite(layers).withMetadata({ density: 300 }), ext: "jpg" };
  }),
};
module.exports = { ops, open };
