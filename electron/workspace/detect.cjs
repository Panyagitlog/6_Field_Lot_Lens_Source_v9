"use strict";
// Identify files by signature. Extensions are only used to name a text subtype.
const fsp = require("node:fs/promises");
const path = require("node:path");
const TEXT = { ".csv": "csv", ".json": "json", ".xml": "xml", ".html": "html", ".htm": "html" };
async function head(file, n = 4100) {
  const fd = await fsp.open(file, "r");
  try {
    const b = Buffer.alloc(n);
    const { bytesRead } = await fd.read(b, 0, n, 0);
    return b.subarray(0, bytesRead);
  } finally {
    await fd.close();
  }
}
function zipKind(b) {
  const s = b.toString("latin1");
  if (/mimetypeapplication\/vnd\.oasis\.opendocument\.(text|spreadsheet|presentation)/.test(s))
    return { text: "odt", spreadsheet: "ods", presentation: "odp" }[RegExp.$1];
  return null;
}
async function detect(file) {
  const b = await head(file);
  if (!b.length) return { kind: "empty", family: "other" };
  const hex = b.subarray(0, 8).toString("hex"),
    ascii = b.toString("latin1", 0, 16);
  const is = (kind, family) => ({ kind, family });
  if (b.subarray(0, 1024).includes("%PDF-")) return is("pdf", "pdf");
  if (hex.startsWith("ffd8ff")) return is("jpeg", "image");
  if (hex === "89504e470d0a1a0a") return is("png", "image");
  if (ascii.startsWith("GIF8")) return is("gif", "image");
  if (ascii.startsWith("BM") && b.length > 26 && b.readUInt32LE(6) === 0) return is("bmp", "image");
  if (/^(49492a00|4d4d002a|49492b00|4d4d002b)/.test(hex)) return is("tiff", "image");
  if (ascii.startsWith("RIFF")) {
    const t = ascii.slice(8, 12);
    if (t === "WEBP") return is("webp", "image");
    if (t === "WAVE") return is("wav", "audio");
    if (t === "AVI ") return is("avi", "video");
  }
  if (hex.startsWith("504b0304") || hex.startsWith("504b0506")) {
    let kind = zipKind(b);
    if (!kind) {
      const names = await zipNames(file).catch(() => []);
      if (names.includes("[Content_Types].xml"))
        kind = names.some((n) => n.startsWith("word/")) ? "docx" : names.some((n) => n.startsWith("xl/")) ? "xlsx" : names.some((n) => n.startsWith("ppt/")) ? "pptx" : null;
    }
    return kind ? is(kind, "office") : is("zip", "archive");
  }
  if (hex.startsWith("377abcaf271c")) return is("7z", "archive");
  if (ascii.startsWith("Rar!")) return is("rar", "archive");
  if (hex.startsWith("1f8b")) return is("gzip", "archive");
  if (hex.startsWith("28b52ffd")) return is("zstd", "archive");
  if (b.length > 262 && b.toString("latin1", 257, 262) === "ustar") return is("tar", "archive");
  if (ascii.slice(4, 8) === "ftyp") return ascii.slice(8, 11) === "M4A" ? is("aac", "audio") : is(ascii.slice(8, 10) === "qt" ? "mov" : "mp4", "video");
  if (hex.startsWith("1a45dfa3")) return is(b.includes("webm") ? "webm" : "mkv", "video");
  if (ascii.startsWith("fLaC")) return is("flac", "audio");
  if (ascii.startsWith("OggS")) return is("ogg", "audio");
  if (ascii.startsWith("ID3") || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return is("mp3", "audio");
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return is("aac", "audio");
  if (hex === "d0cf11e0a1b11ae1") return is("ole", "other");
  if (!b.includes(0)) return is(TEXT[path.extname(file).toLowerCase()] || "text", "text");
  return is("binary", "other");
}
function zipNames(file) {
  const yauzl = require("yauzl");
  return new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true }, (err, z) => {
      if (err) return reject(err);
      const out = [];
      z.on("entry", (e) => {
        out.push(e.fileName);
        if (out.length > 3000) return z.close(), resolve(out);
        z.readEntry();
      });
      z.on("end", () => resolve(out));
      z.on("error", reject);
      z.readEntry();
    }),
  );
}
module.exports = { detect, zipNames };
