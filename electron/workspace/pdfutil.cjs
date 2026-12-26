"use strict";
// Shared low-level PDF helpers built on pdf-lib objects.
const crypto = require("node:crypto");
const lib = require("pdf-lib");
const { PDFDocument, PDFName, PDFRawStream, PDFRef, PDFDict, PDFArray, PDFNumber, PDFString, PDFHexString } = lib;
const { fail } = require("./engines.cjs");
const N = (s) => PDFName.of(s);
async function load(bytes) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  } catch (e) {
    if (/encrypted/i.test(e.message)) throw fail("This PDF is password-protected. Unlock it first.", "PASSWORD");
    throw fail("The PDF is damaged or not a valid PDF.", "PDF_INVALID");
  }
}
const save = async (doc) => Buffer.from(await doc.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false }));
function isSigned(doc) {
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict)) continue;
    if (o.has(N("ByteRange")) && o.has(N("Contents"))) return true;
    if (o.get(N("FT")) === N("Sig") && o.has(N("V"))) return true;
  }
  return false;
}
const name = (ctx, v) => {
  const o = ctx.lookup(v);
  return o instanceof PDFName ? o.asString().slice(1) : o instanceof PDFArray && o.size() === 1 ? name(ctx, o.get(0)) : o instanceof PDFArray ? "multiple" : "";
};
const number = (ctx, v) => {
  const o = ctx.lookup(v);
  return o instanceof PDFNumber ? o.asNumber() : null;
};
function* images(doc) {
  for (const [ref, o] of doc.context.enumerateIndirectObjects())
    if (o instanceof PDFRawStream && o.dict.get(N("Subtype")) === N("Image")) yield [ref, o];
}
/** Merge byte-identical images, fonts and profiles. Common in merged letters that repeat a letterhead. */
function dedupe(doc) {
  const ctx = doc.context;
  let removed = 0;
  for (let pass = 0; pass < 3; pass++) {
    const seen = new Map(),
      map = new Map();
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      if (!(o instanceof PDFRawStream) || o.contents.length < 200) continue;
      const sub = o.dict.get(N("Subtype"));
      if (sub !== N("Image") && !o.dict.has(N("Length1")) && !o.dict.has(N("N")) && sub !== N("Type1C") && sub !== N("CIDFontType0C") && sub !== N("OpenType")) continue;
      if (o.dict.get(N("Type")) === N("ObjStm")) continue;
      const k = crypto.createHash("sha256").update(o.dict.toString()).update(o.contents).digest("hex");
      if (seen.has(k)) map.set(ref.toString(), seen.get(k));
      else seen.set(k, ref);
    }
    if (!map.size) break;
    const swap = (v) => (v instanceof PDFRef ? map.get(v.toString()) : null);
    const visit = (o) => {
      if (o instanceof PDFRawStream || o?.dict instanceof PDFDict) o = o.dict;
      if (o instanceof PDFDict)
        for (const [k, v] of o.entries()) {
          const s = swap(v);
          s ? o.set(k, s) : visit(v);
        }
      else if (o instanceof PDFArray)
        for (let i = 0; i < o.size(); i++) {
          const v = o.get(i),
            s = swap(v);
          s ? o.set(i, s) : visit(v);
        }
    };
    for (const [, o] of ctx.enumerateIndirectObjects()) visit(o);
    for (const [ref] of ctx.enumerateIndirectObjects()) if (map.has(ref.toString())) ctx.delete(ref);
    removed += map.size;
  }
  return removed;
}
function unpredict(data, colors, bits, columns) {
  const bpp = Math.max(1, (colors * bits) >> 3),
    row = Math.ceil((colors * bits * columns) / 8),
    rows = Math.floor(data.length / (row + 1)),
    out = Buffer.alloc(rows * row);
  for (let y = 0; y < rows; y++) {
    const t = data[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const v = data[y * (row + 1) + 1 + x],
        a = x >= bpp ? out[y * row + x - bpp] : 0,
        b = y ? out[(y - 1) * row + x] : 0,
        c = y && x >= bpp ? out[(y - 1) * row + x - bpp] : 0;
      let p = 0;
      if (t === 1) p = a;
      else if (t === 2) p = b;
      else if (t === 3) p = (a + b) >> 1;
      else if (t === 4) {
        const q = a + b - c,
          pa = Math.abs(q - a),
          pb = Math.abs(q - b),
          pc = Math.abs(q - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * row + x] = v + p;
    }
  }
  return out;
}
/** Decode a supported image XObject to something sharp can read, or null. */
function decodeImage(doc, o) {
  const ctx = doc.context,
    d = o.dict,
    width = number(ctx, d.get(N("Width"))),
    height = number(ctx, d.get(N("Height")));
  if (!width || !height || d.has(N("Mask")) || d.has(N("Decode")) || ctx.lookup(d.get(N("ImageMask")))?.toString() === "true") return null;
  const filter = name(ctx, d.get(N("Filter")));
  let cs = ctx.lookup(d.get(N("ColorSpace"))),
    channels = 0;
  if (cs instanceof PDFName) channels = { "/DeviceRGB": 3, "/DeviceGray": 1 }[cs.asString()] || 0;
  else if (cs instanceof PDFArray && name(ctx, cs.get(0)) === "ICCBased") channels = number(ctx, ctx.lookup(cs.get(1))?.dict?.get(N("N"))) || 0;
  else if (cs instanceof PDFArray && name(ctx, cs.get(0)) === "CalRGB") channels = 3;
  if (channels !== 1 && channels !== 3) return null;
  if (filter === "DCTDecode") return { input: Buffer.from(o.contents), width, height, channels, jpeg: true };
  if (filter !== "FlateDecode" || number(ctx, d.get(N("BitsPerComponent"))) !== 8) return null;
  let data;
  try {
    data = require("node:zlib").inflateSync(o.contents, { maxOutputLength: 400e6 });
  } catch {
    return null;
  }
  let parms = ctx.lookup(d.get(N("DecodeParms")));
  if (parms instanceof PDFArray) parms = ctx.lookup(parms.get(0));
  const pred = parms instanceof PDFDict ? number(ctx, parms.get(N("Predictor"))) || 1 : 1;
  if (pred >= 10) data = unpredict(data, channels, 8, width);
  else if (pred !== 1) return null;
  if (data.length < width * height * channels) return null;
  return { input: data.subarray(0, width * height * channels), width, height, channels, raw: { width, height, channels } };
}
module.exports = { ...lib, N, load, save, isSigned, images, dedupe, decodeImage, name, number, PDFString, PDFHexString };
