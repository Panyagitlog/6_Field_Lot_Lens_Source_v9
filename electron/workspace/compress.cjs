"use strict";
// Precision Compress. Lossless by default; quality reduction only when the caller passes an approved lossy mode.
// A result is accepted only after verification. No gain means the original is kept and reported.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const { detect } = require("./detect.cjs");
const { optimiseJpeg } = require("./jpeg.cjs");
const { decodeBmp } = require("./bmp.cjs");
const E = require("./engines.cjs");
const U = require("./pdfutil.cjs");
const { sha256 } = require("./vault.cjs");
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
const sharp = (...a) => {
  const s = require("sharp");
  s.cache(false);
  return s(...a);
};
const MEMORY_LIMIT = 600 * 1048576;
const EXT = { jpeg: ".jpg", gzip: ".gz", zstd: ".zst", text: ".txt" };
const LADDER = [
  [2600, 85], [2200, 80], [1900, 74], [1600, 68], [1400, 62], [1200, 56], [1000, 50], [850, 44], [700, 38], [560, 32], [440, 26],
];
const PRESET = { balanced: [2000, 78], maximum: [1200, 52] };
const check = (name, ok, detail) => ({ name, ok: !!ok, detail: detail || "" });

async function pixelsEqual(a, b) {
  const read = (x) => sharp(x, { limitInputPixels: 300e6 }).raw({ depth: "ushort" }).toBuffer({ resolveWithObject: true });
  const [p, q] = [await read(a), await read(b)];
  return p.info.width === q.info.width && p.info.height === q.info.height && p.info.channels === q.info.channels && p.data.equals(q.data);
}
async function imageChecks(a, b) {
  const [m, n] = [await sharp(a).metadata(), await sharp(b).metadata()];
  const same = (x, y) => (!x && !y) || (x && y && Buffer.from(x).equals(Buffer.from(y)));
  return [
    check("Dimensions", m.width === n.width && m.height === n.height, n.width + " × " + n.height),
    check("Decoded pixels", await pixelsEqual(a, b), "Every pixel matches"),
    check("Transparency", m.hasAlpha === n.hasAlpha),
    check("Colour profile and EXIF", same(m.icc, n.icc) && same(m.exif, n.exif)),
  ];
}
async function pdfFacts(bytes) {
  const doc = await U.load(bytes);
  let annots = 0,
    links = 0;
  for (const p of doc.getPages()) {
    const a = p.node.Annots();
    for (let i = 0; i < (a?.size() || 0); i++) {
      annots++;
      if (doc.context.lookup(a.get(i))?.get?.(U.N("Subtype")) === U.N("Link")) links++;
    }
  }
  let fields = [];
  try {
    if (doc.catalog.getAcroForm())
      fields = doc.getForm().getFields().map((f) => f.getName() + "=" + (f.acroField.dict.get(U.N("V"))?.toString() ?? ""));
  } catch {
    fields = ["unreadable"];
  }
  return { annots, links, fields: fields.join("|"), outline: doc.catalog.has(U.N("Outlines")), files: doc.catalog.has(U.N("Names")) };
}
async function pdfChecks(a, b, { exact, pages: cap = 40, ctx }) {
  const A = await E.openPdf(a),
    B = await E.openPdf(b),
    out = [];
  try {
    out.push(check("Page count", A.numPages === B.numPages, B.numPages + " pages"));
    if (A.numPages !== B.numPages) return out;
    let text = true,
      size = true;
    for (let n = 1; n <= A.numPages; n++) {
      const [p, q] = [await A.getPage(n), await B.getPage(n)];
      if (p.view.join() !== q.view.join() || p.rotate !== q.rotate) size = false;
      const t = async (x) => (await x.getTextContent()).items.map((i) => i.str + "@" + i.transform.map((v) => v.toFixed(2))).join("\n");
      if ((await t(p)) !== (await t(q))) text = false;
      p.cleanup();
      q.cleanup();
    }
    out.push(check("Page size", size), check("Text and positions", text, "All pages"));
    const [x, y] = [await pdfFacts(a), await pdfFacts(b)];
    out.push(check("Annotations, links and bookmarks", x.annots === y.annots && x.links === y.links && x.outline === y.outline && x.files === y.files), check("Form fields and values", x.fields === y.fields));
    if (exact) {
      const list = Array.from({ length: Math.min(cap, A.numPages) }, (_, i) => (A.numPages <= cap ? i + 1 : 1 + Math.round((i * (A.numPages - 1)) / (cap - 1))));
      let same = true;
      for (const n of list) {
        if (ctx?.stopped()) throw E.fail("Cancelled", "CANCELLED");
        const [p, q] = [await E.renderPage(A, n, { scale: 1.25 }), await E.renderPage(B, n, { scale: 1.25 })];
        if (!Buffer.from(p.canvas.data()).equals(Buffer.from(q.canvas.data()))) same = false;
        if (!same) break;
      }
      out.push(check("Rendered appearance", same, list.length === A.numPages ? "All pages match" : list.length + " of " + A.numPages + " pages sampled"));
    }
    return out;
  } finally {
    await A.destroy();
    await B.destroy();
  }
}
/**
 * Fonts made smaller: Ghostscript keeps only the characters the document uses (Word often embeds whole fonts).
 * Images are passed through unchanged; the quality ladder handles them. Signed files are never rewritten.
 * Accepted only when page count and size, the text, annotations, links, form fields, real bookmarks and the
 * rendered pages match. Ghostscript may join two runs of text into one, so text is compared without run breaks.
 */
async function subsetFonts(src, stage, ctx) {
  try {
    if (U.isSigned(await U.load(src))) return null;
  } catch {
    return null;
  }
  const dir = await fsp.mkdtemp(path.join(stage, "fonts-")),
    inFile = path.join(dir, "in.pdf"),
    outFile = path.join(dir, "out.pdf");
  try {
    await fsp.writeFile(inFile, src);
    ctx.stage("Making embedded fonts smaller");
    await E.exec("gs", ["-sDEVICE=pdfwrite", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-dQUIET", "-dCompatibilityLevel=1.7", "-dSubsetFonts=true", "-dEmbedAllFonts=true", "-dCompressFonts=true", "-dDetectDuplicateImages=true", "-dAutoRotatePages=/None", "-dPassThroughJPEGImages=true", "-dPassThroughJPXImages=true", "-dDownsampleColorImages=false", "-dDownsampleGrayImages=false", "-dDownsampleMonoImages=false", "-dAutoFilterColorImages=false", "-dColorImageFilter=/FlateEncode", "-dAutoFilterGrayImages=false", "-dGrayImageFilter=/FlateEncode", "-sOutputFile=" + outFile, inFile], { timeout: 300000 });
    const bytes = (await recompress(await fsp.readFile(outFile))).bytes;
    if (!bytes || bytes.length >= src.length * 0.95) return null;
    const checks = await fontChecks(src, bytes, ctx);
    return checks.every((x) => x.ok) ? { bytes, checks } : null;
  } catch {
    return null; // Ghostscript is optional: without it the quality ladder runs on the original.
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
async function fontChecks(a, b, ctx) {
  const A = await E.openPdf(a),
    B = await E.openPdf(b),
    out = [];
  try {
    out.push(check("Page count", A.numPages === B.numPages, B.numPages + " pages"));
    if (A.numPages !== B.numPages) return out;
    let text = true,
      size = true,
      look = true;
    const words = async (x) => (await x.getTextContent()).items.map((i) => i.str).join("").replace(/\s+/g, "");
    for (let n = 1; n <= A.numPages; n++) {
      if (ctx?.stopped()) throw E.fail("Cancelled", "CANCELLED");
      const [p, q] = [await A.getPage(n), await B.getPage(n)];
      if (p.view.join() !== q.view.join() || p.rotate !== q.rotate) size = false;
      if ((await words(p)) !== (await words(q))) text = false;
      p.cleanup();
      q.cleanup();
      if (n <= 40 && look) {
        // Same glyph shapes: only anti-aliasing at the edges may differ.
        const [x, y] = [await E.renderPage(A, n, { scale: 1.25 }), await E.renderPage(B, n, { scale: 1.25 })];
        const d1 = x.canvas.data(), d2 = y.canvas.data();
        if (d1.length !== d2.length) look = false;
        else {
          let off = 0;
          for (let i = 0; i < d1.length; i += 4) if (Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]) > 96) off++;
          if (off > (d1.length / 4) * 0.002) look = false;
        }
      }
    }
    const [x, y] = [await pdfFacts(a), await pdfFacts(b)];
    const marks = async (bytes) => { const d = await U.load(bytes), o = d.context.lookup(d.catalog.get(U.N("Outlines"))); return !!o?.get?.(U.N("First")); };
    out.push(check("Page size", size), check("Text", text, "All pages"), check("Rendered appearance", look, Math.min(40, A.numPages) + " pages compared"),
      check("Annotations, links and bookmarks", x.annots === y.annots && x.links === y.links && x.files === y.files && (await marks(a)) === (await marks(b))), check("Form fields and values", x.fields === y.fields));
    return out;
  } finally {
    await A.destroy();
    await B.destroy();
  }
}
const recompress = (bytes) => E.qpdf({ "in.pdf": bytes }, ["@in.pdf", "--object-streams=generate", "--recompress-flate", "--compression-level=9", "@out.pdf"]);

async function losslessPdf(src) {
  const doc = await U.load(src);
  if (U.isSigned(doc)) return { skip: "Digitally signed. Any change would invalidate the signature." };
  let touched = U.dedupe(doc),
    jpegs = 0;
  for (const [ref, o] of [...U.images(doc)]) {
    if (U.name(doc.context, o.dict.get(U.N("Filter"))) !== "DCTDecode") continue;
    let better = null;
    try {
      better = optimiseJpeg(Buffer.from(o.contents));
    } catch {
      /* Unusual JPEG: keep it as is. */
    }
    if (!better || !(await pixelsEqual(Buffer.from(o.contents), better).catch(() => false))) continue;
    o.dict.set(U.N("Length"), U.PDFNumber.of(better.length));
    doc.context.assign(ref, U.PDFRawStream.of(o.dict, better));
    jpegs++;
  }
  const plain = (await recompress(src)).bytes;
  let best = plain,
    method = "Structure and stream optimisation";
  if (touched || jpegs) {
    const b = (await recompress(await U.save(doc))).bytes;
    if (b.length < best.length) {
      best = b;
      method = [touched && touched + " repeated objects merged", jpegs && jpegs + " JPEG images re-coded losslessly", "streams optimised"].filter(Boolean).join(", ");
    }
  }
  return { bytes: best, method, fallback: plain };
}
async function lossyPdf(src, [maxDim, quality]) {
  const doc = await U.load(src);
  if (U.isSigned(doc)) return { skip: "Digitally signed. Any change would invalidate the signature." };
  U.dedupe(doc);
  let n = 0;
  for (const [ref, o] of [...U.images(doc)]) {
    if (o.contents.length < 4000) continue;
    const img = U.decodeImage(doc, o);
    if (!img) continue;
    try {
      let s = sharp(img.input, img.raw ? { raw: img.raw } : {});
      const w = img.width,
        h = img.height,
        k = Math.min(1, maxDim / Math.max(w, h));
      if (k < 1) s = s.resize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), { fit: "fill" });
      s = img.channels === 1 ? s.toColourspace("b-w") : s.toColourspace("srgb");
      const { data, info } = await s.jpeg({ quality, mozjpeg: true, progressive: false }).toBuffer({ resolveWithObject: true });
      if (data.length >= o.contents.length || info.channels !== img.channels) continue;
      const d = o.dict;
      d.set(U.N("Width"), U.PDFNumber.of(info.width));
      d.set(U.N("Height"), U.PDFNumber.of(info.height));
      d.set(U.N("BitsPerComponent"), U.PDFNumber.of(8));
      d.set(U.N("Filter"), U.N("DCTDecode"));
      d.set(U.N("Length"), U.PDFNumber.of(data.length));
      d.delete(U.N("DecodeParms"));
      doc.context.assign(ref, U.PDFRawStream.of(d, data));
      n++;
    } catch {
      /* Unsupported image: leave it unchanged. */
    }
  }
  return { bytes: (await recompress(await U.save(doc))).bytes, method: n + " images reduced to " + maxDim + " px, quality " + quality, changed: n };
}
async function losslessImage(src, kind) {
  if (kind === "jpeg") {
    const b = optimiseJpeg(src);
    return b ? { bytes: b, method: "Lossless Huffman optimisation" } : { none: "Already optimally encoded (progressive or optimised JPEG)." };
  }
  if (kind === "png") return { bytes: await E.oxipng(src, src.length > 6e6 ? 2 : 4), method: "Lossless PNG optimisation" };
  const m = await sharp(src, { pages: -1 }).metadata().catch(() => null);
  if (kind === "bmp") {
    const img = decodeBmp(src);
    if (!img) return { none: "This BMP variant is not supported. Use archive mode to pack it exactly." };
    const png = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: img.channels }, limitInputPixels: 300e6 }).png({ compressionLevel: 9 }).toBuffer();
    const bytes = await E.oxipng(png, 3);
    let back = sharp(bytes, { limitInputPixels: 300e6 }).toColourspace("srgb");
    back = await (img.channels === 3 ? back.removeAlpha() : back.ensureAlpha()).raw().toBuffer({ resolveWithObject: true });
    return { bytes, method: "Converted BMP to lossless PNG", ext: ".png", checks: [check("Dimensions", back.info.width === img.width && back.info.height === img.height), check("Decoded pixels", back.data.equals(img.data), "Every pixel matches")] };
  }
  if (kind === "tiff" && m && (m.pages || 1) === 1 && m.depth === "uchar" && ["srgb", "b-w"].includes(m.space))
    return { bytes: await sharp(src).keepMetadata().tiff({ compression: "deflate", predictor: "horizontal", bitdepth: 8, xres: (m.density || 72) / 25.4, yres: (m.density || 72) / 25.4 }).toBuffer(), method: "Lossless Deflate TIFF" };
  if (kind === "webp" && src.includes("VP8L") && (m?.pages || 1) === 1) return { bytes: await sharp(src).keepMetadata().webp({ lossless: true, effort: 6, exact: true }).toBuffer(), method: "Lossless WebP optimisation" };
  return { none: "No lossless optimiser can improve this image format variant. Use archive mode to pack it exactly." };
}
async function lossyImage(src, kind, [maxDim, quality]) {
  let s = sharp(src, { limitInputPixels: 300e6 }).keepIccProfile().rotate();
  const m = await sharp(src).metadata();
  if (Math.max(m.width, m.height) > maxDim) s = s.resize(maxDim, maxDim, { fit: "inside" });
  if (kind === "jpeg") s = s.jpeg({ quality, mozjpeg: true });
  else if (kind === "png") s = s.png({ palette: true, quality, effort: 8, compressionLevel: 9 });
  else if (kind === "webp") s = s.webp({ quality, effort: 5 });
  else if (kind === "tiff") s = s.tiff({ compression: "jpeg", quality });
  else return { none: "Quality reduction is not available for this format." };
  return { bytes: await s.toBuffer(), method: "Quality " + quality + ", up to " + maxDim + " px" };
}
// ZIP containers: every entry is unpacked, optionally optimised, re-deflated at the highest level and verified.
async function zipContainer(src, { media, lossy } = {}) {
  const JSZip = require("jszip");
  const { zipSize } = module.exports;
  if (zipSize(src) > MEMORY_LIMIT) return { none: "The unpacked content is too large for safe in-memory optimisation." };
  const zip = await JSZip.loadAsync(src, { createFolders: false }).catch((e) => {
    throw /encrypted/i.test(e.message) ? E.fail("This archive is password-protected.", "PASSWORD") : E.fail("The archive is damaged.", "ARCHIVE_INVALID");
  });
  const names = Object.keys(zip.files);
  if (media && names.some((n) => /^_xmlsignatures\/|META-INF\/documentsignatures\.xml/i.test(n))) return { skip: "Digitally signed. Any change would invalidate the signature." };
  const out = new JSZip(),
    sums = new Map();
  let images = 0;
  for (const n of names) {
    const f = zip.files[n];
    const opts = { date: f.date, comment: f.comment, unixPermissions: f.unixPermissions, dosPermissions: f.dosPermissions, createFolders: false };
    if (f.dir) {
      out.file(n, null, { ...opts, dir: true });
      continue;
    }
    let b = await f.async("nodebuffer");
    const original = b;
    const ext = path.extname(n).toLowerCase();
    if (media && /(^|\/)(media|Pictures)\//.test(n) && [".png", ".jpg", ".jpeg"].includes(ext)) {
      const kind = ext === ".png" ? "png" : "jpeg";
      try {
        const r = lossy ? await lossyImage(b, kind, lossy) : await losslessImage(b, kind);
        if (r.bytes && r.bytes.length < b.length && (lossy || (await pixelsEqual(b, r.bytes)))) {
          b = r.bytes;
          images++;
        }
      } catch {
        /* Keep the embedded image unchanged. */
      }
    }
    sums.set(n, { now: hash(b), same: b === original });
    out.file(n, b, { ...opts, binary: true, compression: n === "mimetype" ? "STORE" : "DEFLATE" });
  }
  const bytes = await out.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 }, platform: "DOS", comment: zip.comment || undefined });
  const back = await JSZip.loadAsync(bytes, { checkCRC32: true });
  let ok = Object.keys(back.files).join("\n") === names.join("\n");
  for (const [n, s] of sums) if (hash(await back.files[n].async("nodebuffer")) !== s.now) ok = false;
  const exact = [...sums.values()].filter((s) => s.same).length;
  const checks = [check("Archive integrity", ok, names.length + " entries"), check("Content SHA-256", ok, exact + " of " + sums.size + " files byte-identical" + (images ? "; " + images + " images " + (lossy ? "reduced" : "pixel-verified") : ""))];
  if (media) checks.push(check("Document structure", names.some((n) => n === "[Content_Types].xml" || n === "mimetype"), "Text, formulas, macros and formatting parts unchanged"));
  return { bytes, method: images ? images + " embedded images optimised, container re-deflated" : "Container re-deflated at maximum level", checks };
}
function zipSize(b) {
  let total = 0;
  for (let p = b.lastIndexOf("PK\u0005\u0006", undefined, "latin1"), at = p >= 0 ? b.readUInt32LE(p + 16) : -1; at >= 0 && at + 46 <= b.length && b.readUInt32LE(at) === 0x02014b50; ) {
    total += b.readUInt32LE(at + 24);
    at += 46 + b.readUInt16LE(at + 28) + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return total;
}
async function hashes(dir, base = dir, out = new Map()) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) await hashes(f, base, out);
    else if (e.isFile()) out.set(path.relative(base, f).split(path.sep).join("/").normalize("NFC"), await sha256(f));
  }
  return out;
}
/** Pack files or folders and prove that extraction returns every byte. */
async function archive(items, format, stage, base) {
  const src = await fsp.mkdtemp(path.join(stage, "pack-")),
    back = await fsp.mkdtemp(path.join(stage, "back-")),
    out = await fsp.mkdtemp(path.join(stage, "arc-"));
  try {
    const used = new Set();
    for (const f of items) {
      const p = path.parse(f);
      let n = p.base;
      for (let i = 2; used.has(n.toLowerCase()); i++) n = p.name + " (" + i + ")" + p.ext;
      used.add(n.toLowerCase());
      await fsp.cp(f, path.join(src, n), { recursive: true, dereference: false, filter: (x) => !fs.lstatSync(x).isSymbolicLink() });
    }
    const want = await hashes(src);
    const file = path.join(out, base + "." + format);
    const args = format === "zip" ? ["-tzip", "-mx=9", "-mcu=on"] : ["-t7z", "-mx=9", "-ms=on"];
    if (format === "tar.zst") {
      await E.sevenZip(["a", "-ttar", "/out/a.tar", "/src/*", "-r"], { src, out });
      await new Promise((resolve, reject) => {
        const w = fs.createReadStream(path.join(out, "a.tar")).pipe(zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } })).pipe(fs.createWriteStream(file));
        w.on("finish", resolve);
        w.on("error", reject);
      });
      await fsp.rm(path.join(out, "a.tar"));
      await new Promise((resolve, reject) => {
        const w = fs.createReadStream(file).pipe(zlib.createZstdDecompress()).on("error", reject).pipe(fs.createWriteStream(path.join(out, "b.tar")));
        w.on("finish", resolve);
        w.on("error", reject);
      });
      await E.sevenZip(["x", "-y", "-o/back", "/out/b.tar"], { back, out });
      await fsp.rm(path.join(out, "b.tar"));
    } else {
      await E.sevenZip(["a", ...args, "/out/" + path.basename(file), "/src/*", "-r"], { src, out });
      await E.sevenZip(["x", "-y", "-o/back", "/out/" + path.basename(file)], { back, out });
    }
    const got = await hashes(back);
    const ok = want.size === got.size && [...want].every(([k, v]) => got.get(k) === v);
    const st = await fsp.stat(file),
      final = path.join(stage, crypto.randomUUID());
    await fsp.rename(file, final);
    return { file: final, size: st.size, ext: "." + format, method: { "7z": "7-Zip LZMA2", zip: "ZIP Deflate", "tar.zst": "Zstandard level 19" }[format], checks: [check("Archive integrity", true), check("Extracted SHA-256", ok, want.size + " files match exactly")] };
  } finally {
    for (const d of [src, back, out]) await fsp.rm(d, { recursive: true, force: true });
  }
}
async function repackArchive(file, kind, stage) {
  if (kind === "zip") {
    if ((await fsp.stat(file)).size > MEMORY_LIMIT) return { none: "This ZIP is too large for in-place optimisation. Use archive mode." };
    return zipContainer(await fsp.readFile(file));
  }
  const data = await fsp.mkdtemp(path.join(stage, "in-"));
  try {
    const parsed = path.parse(file),
      inDir = parsed.dir;
    if (kind === "zstd") {
      const inner = path.join(data, parsed.name || "content");
      await new Promise((ok, no) => fs.createReadStream(file).pipe(zlib.createZstdDecompress()).on("error", no).pipe(fs.createWriteStream(inner)).on("finish", ok).on("error", no));
    } else await E.sevenZip(["x", "-y", "-p-", "-o/data", "/in/" + parsed.base], { in: inDir, data });
    if (kind === "gzip") {
      const inner = path.join(data, (await fsp.readdir(data))[0]);
      const raw = await fsp.readFile(inner),
        gz = zlib.gzipSync(raw, { level: 9, memLevel: 9 });
      return { bytes: gz, method: "Gzip at maximum level", checks: [check("Extracted SHA-256", hash(zlib.gunzipSync(gz)) === hash(raw))] };
    }
    const items = (await fsp.readdir(data)).map((n) => path.join(data, n));
    if (!items.length) throw E.fail("The archive is empty.", "ARCHIVE_INVALID");
    return await archive(items, "7z", stage, parsed.name);
  } finally {
    await fsp.rm(data, { recursive: true, force: true });
  }
}
async function probe(file) {
  return JSON.parse(await E.exec("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file]));
}
async function sampleHash(file, map = "0:a") {
  return (await E.exec("ffmpeg", ["-v", "error", "-i", file, "-map", map, "-c:a", "pcm_s32le", "-f", "md5", "-"])).trim();
}
async function mediaLossless(file, kind, stage) {
  if (kind !== "wav") return { none: "This media is already compressed. Only a quality reduction can make it smaller." };
  if (!E.capabilities().ffmpeg) return { none: "Install FFmpeg for lossless WAV to FLAC conversion, or use archive mode." };
  const out = path.join(stage, crypto.randomUUID() + ".flac");
  await E.exec("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a", "-c:a", "flac", "-compression_level", "12", "-map_metadata", "0", out]);
  const [a, b] = [await sampleHash(file), await sampleHash(out)];
  return { file: out, size: (await fsp.stat(out)).size, ext: ".flac", method: "Lossless FLAC", checks: [check("Decoded samples", a === b, "Sample hash matches")] };
}
async function mediaLossy(file, kind, stage, { target, level, scale }) {
  if (!E.capabilities().ffmpeg) throw E.fail("Install FFmpeg to reduce audio or video.", "DEPENDENCY_MISSING");
  const info = await probe(file),
    duration = Number(info.format.duration),
    video = info.streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1),
    audio = info.streams.some((s) => s.codec_type === "audio");
  if (!(duration > 0)) throw E.fail("The media duration could not be read.", "MEDIA_INVALID");
  const total = target ? ((target * 8) / duration) * 0.97 * (scale || 1) : 0;
  const ext = video ? ".mp4" : kind === "ogg" ? ".ogg" : kind === "aac" ? ".m4a" : ".mp3";
  const out = path.join(stage, crypto.randomUUID() + ext);
  let method;
  if (video) {
    const a = audio ? Math.min(96000, Math.max(32000, total * 0.15 || 96000)) : 0,
      v = Math.floor(total - a);
    if (target && v < 60000) return { none: "The target is too small for this video length." };
    const height = target ? (v < 300000 ? 360 : v < 900000 ? 540 : v < 2500000 ? 720 : 1080) : level === "maximum" ? 540 : 1080;
    const common = ["-map", "0:v:0", ...(audio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", String(Math.floor(a))] : []), "-c:v", "libx264", "-preset", "medium", "-pix_fmt", "yuv420p", "-vf", "scale=-2:'min(" + height + ",trunc(ih/2)*2)'"];
    if (target) {
      const log = path.join(stage, crypto.randomUUID());
      await E.exec("ffmpeg", ["-y", "-v", "error", "-i", file, ...common, "-b:v", String(v), "-pass", "1", "-passlogfile", log, "-f", "null", "-"], { timeout: 3600000 });
      await E.exec("ffmpeg", ["-y", "-v", "error", "-i", file, ...common, "-b:v", String(v), "-pass", "2", "-passlogfile", log, "-movflags", "+faststart", out], { timeout: 3600000 });
    } else await E.exec("ffmpeg", ["-y", "-v", "error", "-i", file, ...common, "-crf", level === "maximum" ? "30" : "24", "-movflags", "+faststart", out], { timeout: 3600000 });
    method = "H.264, up to " + height + "p";
  } else {
    const rate = Math.floor(target ? Math.min(320000, total) : level === "maximum" ? 64000 : 128000);
    if (rate < 16000) return { none: "The target is too small for this audio length." };
    await E.exec("ffmpeg", ["-y", "-v", "error", "-i", file, "-map", "0:a:0", "-b:a", String(rate), out], { timeout: 3600000 });
    method = Math.round(rate / 1000) + " kbit/s audio";
  }
  const bytes = (await fsp.stat(out)).size;
  if (target && bytes > target && (scale || 1) > 0.3) {
    // Encoder overshoot: aim lower and try again.
    await fsp.rm(out);
    return mediaLossy(file, kind, stage, { target, level, scale: (scale || 1) * Math.min(0.9, (target / bytes) * 0.95) });
  }
  const after = await probe(out);
  const d = Math.abs(Number(after.format.duration) - duration);
  return { file: out, size: bytes, ext, method, checks: [check("Duration", d < 0.5, duration.toFixed(1) + " s"), check("Streams", after.streams.some((s) => s.codec_type === (video ? "video" : "audio")))] };
}
const size = (r) => (r?.bytes ? r.bytes.length : r?.size ?? Infinity);

async function lossless(file, src, type, stage, ctx) {
  let r;
  if (type.family === "pdf") {
    r = await losslessPdf(src);
    if (r.bytes && r.bytes.length < src.length) {
      r.checks = await pdfChecks(src, r.bytes, { exact: true, ctx });
      if (r.checks.some((c) => !c.ok) && r.fallback !== r.bytes && r.fallback.length < src.length) {
        r = { bytes: r.fallback, method: "Structure and stream optimisation" };
        r.checks = await pdfChecks(src, r.bytes, { exact: true, ctx });
      }
    }
  } else if (type.family === "image") {
    r = await losslessImage(src, type.kind);
    if (r.bytes && r.bytes.length < src.length) r.checks ??= await imageChecks(src, r.bytes);
  } else if (type.family === "office") r = await zipContainer(src, { media: true });
  else if (type.family === "archive") r = await repackArchive(file, type.kind, stage);
  else if (type.family === "audio" || type.family === "video") r = await mediaLossless(file, type.kind, stage);
  else r = { none: "Plain files are packed exactly in archive mode." };
  return r;
}
async function reduce(file, src, type, stage, { target, level, custom, ctx }) {
  if (type.family === "audio" || type.family === "video") return mediaLossy(file, type.kind, stage, { target, level });
  // PDF: first make the fonts smaller; the images are then reduced in that verified copy.
  const fonts = type.family === "pdf" && (!target || src.length > target) ? await subsetFonts(src, stage, ctx) : null;
  const input = fonts ? fonts.bytes : src;
  if (fonts && target && fonts.bytes.length <= target) return { bytes: fonts.bytes, checks: fonts.checks, method: "Embedded fonts reduced to the characters used; images unchanged" };
  const attempt = async (step) => {
    if (ctx.stopped()) throw E.fail("Cancelled", "CANCELLED");
    ctx.stage("Trying quality " + step[1] + " at " + step[0] + " px");
    if (type.family === "pdf") return lossyPdf(input, step);
    if (type.family === "image") return lossyImage(src, type.kind, step);
    if (type.family === "office") return zipContainer(src, { media: true, lossy: step });
    return { none: "Quality reduction does not apply to this file type." };
  };
  let r;
  if (!target) r = await attempt(custom || PRESET[level]);
  else {
    // Sizes fall along the ladder, so search for the highest quality that fits.
    let lo = 0,
      hi = LADDER.length - 1,
      smallest = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1,
        x = await attempt(LADDER[mid]);
      if (!x.bytes) return x;
      if (!smallest || x.bytes.length < smallest.bytes.length) smallest = x;
      if (x.bytes.length <= target) {
        r = x;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    r ??= smallest;
  }
  if (r.bytes && type.family === "pdf") {
    r.checks = [...(fonts?.checks || []), ...(await pdfChecks(input, r.bytes, { exact: false }))];
    if (fonts) r.method = "Embedded fonts reduced to the characters used; " + r.method;
  } else if (fonts) r = { bytes: fonts.bytes, checks: fonts.checks, method: "Embedded fonts reduced to the characters used" };
  if (r.bytes && type.family === "image") {
    const m = await sharp(r.bytes).metadata();
    r.checks = [check("Readable output", m.width > 0, m.width + " × " + m.height)];
  }
  return r;
}
/** Compress one file. Returns a report row; the caller commits r.output. */
async function compressFile(file, o, ctx) {
  const started = Date.now(),
    st = await fsp.stat(file);
  const row = { file, name: path.basename(file), before: st.size, after: st.size, status: "", method: "", lossy: false, note: "", checks: [], ms: 0 };
  const done = (status, note, extra) => Object.assign(row, { status, note: note || row.note, ms: Date.now() - started }, extra);
  if (!st.size) return done("skipped", "The file is empty.");
  const type = await detect(file);
  row.kind = type.kind;
  const media = ["audio", "video"].includes(type.family);
  if (st.size > MEMORY_LIMIT && !media && type.family !== "archive") return done("skipped", "Files over 600 MB can only be packed in archive mode.");
  const src = media || type.family === "archive" ? null : await fsp.readFile(file);
  const target = o.target || 0,
    approved = o.approveLossy === true && o.mode !== "lossless";
  if (target && st.size <= target) return done("target-met", "Already within the target. The original is unchanged.");
  let best = null;
  ctx.stage("Lossless optimisation");
  if (o.mode === "lossless" || o.mode === "target") {
    const r = await lossless(file, src, type, ctx.stageDir, ctx);
    if (r.skip) return done("skipped", r.skip);
    if (r.none) row.note = r.none;
    if (size(r) < st.size) {
      row.checks = r.checks || [];
      if (row.checks.length && row.checks.every((c) => c.ok)) best = r;
      else return done("rejected", "The optimised file failed verification, so the original is kept.");
    }
  }
  const reached = () => best && (!target || size(best) <= target);
  if (approved && !(o.mode === "target" && reached())) {
    ctx.stage("Reducing quality with your approval");
    const r = await reduce(file, src, type, ctx.stageDir, { target, level: o.mode, custom: o.mode === "custom" ? [o.maxDim || 2000, o.quality || 75] : null, ctx });
    if (r.skip) return done("skipped", r.skip);
    if (size(r) < size(best) && size(r) < st.size && r.checks?.every((c) => c.ok)) {
      best = r;
      row.lossy = true;
      row.checks = r.checks;
    } else if (r.none) row.note = r.none;
  }
  if (!best) return done(target ? "target-missed" : "no-gain", target ? "Lossless optimisation could not make this file smaller. " + (approved ? row.note || "Quality reduction did not help either." : "Reaching the target needs a quality reduction, which you have not approved.") : row.note || "No improvement was possible. The original is kept.");
  Object.assign(row, { after: size(best), method: best.method, output: best, ext: best.ext || EXT[type.kind] && path.extname(file) || path.extname(file) || EXT[type.kind] || "" });
  if (target && row.after > target)
    return done("target-missed", (row.lossy ? "This is the smallest verified result. The target is below what this content allows." : "This is the smallest verified lossless result. The target needs a quality reduction."));
  return done(target ? "target-met" : "optimised", row.lossy ? "Quality was reduced with your approval." : "Verified lossless.");
}
module.exports = { compressFile, archive, losslessPdf, pdfChecks, imageChecks, pixelsEqual, zipContainer, zipSize, check, sharp, hashes };
