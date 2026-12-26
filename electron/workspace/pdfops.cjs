"use strict";
// Document Studio PDF operations. Inputs are read only; results go through ctx.emit, which never overwrites.
const fsp = require("node:fs/promises");
const path = require("node:path");
const E = require("./engines.cjs");
const U = require("./pdfutil.cjs");
const { PDFDocument, StandardFonts, rgb, degrees, N } = U;
const { fail } = E;
const { sharp } = require("./compress.cjs");
const C = require("./classify.cjs");
const stem = (f) => path.parse(f).name;
const read = (f) => fsp.readFile(f);
const PAPER = { A4: [595.28, 841.89], A3: [841.89, 1190.55], A5: [419.53, 595.28], Letter: [612, 792], Legal: [612, 1008] };
const LATIN = /^[\x20-\x7e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u20ac\u2026]*$/;

function pageList(text, count, name = "Pages") {
  const out = [],
    t = String(text || "all").trim().toLowerCase();
  const num = (s) => (s === "last" ? count : Number(s));
  for (const raw of t.split(",")) {
    const s = raw.trim();
    if (!s) continue;
    if (s === "all") for (let i = 1; i <= count; i++) out.push(i);
    else if (s === "odd" || s === "even") for (let i = s === "odd" ? 1 : 2; i <= count; i += 2) out.push(i);
    else {
      const m = /^(\d+|last)(?:\s*-\s*(\d+|last))?$/.exec(s);
      if (!m) throw fail(name + ": use a format like 1-3, 5, last.", "PAGES");
      const a = num(m[1]),
        b = m[2] ? num(m[2]) : a;
      if (a < 1 || b < 1 || a > count || b > count) throw fail(name + ": this PDF has " + count + " pages.", "PAGES");
      for (let i = a; a <= b ? i <= b : i >= b; i += a <= b ? 1 : -1) out.push(i);
    }
  }
  if (!out.length) throw fail(name + ": enter at least one page.", "PAGES");
  return out;
}
const color = (hex, d = "#000000") => {
  const h = /^#[0-9a-f]{6}$/i.test(hex || "") ? hex : d;
  return rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
};
async function loadFont(doc, k, cache) {
  if (!cache[k]) {
    if (k === "noto") {
      require("regenerator-runtime/runtime"); // Needed by fontkit's Devanagari shaping.
      doc.registerFontkit(require("@pdf-lib/fontkit"));
      cache[k] = await doc.embedFont(await read(path.join(__dirname, "../payroll/NotoSansDevanagari-Regular.ttf")), { subset: false });
    } else cache[k] = await doc.embedFont(k === "bold" ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
  }
  return cache[k];
}
const covers = (font, text) => [...text].every((c) => font.embedder.font.hasGlyphForCodePoint(c.codePointAt(0)) || /[\u200c\u200d]/.test(c));
const unsupported = () => fail("The text contains characters that the built-in fonts do not support.", "FONT");
/** Split text into Latin and Devanagari runs, because neither font covers both scripts. */
async function shape(doc, text, size, bold, cache = {}) {
  const runs = [];
  let width = 0;
  for (const t of String(text).split(/([\u0900-\u097f\u20b9\u200c\u200d]+(?:[ .,()\d-]+[\u0900-\u097f\u20b9\u200c\u200d]+)*)/)) {
    if (!t) continue;
    const latin = LATIN.test(t),
      font = await loadFont(doc, latin ? (bold ? "bold" : "regular") : "noto", cache);
    if (!latin && !covers(font, t)) throw unsupported();
    const w = font.widthOfTextAtSize(t, size);
    runs.push({ t, font, x: width });
    width += w;
  }
  return { width, runs };
}
const { SHEETS } = require("./sheet-html.cjs");
/**
 * A spreadsheet as a plain table on landscape A4 pages, when LibreOffice is not installed and Chromium is not at hand
 * (workflows run in a child process). The Document Studio tool itself prints sheets with Chromium (service.cjs).
 * Excel cannot be used reliably: its PDF export stops whenever the default printer is offline.
 */
async function sheetPdf(file) {
  const X = require("xlsx");
  const wb = X.read(await read(file), { type: "buffer", cellDates: true, dense: true });
  const doc = await PDFDocument.create(), cache = {}, W = 841.89, H = 595.28, M = 28, size = 8, rowH = 14;
  const line = rgb(0.8, 0.84, 0.87), headBg = rgb(0.93, 0.96, 0.97);
  /** The text, shortened with "…" until it fits the cell. */
  const fit = async (text, width, bold) => {
    const t = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!t) return null;
    let s = await shape(doc, t, size, bold, cache).catch(() => null);
    if (!s || s.width <= width) return s; // No font for a character: the cell stays empty rather than the file failing.
    // Every try is strictly shorter than the one before, so this always ends.
    for (let n = Math.min(t.length - 1, Math.floor((t.length * width) / s.width)); n > 0; ) {
      s = await shape(doc, t.slice(0, n).trimEnd() + "…", size, bold, cache).catch(() => null);
      if (!s || s.width <= width) return s;
      n = Math.min(n - 1, Math.floor((n * width) / s.width));
    }
    return null;
  };
  for (const name of wb.SheetNames) {
    const rows = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: "", blankrows: false }).slice(0, 20000);
    const cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
    if (!rows.length || !cols) continue;
    const want = Array.from({ length: cols }, (_, c) => Math.min(190, Math.max(30, ...rows.slice(0, 400).map((r) => String(r[c] ?? "").length * size * 0.52 + 10))));
    const groups = [];
    for (let c = 0, cur = [], acc = 0; c < cols; c++) { if (acc + want[c] > W - 2 * M && cur.length) { groups.push(cur); cur = []; acc = 0; } cur.push(c); acc += want[c]; if (c === cols - 1) groups.push(cur); }
    // The first row is the header and repeats on every page.
    const body = rows.slice(1), each = Math.floor((H - 2 * M - 18) / rowH) - 1, pages = Math.max(1, Math.ceil(body.length / each));
    for (const group of groups) {
      const width = group.reduce((n, c) => n + want[c], 0), scale = Math.min(1, (W - 2 * M) / width);
      for (let p = 0; p < pages; p++) {
        const page = doc.addPage([W, H]);
        const title = name + (groups.length > 1 ? " (columns " + (group[0] + 1) + "–" + (group.at(-1) + 1) + ")" : "") + (pages > 1 ? " – page " + (p + 1) + " of " + pages : "");
        const head = await fit(title, W - 2 * M, true);
        if (head) drawRuns(page, head, { x: M, y: H - M - 9, size: 10, angle: 0, color: rgb(0.1, 0.15, 0.2) });
        const shown = [rows[0], ...body.slice(p * each, (p + 1) * each)];
        let y = H - M - 22;
        for (const [i, r] of shown.entries()) {
          let x = M;
          if (i === 0) page.drawRectangle({ x: M, y: y - rowH + 3, width: width * scale, height: rowH, color: headBg });
          for (const c of group) {
            const w = want[c] * scale, s = await fit(r[c], w - 6, i === 0);
            if (s) drawRuns(page, s, { x: x + 3, y: y - rowH + 7, size, angle: 0, color: rgb(0.08, 0.1, 0.12) });
            page.drawLine({ start: { x, y: y + 3 }, end: { x, y: y - rowH + 3 }, thickness: 0.4, color: line });
            x += w;
          }
          page.drawLine({ start: { x, y: y + 3 }, end: { x, y: y - rowH + 3 }, thickness: 0.4, color: line });
          page.drawLine({ start: { x: M, y: y - rowH + 3 }, end: { x, y: y - rowH + 3 }, thickness: 0.4, color: line });
          if (i === 0) page.drawLine({ start: { x: M, y: y + 3 }, end: { x, y: y + 3 }, thickness: 0.4, color: line });
          y -= rowH;
        }
      }
    }
  }
  if (!doc.getPageCount()) throw fail("This spreadsheet has no data to convert.", "EMPTY");
  return Buffer.from(await doc.save());
}
function drawRuns(page, { runs }, { x, y, size, angle, ...rest }) {
  const a = (angle * Math.PI) / 180;
  for (const r of runs) page.drawText(r.t, { x: x + r.x * Math.cos(a), y: y + r.x * Math.sin(a), size, font: r.font, rotate: degrees(angle), ...rest });
}
/** One font for a form field, which cannot mix scripts. */
async function fieldFont(doc, text, cache) {
  const latin = LATIN.test(text),
    font = await loadFont(doc, latin ? "regular" : "noto", cache);
  if (!latin && !covers(font, text)) throw fail("A form field cannot mix Devanagari with English letters. Use one script per field.", "FONT");
  return font;
}
/** Map displayed, normalised coordinates (0..1 from the top left) to PDF space for any page rotation. */
function space(page) {
  const b = page.getCropBox(),
    r = ((page.getRotation().angle % 360) + 360) % 360,
    W = b.width,
    H = b.height;
  const to = {
    0: (u, v) => [u * W, H - v * H],
    90: (u, v) => [v * W, u * H],
    180: (u, v) => [W - u * W, v * H],
    270: (u, v) => [W - v * W, H - u * H],
  }[r];
  return {
    r,
    w: r % 180 ? H : W,
    h: r % 180 ? W : H,
    at: (u, v) => {
      const [x, y] = to(u, v);
      return { x: x + b.x, y: y + b.y };
    },
    box(u, v, w, h) {
      const p = this.at(u, v),
        q = this.at(u + w, v + h);
      return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) };
    },
  };
}
async function picked(src, pages) {
  const out = await PDFDocument.create();
  for (const p of await out.copyPages(src, pages.map((n) => n - 1))) out.addPage(p);
  return out;
}
async function eachPdf(ctx, files, fn) {
  const rows = [];
  for (const [i, f] of files.entries()) {
    if (ctx.stopped()) break;
    ctx.progress({ done: i, total: files.length, file: path.basename(f) });
    try {
      const r = await fn(f, i);
      rows.push([path.basename(f), "Completed", r?.note || "", r?.out ? path.basename(r.out) : ""]);
    } catch (e) {
      ctx.log(path.basename(f) + ": " + e.message, "error");
      rows.push([path.basename(f), "Failed", e.message, ""]);
    }
    ctx.progress({ done: i + 1, total: files.length, file: path.basename(f) });
  }
  const ok = rows.filter((r) => r[1] === "Completed").length;
  if (!ok && files.length === 1 && rows[0]) throw fail(rows[0][2], "FAILED");
  return { summary: ok + " of " + files.length + " completed", headers: ["File", "Status", "Details", "Output"], rows };
}
// Simple page edits share one shape: load, change, save beside a clear suffix.
const edit = (suffix, fn) => (a) =>
  eachPdf(a.ctx, a.files, async (f) => {
    const src = await U.load(await read(f));
    const r = await fn(src, a.p, f);
    const doc = r?.doc || src;
    return { out: await a.ctx.emit(stem(f) + suffix, ".pdf", await U.save(doc)), note: r?.note || doc.getPageCount() + " pages" };
  });

async function drawObjects(doc, objects) {
  const cache = {},
    images = new Map();
  for (const o of objects) {
    const page = doc.getPages()[o.page - 1];
    if (!page) throw fail("An item refers to a missing page.", "PAGES");
    const s = space(page),
      c = color(o.color),
      opacity = o.opacity ?? 1,
      width = o.stroke ?? 2;
    if (o.type === "text") {
      const lines = String(o.text).split("\n"),
        size = o.size || 12;
      for (const [i, line] of lines.entries()) {
        drawRuns(page, await shape(doc, line, size, o.bold, cache), { ...s.at(o.x, o.y + ((i + 0.82) * size * 1.25) / s.h), size, angle: s.r, color: c, opacity });
      }
    } else if (o.type === "highlight") page.drawRectangle({ ...s.box(o.x, o.y, o.w, o.h), color: c, opacity: 0.35, blendMode: "Multiply" });
    else if (o.type === "rect") page.drawRectangle({ ...s.box(o.x, o.y, o.w, o.h), borderColor: c, borderWidth: width, borderOpacity: opacity });
    else if (o.type === "ellipse") {
      const b = s.box(o.x, o.y, o.w, o.h);
      page.drawEllipse({ x: b.x + b.width / 2, y: b.y + b.height / 2, xScale: b.width / 2, yScale: b.height / 2, borderColor: c, borderWidth: width, borderOpacity: opacity });
    } else if (o.type === "line") page.drawLine({ start: s.at(o.x, o.y), end: s.at(o.x + o.w, o.y + o.h), thickness: width, color: c, opacity });
    else if (o.type === "underline") page.drawLine({ start: s.at(o.x, o.y + o.h), end: s.at(o.x + o.w, o.y + o.h), thickness: width, color: c, opacity });
    else if (o.type === "ink") {
      for (let i = 1; i < o.points.length; i++) page.drawLine({ start: s.at(...o.points[i - 1]), end: s.at(...o.points[i]), thickness: width, color: c, opacity, lineCap: 1 });
    } else if (o.type === "image") {
      let img = images.get(o.data);
      if (!img) {
        const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(o.data);
        if (!m) throw fail("Use a PNG or JPEG image.", "IMAGE");
        img = m[1] === "png" ? await doc.embedPng(Buffer.from(m[2], "base64")) : await doc.embedJpg(Buffer.from(m[2], "base64"));
        images.set(o.data, img);
      }
      page.drawImage(img, { ...s.at(o.x, o.y + o.h), width: o.w * s.w, height: o.h * s.h, rotate: degrees(s.r), opacity });
    } else if (o.type === "note" || o.type === "link") {
      const b = s.box(o.x, o.y, o.w || 0.03, o.h || 0.03),
        Rect = [b.x, b.y, b.x + b.width, b.y + b.height];
      if (o.type === "link" && !/^(https?:\/\/|mailto:)/i.test(o.text)) throw fail("Links must start with https:// or mailto:.", "LINK");
      const dict =
        o.type === "note"
          ? { Type: "Annot", Subtype: "Text", Rect, Contents: U.PDFHexString.fromText(o.text), Name: "Comment", Open: false, C: [1, 0.85, 0.3], T: U.PDFHexString.fromText("6 Field Lot Lens") }
          : { Type: "Annot", Subtype: "Link", Rect, Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: U.PDFString.of(encodeURI(o.text)) } };
      page.node.addAnnot(doc.context.register(doc.context.obj(dict)));
    } else throw fail("Unsupported edit.", "EDIT");
  }
}
function setBookmarks(doc, list) {
  const ctx = doc.context,
    root = ctx.nextRef(),
    refs = list.map(() => ctx.nextRef()),
    pages = doc.getPages();
  list.forEach((b, i) => {
    if (!pages[b.page - 1]) throw fail("A bookmark refers to a missing page.", "PAGES");
    ctx.assign(refs[i], ctx.obj({ Title: U.PDFHexString.fromText(b.title), Parent: root, Dest: [pages[b.page - 1].ref, "Fit"], ...(i ? { Prev: refs[i - 1] } : {}), ...(i < refs.length - 1 ? { Next: refs[i + 1] } : {}) }));
  });
  ctx.assign(root, ctx.obj({ Type: "Outlines", First: refs[0], Last: refs.at(-1), Count: refs.length }));
  doc.catalog.set(N("Outlines"), root);
}
/** Recognised words with boxes in normalised page units. */
async function ocrPage(doc, n, langs, { dpi = 220, pdf = false } = {}) {
  const r = await E.renderPage(doc, n, { scale: dpi / 72, annotations: true });
  const w = await E.ocr(langs);
  const { data } = await w.recognize(r.canvas.toBuffer("image/png"), pdf ? { pdfTextOnly: true } : {}, { text: true, blocks: true, pdf });
  const words = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l, li) => l.words.map((x) => ({ text: x.text, conf: x.confidence, line: b.bbox.y0 + ":" + l.bbox.y0 + ":" + li, x: x.bbox.x0 / r.canvas.width, y: x.bbox.y0 / r.canvas.height, w: (x.bbox.x1 - x.bbox.x0) / r.canvas.width, h: (x.bbox.y1 - x.bbox.y0) / r.canvas.height })))));
  return { text: data.text, confidence: data.confidence, words, pdf: data.pdf && Buffer.from(data.pdf), width: r.width, height: r.height, rendered: r };
}
// Relative character positions inside a text run. Real glyph widths vary too much for an even split.
let ruler;
async function offsets(text) {
  ruler ??= await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const out = [0];
  for (const c of text.split("")) out.push(out.at(-1) + (LATIN.test(c) ? ruler.widthOfTextAtSize(c, 100) : 60));
  const total = out.at(-1) || 1;
  return out.map((v) => v / total);
}
/** Locate sensitive values and return boxes to remove. Aadhaar keeps its last four digits when asked. */
async function findBoxes(doc, n, kinds, langs, keepLast) {
  const page = await doc.getPage(n),
    vp = page.getViewport({ scale: 1 }),
    found = [];
  let runs = (await E.pageLines(page)).map((l) => ({ parts: l.items.map((i) => ({ text: i.str, x: i.x, y: i.y - i.h * 1.0, w: i.w, h: i.h * 1.35 })) }));
  let source = "text";
  if (runs.reduce((s, r) => s + r.parts.reduce((a, p) => a + p.text.trim().length, 0), 0) < 15) {
    source = "ocr";
    const o = await ocrPage(doc, n, langs, { dpi: 250 });
    const by = new Map();
    for (const w of o.words) by.set(w.line, [...(by.get(w.line) || []), { text: w.text, x: w.x * vp.width, y: w.y * vp.height, w: w.w * vp.width, h: w.h * vp.height }]);
    runs = [...by.values()].map((parts) => ({ parts }));
  }
  for (const { parts } of runs) {
    let text = "";
    const map = [];
    for (const [pi, p] of parts.entries()) {
      if (pi) {
        text += " ";
        map.push(null);
      }
      for (let i = 0; i < p.text.length; i++) map.push([pi, i]);
      text += p.text;
    }
    for (const hit of await C.sensitive(text, kinds)) {
      let end = hit.index + hit.value.length;
      if (hit.kind === "aadhaar" && keepLast) {
        let digits = 0;
        for (let i = hit.index; i < end; i++)
          if (/\d/.test(text[i]) && ++digits === 8) {
            end = i + 1;
            break;
          }
      }
      const spans = new Map();
      for (let i = hit.index; i < end; i++) {
        const m = map[i];
        if (!m) continue;
        const s = spans.get(m[0]) || [m[1], m[1]];
        spans.set(m[0], [Math.min(s[0], m[1]), Math.max(s[1], m[1])]);
      }
      for (const [pi, [a, b]] of spans) {
        const p = parts[pi],
          at = await offsets(p.text),
          left = p.x + at[a] * p.w,
          right = p.x + at[b + 1] * p.w,
          room = p.h * 0.3,
          tail = hit.kind === "aadhaar" && keepLast && b + 1 < p.text.length ? 0.3 : room;
        found.push({ kind: hit.kind, source, x: (left - (a ? 0.5 : room)) / vp.width, y: (p.y - 1) / vp.height, w: (right - left + (a ? 0.5 : room) + tail) / vp.width, h: (p.h + 2) / vp.height, whole: { x: (p.x - 1) / vp.width, y: (p.y - 1) / vp.height, w: (p.w + 2) / vp.width, h: (p.h + 2) / vp.height } });
      }
    }
  }
  return found;
}
/** Redacted pages become images with the boxes burned in, inside a new PDF. The old page content is not carried over. */
async function burn(bytes, boxesByPage, { dpi = 200, verify } = {}) {
  const view = await E.openPdf(bytes),
    src = await U.load(bytes),
    out = await PDFDocument.create();
  try {
    for (let n = 1; n <= view.numPages; n++) {
      const boxes = boxesByPage.get(n);
      if (!boxes?.length) {
        const [p] = await out.copyPages(src, [n - 1]);
        out.addPage(p);
        continue;
      }
      let pass = 0,
        current = boxes,
        r;
      for (;;) {
        r = await E.renderPage(view, n, { scale: dpi / 72 });
        r.ctx.fillStyle = "#000";
        for (const b of current) r.ctx.fillRect(Math.floor(b.x * r.canvas.width), Math.floor(b.y * r.canvas.height), Math.ceil(b.w * r.canvas.width), Math.ceil(b.h * r.canvas.height));
        if (!verify || (await verify(r.canvas))) break;
        if (++pass > 1) throw fail("Page " + n + " still showed sensitive text after masking. No file was saved. Use manual redaction.", "REDACTION_UNVERIFIED");
        current = boxes.map((b) => b.whole || b); // Widen to the complete text run, then check again.
      }
      const img = await out.embedJpg(r.canvas.toBuffer("image/jpeg", 88));
      out.addPage([r.width, r.height]).drawImage(img, { x: 0, y: 0, width: r.width, height: r.height });
    }
    return Buffer.from(await out.save());
  } finally {
    await view.destroy();
  }
}
const table = (lines) => {
  // Column starts are clustered across the page, so wrapped or missing cells stay aligned.
  const rows = lines.map((l) => {
    const cells = [];
    let end = null;
    for (const i of l.items) {
      if (end !== null && i.x - end <= i.h * 1.1) cells.at(-1).text += (i.x - end > i.h * 0.12 ? " " : "") + i.str;
      else cells.push({ x: i.x, text: i.str });
      end = i.x + i.w;
    }
    return cells;
  });
  const starts = rows.flat().map((c) => c.x).sort((a, b) => a - b),
    cols = [];
  for (const x of starts) {
    const c = cols.at(-1);
    if (c && x - c.max < 14) {
      c.max = x;
    } else cols.push({ min: x, max: x });
  }
  return rows.map((r) => {
    const out = Array(cols.length).fill("");
    for (const c of r) {
      const i = cols.findIndex((k) => c.x >= k.min && c.x <= k.max);
      out[i] = (out[i] + " " + c.text).trim();
    }
    return out;
  });
};
async function workbook(sheets) {
  const X = require("exceljs"),
    book = new X.Workbook();
  for (const [name, rows, head] of sheets) {
    const ws = book.addWorksheet(name.replace(/[\\/*?:[\]]/g, " ").slice(0, 31));
    // A leading = is stored as text by ExcelJS string cells, so document text cannot become a formula.
    ws.addRows(rows.map((r) => r.map((v) => (typeof v === "number" ? v : String(v ?? "")))));
    if (head) ws.getRow(1).font = { bold: true };
    ws.columns.forEach((c, i) => (c.width = Math.min(60, Math.max(10, ...rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2)))));
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
async function pptx(slides, w, h) {
  const JSZip = require("jszip"),
    z = new JSZip(),
    emu = (pt) => Math.round(pt * 12700),
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + rel + '" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"',
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    rels = (list) => head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(([id, t, target]) => `<Relationship Id="${id}" Type="${rel}/${t}" Target="${target}"/>`).join("") + "</Relationships>",
    tree = (x = "") => `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${x}</p:spTree></p:cSld>`;
  const type = "application/vnd.openxmlformats-officedocument.presentationml.";
  z.file("[Content_Types].xml", head + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="${type}presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${type}slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${type}slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${type}slide+xml"/>`).join("")}</Types>`);
  z.file("_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"]]));
  z.file("ppt/presentation.xml", head + `<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(w)}" cy="${emu(h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  z.file("ppt/_rels/presentation.xml.rels", rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, i) => ["rId" + (i + 2), "slide", `slides/slide${i + 1}.xml`])]));
  z.file("ppt/slideMasters/slideMaster1.xml", head + `<p:sldMaster ${ns}>${tree()}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  z.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]));
  z.file("ppt/slideLayouts/slideLayout1.xml", head + `<p:sldLayout ${ns} type="blank">${tree()}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  z.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]));
  const clr = ["dk1:000000", "lt1:FFFFFF", "dk2:1C2530", "lt2:F1F5F9", "accent1:1F7A3D", "accent2:2563EB", "accent3:B45309", "accent4:7C3AED", "accent5:0E7490", "accent6:BE123C", "hlink:2563EB", "folHlink:7C3AED"].map((s) => { const [k, v] = s.split(":"); return `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`; }).join("");
  const font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>',
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>',
    ln = `<a:ln w="9525">${fill}</a:ln>`,
    fx = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  z.file("ppt/theme/theme1.xml", head + `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lot Lens"><a:themeElements><a:clrScheme name="Lot Lens">${clr}</a:clrScheme><a:fontScheme name="Lot Lens"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Lot Lens"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${ln.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${fx.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`);
  slides.forEach((s, i) => {
    z.file(`ppt/media/page${i + 1}.jpg`, s.jpg);
    z.file(`ppt/slides/slide${i + 1}.xml`, head + `<p:sld ${ns}>${tree(`<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${i + 1}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    z.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "image", `../media/page${i + 1}.jpg`]]));
  });
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
async function toImagePage(doc, file, paper, margin) {
  let b = await read(file);
  const m = await sharp(b).metadata().catch(() => null);
  let img;
  if (m?.format === "jpeg" && (m.orientation || 1) === 1 && m.space === "srgb") img = await doc.embedJpg(b);
  else {
    if (!m) b = (await require("./imageops.cjs").open(file)).png;
    img = m?.format === "jpeg" ? await doc.embedJpg(await sharp(b).rotate().toColourspace("srgb").jpeg({ quality: 95 }).toBuffer()) : await doc.embedPng(await sharp(b).rotate().png().toBuffer());
  }
  let [w, h] = PAPER[paper] || [(img.width * 72) / (m?.density || 150), (img.height * 72) / (m?.density || 150)];
  if (PAPER[paper] && img.width > img.height) [w, h] = [h, w];
  const k = Math.min((w - 2 * margin) / img.width, (h - 2 * margin) / img.height),
    p = doc.addPage([w, h]);
  p.drawImage(img, { x: (w - img.width * k) / 2, y: (h - img.height * k) / 2, width: img.width * k, height: img.height * k });
}
const formFields = (doc) =>
  doc.getForm().getFields().map((f) => {
    const type = { PDFTextField: "text", PDFCheckBox: "checkbox", PDFRadioGroup: "radio", PDFDropdown: "dropdown", PDFOptionList: "list", PDFButton: "button", PDFSignature: "signature" }[f.constructor.name] || (f.getText ? "text" : f.check ? "checkbox" : f.getOptions && f.isMultiselect && f.addOptions && f.enableEditing ? "dropdown" : f.getOptions && f.isMutuallyExclusive ? "radio" : f.getOptions ? "list" : "signature");
    let value = "";
    if (type === "text") value = f.getText() || "";
    if (type === "checkbox") value = f.isChecked();
    if (["radio", "dropdown", "list"].includes(type)) value = [f.getSelected()].flat().filter(Boolean).join(", ");
    return { name: f.getName(), type, value, options: ["radio", "dropdown", "list"].includes(type) ? f.getOptions() : undefined, readOnly: f.isReadOnly() };
  });
async function inkRatio(canvas) {
  const { data } = await sharp(canvas.toBuffer("image/png")).greyscale().resize(600, 800, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  let dark = 0;
  for (const v of data) if (v < 200) dark++;
  return dark / data.length;
}
async function sharpness(input) {
  const { data, info } = await sharp(input).greyscale().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  let sum = 0,
    sq = 0,
    n = 0;
  const w = info.width;
  for (let y = 1; y < info.height - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        v = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      sum += v;
      sq += v * v;
      n++;
    }
  return sq / n - (sum / n) ** 2;
}
/** Skew angle in degrees from horizontal projection profiles, searched between -8 and 8. */
async function skew(input) {
  const { data, info } = await sharp(input).flatten({ background: "#fff" }).greyscale().resize(900, 900, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const pts = [];
  for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 2) if (data[y * info.width + x] < 140) pts.push(x, y);
  if (pts.length < 400) return 0;
  const score = (deg) => {
    const t = Math.tan((deg * Math.PI) / 180),
      bins = new Float64Array(info.height * 2 + 400);
    for (let i = 0; i < pts.length; i += 2) bins[Math.round(pts[i + 1] - pts[i] * t) + 200 + (info.height >> 1)]++;
    let s = 0;
    for (let i = 1; i < bins.length; i++) s += (bins[i] - bins[i - 1]) ** 2;
    return s;
  };
  let best = 0,
    top = score(0) * 1.02;
  for (const step of [1, 0.2]) {
    const c = best;
    for (let d = c - (step === 1 ? 8 : 1); d <= c + (step === 1 ? 8 : 1); d += step) {
      const s = score(d);
      if (s > top) {
        top = s;
        best = d;
      }
    }
  }
  return Math.round(best * 10) / 10;
}
/** Quarter turn that makes the text upright, judged by OCR confidence. */
async function upright(png, langs) {
  const w = await E.ocr(langs);
  let best = 0,
    top = -1;
  for (const a of [0, 90, 180, 270]) {
    const b = await sharp(png).rotate(a).resize(1500, 1500, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    const { data } = await w.recognize(b, {}, { text: true });
    const words = (data.text.match(/(?:[A-Za-z]|[\u0900-\u097f]){3,}/g) || []).length,
      s = data.confidence * Math.log2(2 + words);
    if (a === 0 && data.confidence > 80 && words > 15) return 0;
    if (s > top) {
      top = s;
      best = a;
    }
  }
  return best;
}
function diffLines(a, b) {
  const n = a.length,
    m = b.length;
  if (n * m > 25e6) return null;
  const t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[i] === b[j]) i++, j++;
    else if (j >= m || (i < n && t[i + 1][j] >= t[i][j + 1])) out.push(["Removed", a[i++]]);
    else out.push(["Added", b[j++]]);
  }
  return out;
}
const kindsOf = (p) => ["aadhaar", "pan", "bank", "phone", "email"].filter((k) => p[k]);

const ops = {
  async merge({ files, ctx, p }) {
    if (files.length < 2) throw fail("Add at least two PDFs to merge.", "INPUT");
    const out = await PDFDocument.create();
    for (const [i, f] of files.entries()) {
      if (ctx.stopped()) throw fail("Cancelled", "CANCELLED");
      ctx.progress({ done: i, total: files.length, file: path.basename(f) });
      const src = await U.load(await read(f));
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
    }
    const saved = await ctx.emit(p.name || stem(files[0]) + "_merged", ".pdf", await U.save(out));
    return { summary: files.length + " files merged into " + out.getPageCount() + " pages", rows: [[path.basename(saved), out.getPageCount()]], headers: ["Output", "Pages"] };
  },
  split: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const src = await U.load(await read(f)),
        count = src.getPageCount(),
        parts = [];
      if (p.mode === "ranges") for (const r of String(p.ranges).split(/[;\n]/).filter((s) => s.trim())) parts.push(pageList(r, count, "Ranges"));
      else for (let i = 1; i <= count; i += p.every) parts.push(pageList(i + "-" + Math.min(count, i + p.every - 1), count));
      if (!parts.length) throw fail("Enter at least one range.", "PAGES");
      for (const [i, pages] of parts.entries()) await ctx.emit(stem(f) + "_part" + String(i + 1).padStart(String(parts.length).length, "0"), ".pdf", await U.save(await picked(src, pages)));
      return { note: parts.length + " files created" };
    }),
  extract: edit("_pages", async (d, p) => ({ doc: await picked(d, pageList(p.pages, d.getPageCount())) })),
  delete: edit("_trimmed", async (d, p) => {
    const drop = new Set(pageList(p.pages, d.getPageCount())),
      keep = pageList("all", d.getPageCount()).filter((n) => !drop.has(n));
    if (!keep.length) throw fail("At least one page must remain.", "PAGES");
    return { doc: await picked(d, keep), note: drop.size + " pages removed" };
  }),
  arrange: edit("_arranged", async (d, p) => ({ doc: await picked(d, pageList(p.pages, d.getPageCount(), "New order")) })),
  reverse: edit("_reversed", async (d) => ({ doc: await picked(d, pageList("last-1", d.getPageCount())) })),
  duplicate: edit("_duplicated", async (d, p) => {
    const twice = new Set(pageList(p.pages, d.getPageCount()));
    return { doc: await picked(d, pageList("all", d.getPageCount()).flatMap((n) => (twice.has(n) ? Array(p.copies + 1).fill(n) : [n]))) };
  }),
  rotate: edit("_rotated", async (d, p) => {
    for (const n of pageList(p.pages, d.getPageCount())) {
      const page = d.getPage(n - 1);
      page.setRotation(degrees((page.getRotation().angle + Number(p.angle)) % 360));
    }
  }),
  crop: edit("_cropped", async (d, p) => {
    for (const n of pageList(p.pages, d.getPageCount())) {
      const page = d.getPage(n - 1),
        s = space(page),
        mm = 72 / 25.4,
        [l, t, r, b] = [p.left, p.top, p.right, p.bottom].map((x) => x * mm);
      if (l + r > s.w - 36 || t + b > s.h - 36) throw fail("The margins remove the whole page.", "CROP");
      const box = s.box(l / s.w, t / s.h, 1 - (l + r) / s.w, 1 - (t + b) / s.h);
      page.setCropBox(box.x, box.y, box.width, box.height);
    }
    return { note: "Cropped content is hidden, not removed. Use Redact to remove content." };
  }),
  resize: edit("_resized", async (d, p) => {
    const out = await PDFDocument.create();
    for (const src of d.getPages()) {
      const s = space(src),
        [a, b] = PAPER[p.paper],
        [w, h] = s.w > s.h ? [b, a] : [a, b],
        k = Math.min(w / s.w, h / s.h);
      const e = await out.embedPage(src, (() => { const c = src.getCropBox(); return { left: c.x, bottom: c.y, right: c.x + c.width, top: c.y + c.height }; })());
      const page = out.addPage([w, h]);
      const ox = (w - s.w * k) / 2,
        oy = (h - s.h * k) / 2,
        at = { 0: [ox, oy], 90: [ox, oy + s.h * k], 180: [ox + s.w * k, oy + s.h * k], 270: [ox + s.w * k, oy] }[s.r];
      page.drawPage(e, { x: at[0], y: at[1], xScale: k, yScale: k, rotate: degrees(-s.r) });
    }
    return { doc: out, note: "Pages fitted to " + p.paper + ". Links and form fields are not carried over." };
  }),
  async insert({ files, p, ctx }) {
    if (files.length < 2) throw fail("Add the main PDF first, then the PDFs to insert.", "INPUT");
    const main = await U.load(await read(files[0])),
      count = main.getPageCount(),
      out = await PDFDocument.create();
    if (p.after > count) throw fail("This PDF has " + count + " pages.", "PAGES");
    const add = async (d, idx) => { for (const x of await out.copyPages(d, idx)) out.addPage(x); };
    const all = main.getPageIndices();
    await add(main, all.slice(0, p.after));
    for (const f of files.slice(1)) {
      const d = await U.load(await read(f));
      await add(d, d.getPageIndices());
    }
    await add(main, all.slice(p.after));
    await ctx.emit(stem(files[0]) + "_inserted", ".pdf", await U.save(out));
    return { summary: "New document has " + out.getPageCount() + " pages" };
  },
  /** Visual organizer: an explicit plan of source file, page and extra rotation. */
  async organize({ files, p, ctx }) {
    const docs = [];
    for (const f of files) docs.push(await U.load(await read(f)));
    const out = await PDFDocument.create();
    if (!p.plan.length) throw fail("Keep at least one page.", "PAGES");
    for (const { file, page, rotate = 0 } of p.plan) {
      if (!docs[file] || page < 1 || page > docs[file].getPageCount()) throw fail("The page plan does not match the files.", "PAGES");
      const [x] = await out.copyPages(docs[file], [page - 1]);
      x.setRotation(degrees((x.getRotation().angle + rotate) % 360));
      out.addPage(x);
    }
    await ctx.emit(stem(files[0]) + "_organized", ".pdf", await U.save(out));
    return { summary: out.getPageCount() + " pages saved in the new order" };
  },
  repair: ({ files, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const src = await read(f),
        write = ["@in.pdf", "--object-streams=preserve", "@out.pdf"];
      // qpdf rebuilds most files. If it gives up, pdf-lib rescans every object and qpdf writes the clean copy.
      const r = await E.qpdf({ "in.pdf": src }, write).catch(async (e) => {
        if (e.code === "PASSWORD") throw e;
        const q = await E.qpdf({ "in.pdf": await U.save(await U.load(src)) }, write);
        return { ...q, warnings: [e.message, ...q.warnings] };
      });
      const v = await E.openPdf(r.bytes),
        n = v.numPages;
      await v.destroy();
      if (!n) throw fail("No readable pages could be recovered.", "PDF_INVALID");
      return { out: await ctx.emit(stem(f) + "_repaired", ".pdf", r.bytes), note: n + " pages readable. " + (r.warnings.length ? r.warnings.length + " problems rebuilt" : "No structural problems found") };
    }),
  flatten: ({ files, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const d = await U.load(await read(f));
      if (U.isSigned(d)) throw fail("This PDF is digitally signed. Flattening would break the signature.", "SIGNED");
      let n = 0;
      if (d.catalog.getAcroForm()) {
        n = d.getForm().getFields().length;
        d.getForm().flatten();
      }
      const r = await E.qpdf({ "in.pdf": await U.save(d) }, ["@in.pdf", "--generate-appearances", "--flatten-annotations=all", "@out.pdf"]);
      return { out: await ctx.emit(stem(f) + "_flattened", ".pdf", r.bytes), note: n + " form fields flattened" };
    }),
  metadata: ({ files, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const d = await U.load(await read(f));
      if (U.isSigned(d)) throw fail("This PDF is digitally signed. Changing it would break the signature.", "SIGNED");
      d.context.trailerInfo.Info = undefined;
      d.catalog.delete(N("Metadata"));
      for (const page of d.getPages()) for (const k of ["Metadata", "PieceInfo", "LastModified"]) page.node.delete(N(k));
      // qpdf drops the orphaned information objects when it rewrites the file.
      const r = await E.qpdf({ "in.pdf": Buffer.from(await d.save({ useObjectStreams: false })) }, ["@in.pdf", "--object-streams=generate", "@out.pdf"]);
      return { out: await ctx.emit(stem(f) + "_clean", ".pdf", r.bytes), note: "Title, author, producer and XMP metadata removed" };
    }),
  linearize: ({ files, ctx }) => eachPdf(ctx, files, async (f) => ({ out: await ctx.emit(stem(f) + "_web", ".pdf", (await E.qpdf({ "in.pdf": await read(f) }, ["@in.pdf", "--linearize", "@out.pdf"])).bytes), note: "Optimised for fast first-page display" })),
  async inspect({ files, ctx }) {
    const rows = [];
    for (const [i, f] of files.entries()) {
      ctx.progress({ done: i, total: files.length, file: path.basename(f) });
      const b = await read(f),
        name = path.basename(f),
        add = (k, v) => rows.push([name, k, String(v ?? "")]);
      add("SHA-256", require("node:crypto").createHash("sha256").update(b).digest("hex"));
      try {
        const r = await E.qpdf({ "in.pdf": b }, ["--check", "@in.pdf"], null);
        add("Structure", r.code === 3 || r.warnings.length ? "Readable with " + r.warnings.length + " warnings" : "No errors found");
      } catch (e) {
        add("Structure", e.message);
      }
      try {
        const v = await E.openPdf(b),
          { info } = await v.getMetadata();
        add("Pages", v.numPages);
        for (const k of ["PDFFormatVersion", "Title", "Author", "Subject", "Creator", "Producer", "CreationDate", "ModDate"]) if (info[k]) add(k, info[k]);
        await v.destroy();
        const d = await U.load(b);
        add("Digital signature", U.isSigned(d) ? "Present. Use Validate signatures for details." : "None");
        add("Form fields", d.catalog.getAcroForm() ? d.getForm().getFields().length : 0);
      } catch (e) {
        add("Document", e.message);
      }
    }
    return { summary: files.length + " files inspected", headers: ["File", "Property", "Value"], rows };
  },
  "pdf-docx": ({ files, ctx }) => eachPdf(ctx, files, async (f) => { const b = await E.officeConvert(f, "docx", ctx.stageDir, { filter: "writer_pdf_import" }); return { out: await ctx.emit(stem(f), ".docx", b), note: "Converted by " + b.by + ". Check complex pages." }; }),
  "office-pdf": ({ files, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      if (!E.capabilities().libreoffice && SHEETS.includes(path.extname(f).slice(1).toLowerCase())) return { out: await ctx.emit(stem(f), ".pdf", await sheetPdf(f)), note: "Converted as a table. Colours, charts and print settings need LibreOffice." };
      const b = await E.officeConvert(f, "pdf", ctx.stageDir);
      return { out: await ctx.emit(stem(f), ".pdf", b), note: "Converted by " + b.by };
    }),
  "pdf-xlsx": ({ files, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const v = await E.openPdf(await read(f)),
        sheets = [];
      try {
        for (let n = 1; n <= v.numPages; n++) {
          const lines = await E.pageLines(await v.getPage(n));
          if (lines.length) sheets.push(["Page " + n, table(lines)]);
        }
      } finally {
        await v.destroy();
      }
      if (!sheets.length) throw fail("No text found. Run OCR first for scanned pages.", "NO_TEXT");
      return { out: await ctx.emit(stem(f), ".xlsx", await workbook(sheets)), note: sheets.length + " sheets. Columns are inferred from positions." };
    }),
  "pdf-pptx": ({ files, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const v = await E.openPdf(await read(f)),
        slides = [];
      let size;
      try {
        for (let n = 1; n <= v.numPages; n++) {
          const r = await E.renderPage(v, n, { scale: 2 });
          size ??= [r.width, r.height];
          slides.push({ jpg: r.canvas.toBuffer("image/jpeg", 90) });
        }
      } finally {
        await v.destroy();
      }
      return { out: await ctx.emit(stem(f), ".pptx", await pptx(slides, ...size)), note: slides.length + " slides. Pages are images, so text is not editable." };
    }),
  "pdf-image": ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const v = await E.openPdf(await read(f));
      try {
        const pages = pageList(p.pages, v.numPages);
        for (const n of pages) {
          if (ctx.stopped()) break;
          const r = await E.renderPage(v, n, { scale: p.dpi / 72 });
          const b = r.canvas.toBuffer("image/png");
          await ctx.emit(stem(f) + "_p" + String(n).padStart(String(v.numPages).length, "0"), "." + p.format, await (p.format === "png" ? sharp(b).withMetadata({ density: p.dpi }).png() : sharp(b).withMetadata({ density: p.dpi }).jpeg({ quality: 92 })).toBuffer());
        }
        return { note: pages.length + " images at " + p.dpi + " DPI" };
      } finally {
        await v.destroy();
      }
    }),
  async "images-pdf"({ files, p, ctx }) {
    const one = p.combine ? await PDFDocument.create() : null;
    for (const [i, f] of files.entries()) {
      ctx.progress({ done: i, total: files.length, file: path.basename(f) });
      const d = one || (await PDFDocument.create());
      await toImagePage(d, f, p.paper, (p.margin * 72) / 25.4);
      if (!one) await ctx.emit(stem(f), ".pdf", await U.save(d));
    }
    if (one) await ctx.emit(p.name || stem(files[0]) + "_images", ".pdf", await U.save(one));
    return { summary: files.length + " images converted" };
  },
  "pdf-text": ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const v = await E.openPdf(await read(f)),
        pages = [];
      try {
        for (let n = 1; n <= v.numPages; n++) pages.push(await E.pageLines(await v.getPage(n)));
      } finally {
        await v.destroy();
      }
      if (!pages.some((x) => x.length)) throw fail("No text found. Run OCR first for scanned pages.", "NO_TEXT");
      let body;
      if (p.format === "txt") body = pages.map((l) => l.map((x) => x.text).join("\n")).join("\n\f\n");
      else if (p.format === "json") body = JSON.stringify({ source: path.basename(f), pages: pages.map((l, i) => ({ page: i + 1, lines: l.map((x) => ({ text: x.text, x: +x.items[0].x.toFixed(1), y: +x.y.toFixed(1) })) })) }, null, 2);
      else {
        const sizes = pages.flat().map((l) => Math.round(l.items[0].h)).sort((a, b) => a - b),
          mid = sizes[sizes.length >> 1] || 10;
        body = pages.map((l) => l.map((x) => { const h = x.items[0].h; return (h > mid * 1.6 ? "# " : h > mid * 1.25 ? "## " : "") + x.text.replace(/^(?:\u2022|\u00b7|\u25aa)\s*/, "- ").replace(/ {3,}/g, " | "); }).join("  \n")).join("\n\n---\n\n");
      }
      return { out: await ctx.emit(stem(f), "." + p.format, Buffer.from(body, "utf8")), note: pages.length + " pages" };
    }),
  ocr: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      let bytes = await read(f);
      if (!/\.pdf$/i.test(f)) {
        const d = await PDFDocument.create();
        await toImagePage(d, f, "", 0);
        bytes = await U.save(d);
      }
      const v = await E.openPdf(bytes),
        out = await U.load(bytes);
      if (U.isSigned(out)) throw fail("This PDF is digitally signed. Adding text would break the signature.", "SIGNED");
      let done = 0,
        conf = 0;
      try {
        for (let n = 1; n <= v.numPages; n++) {
          if (ctx.stopped()) throw fail("Cancelled", "CANCELLED");
          const has = (await E.pageLines(await v.getPage(n))).reduce((s, l) => s + l.text.length, 0);
          if (has > 30 && !p.force) continue;
          ctx.stage("Reading page " + n + " of " + v.numPages);
          const o = await ocrPage(v, n, p.langs, { dpi: 250, pdf: true });
          const [layer] = await out.embedPdf(o.pdf),
            page = out.getPage(n - 1),
            s = space(page);
          page.drawPage(layer, { ...s.at(0, 1), width: s.w, height: s.h, rotate: degrees(s.r) });
          done++;
          conf += o.confidence;
        }
      } finally {
        await v.destroy();
      }
      return { out: await ctx.emit(stem(f) + "_searchable", ".pdf", await U.save(out)), note: done ? done + " pages recognised, average confidence " + Math.round(conf / done) + "%. Review OCR text before relying on it." : "All pages already contain text" };
    }),
  watermark: edit("_watermarked", async (d, p) => {
    const line = await shape(d, p.text, p.size, true),
      w = line.width;
    for (const n of pageList(p.pages, d.getPageCount())) {
      const page = d.getPage(n - 1),
        s = space(page),
        a = p.diagonal ? 45 : 0,
        rad = (a * Math.PI) / 180;
      const u = 0.5 - ((w / 2) * Math.cos(rad) - (p.size / 3) * Math.sin(rad)) / s.w,
        v = 0.5 + ((w / 2) * Math.sin(rad) + (p.size / 3) * Math.cos(rad)) / s.h;
      drawRuns(page, line, { ...s.at(u, v), size: p.size, angle: s.r + a, color: color(p.color, "#64748b"), opacity: p.opacity / 100 });
    }
  }),
  numbering: edit("_numbered", async (d, p, f) => {
    const cache = {},
      pages = pageList(p.pages, d.getPageCount());
    for (const [i, n] of pages.entries()) {
      const page = d.getPage(n - 1),
        s = space(page),
        fill = (t) => String(t || "").replace(/\{page\}/g, i + p.start).replace(/\{pages\}/g, pages.length + p.start - 1).replace(/\{file\}/g, stem(f)).replace(/\{date\}/g, new Date().toLocaleDateString("en-GB"));
      for (const [text, v] of [[fill(p.header), 30 / s.h], [fill(p.footer), 1 - 24 / s.h]]) {
        if (!text) continue;
        const line = await shape(d, text, p.size, false, cache),
          w = line.width / s.w,
          u = { left: 36 / s.w, center: 0.5 - w / 2, right: 1 - 36 / s.w - w }[p.align];
        drawRuns(page, line, { ...s.at(u, v), size: p.size, angle: s.r, color: color("#334155") });
      }
    }
  }),
  bookmarks: edit("_bookmarked", async (d, p) => {
    const list = String(p.list).split("\n").filter((l) => l.trim()).map((l) => {
      const m = /^\s*(\d+)\s*[|:\-–]\s*(.+?)\s*$/.exec(l);
      if (!m) throw fail("Write one bookmark per line, for example: 3 | Certificates", "BOOKMARK");
      return { page: +m[1], title: m[2].slice(0, 200) };
    });
    if (!list.length) throw fail("Add at least one bookmark.", "BOOKMARK");
    setBookmarks(d, list);
    return { note: list.length + " bookmarks. Existing bookmarks were replaced." };
  }),
  annotate: edit("_edited", async (d, p) => {
    if (U.isSigned(d)) throw fail("This PDF is digitally signed. Editing would break the signature.", "SIGNED");
    if (!p.objects.length) throw fail("Add at least one edit.", "EDIT");
    await drawObjects(d, p.objects);
    return { note: p.objects.length + " edits applied" };
  }),
  protect: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      if (!p.password && !p.owner) throw fail("Enter a password.", "PASSWORD");
      const b = await read(f);
      if (U.isSigned(await U.load(b))) throw fail("This PDF is digitally signed. Encrypting would break the signature.", "SIGNED");
      const owner = p.owner || require("node:crypto").randomBytes(24).toString("base64url");
      const r = await E.qpdf({ "in.pdf": b }, ["--encrypt", "--user-password=" + p.password, "--owner-password=" + owner, "--bits=256", "--print=" + (p.print ? "full" : "none"), "--modify=" + (p.modify ? "all" : "none"), "--extract=" + (p.copy ? "y" : "n"), "--", "@in.pdf", "@out.pdf"]);
      return { out: await ctx.emit(stem(f) + "_protected", ".pdf", r.bytes), note: "AES-256" + (p.password ? ", password needed to open" : ", opens without a password; permissions depend on the PDF viewer") };
    }),
  unlock: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => ({ out: await ctx.emit(stem(f) + "_unlocked", ".pdf", (await E.qpdf({ "in.pdf": await read(f) }, ["--password=" + p.password, "--decrypt", "@in.pdf", "@out.pdf"])).bytes), note: "Unlocked with the password you supplied" })),
  redact: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const by = new Map();
      for (const b of p.boxes) by.set(b.page, [...(by.get(b.page) || []), b]);
      if (!by.size) throw fail("Draw at least one area to redact.", "EDIT");
      return { out: await ctx.emit(stem(f) + "_redacted", ".pdf", await burn(await read(f), by)), note: by.size + " pages rebuilt as images. The covered content is permanently removed." };
    }),
  mask: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const kinds = kindsOf(p),
        bytes = await read(f),
        v = await E.openPdf(bytes),
        by = new Map(),
        n = {};
      if (!kinds.length) throw fail("Choose at least one kind of information.", "INPUT");
      try {
        for (let i = 1; i <= v.numPages; i++) {
          if (ctx.stopped()) throw fail("Cancelled", "CANCELLED");
          ctx.stage("Checking page " + i + " of " + v.numPages);
          const b = await findBoxes(v, i, kinds, "eng", p.keepLast);
          if (b.length) by.set(i, b);
          b.forEach((x) => (n[x.kind] = (n[x.kind] || 0) + 1));
        }
      } finally {
        await v.destroy();
      }
      if (!by.size) return { note: "Nothing found. No file was created. Check scans manually." };
      const verify = async (canvas) => {
        const w = await E.ocr("eng"),
          { data } = await w.recognize(canvas.toBuffer("image/png"), {}, { text: true });
        return !(await C.sensitive(data.text, kinds)).length;
      };
      return { out: await ctx.emit(stem(f) + "_masked", ".pdf", await burn(bytes, by, { verify })), note: "Removed: " + Object.entries(n).map(([k, x]) => k + " ×" + x).join(", ") + ". Checked again with OCR." };
    }),
  async sensitive({ files, p, ctx }) {
    const rows = [];
    for (const [i, f] of files.entries()) {
      ctx.progress({ done: i, total: files.length, file: path.basename(f) });
      const v = await E.openPdf(await read(f));
      try {
        for (let n = 1; n <= v.numPages && !ctx.stopped(); n++) {
          const c = {};
          let source = "";
          for (const b of await findBoxes(v, n, kindsOf(p), "eng", false)) {
            c[b.kind] = (c[b.kind] || 0) + 1;
            source = b.source;
          }
          for (const [k, x] of Object.entries(c)) rows.push([path.basename(f), n, k, x, source === "ocr" ? "OCR. Verify manually." : "Embedded text"]);
        }
      } finally {
        await v.destroy();
      }
    }
    return { summary: rows.length ? "Sensitive information found" : "Nothing found", headers: ["File", "Page", "Type", "Count", "Source"], rows, notes: ["Values are not shown or logged."] };
  },
  "form-fill": edit("_filled", async (d, p) => {
    if (!d.catalog.getAcroForm()) throw fail("This PDF has no form fields.", "FORM");
    const form = d.getForm(),
      cache = {};
    let n = 0;
    for (const { name, value } of p.values) {
      const f = form.getFields().find((x) => x.getName() === name);
      if (!f) throw fail("Unknown field: " + name, "FORM");
      if (f.setText) {
        f.setText(String(value));
        f.updateAppearances(await fieldFont(d, String(value), cache));
      } else if (f.check) value === true || value === "true" ? f.check() : f.uncheck();
      else if (f.select && value) f.select(String(value));
      else continue;
      n++;
    }
    if (p.flatten) form.flatten();
    return { note: n + " fields filled" + (p.flatten ? " and flattened" : "") };
  }),
  "form-create": edit("_form", async (d, p) => {
    const form = d.getForm();
    for (const o of p.fields) {
      const page = d.getPages()[o.page - 1];
      if (!page) throw fail("A field refers to a missing page.", "PAGES");
      const box = { ...space(page).box(o.x, o.y, o.w, o.h), borderWidth: 1, borderColor: color("#64748b") };
      if (o.kind === "checkbox") form.createCheckBox(o.name).addToPage(page, box);
      else if (o.kind === "dropdown") {
        const f = form.createDropdown(o.name);
        f.addOptions(o.options);
        f.addToPage(page, box);
      } else if (o.kind === "radio") {
        const f = form.createRadioGroup(o.name),
          k = o.options.length;
        o.options.forEach((x, i) => f.addOptionToPage(x, page, { ...box, height: Math.min(box.height / k, 18) * 0.85, width: Math.min(box.height / k, 18) * 0.85, y: box.y + box.height - ((i + 1) * box.height) / k }));
      } else {
        const f = form.createTextField(o.name);
        if (o.kind === "date") f.setMaxLength(10);
        f.addToPage(page, box);
      }
    }
    return { note: p.fields.length + " fields added" };
  }),
  async "form-extract"({ files, ctx }) {
    const rows = [];
    for (const f of files) {
      const d = await U.load(await read(f));
      if (d.catalog.getAcroForm()) for (const x of formFields(d)) rows.push([path.basename(f), x.name, x.type, String(x.value)]);
    }
    const headers = ["File", "Field", "Type", "Value"];
    if (rows.length) await ctx.emit("Form_data", ".xlsx", await workbook([["Form data", [headers, ...rows], true]]));
    return { summary: rows.length + " fields extracted", headers, rows };
  },
  "scan-fix": ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const bytes = await read(f),
        v = await E.openPdf(bytes),
        src = await U.load(bytes),
        out = await PDFDocument.create();
      let turned = 0,
        straight = 0,
        blank = 0;
      if (U.isSigned(src)) throw fail("This PDF is digitally signed.", "SIGNED");
      try {
        for (let n = 1; n <= v.numPages; n++) {
          if (ctx.stopped()) throw fail("Cancelled", "CANCELLED");
          ctx.stage("Checking page " + n + " of " + v.numPages);
          const r = await E.renderPage(v, n, { scale: 200 / 72 }),
            text = (await E.pageLines(r.page)).length;
          if (p.blank && !text && (await inkRatio(r.canvas)) < 0.0004) {
            blank++;
            continue;
          }
          const png = r.canvas.toBuffer("image/png"),
            a = p.rotate && !text ? await upright(png, "eng") : 0;
          let input = a ? await sharp(png).rotate(a).png().toBuffer() : png;
          const k = p.deskew && !text ? await skew(input) : 0;
          if (Math.abs(k) >= 0.4) {
            // Straightening resamples the page, so it becomes a new image.
            input = await sharp(input).rotate(-k, { background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
            const img = await out.embedJpg(input);
            out.addPage([(img.width * 72) / 200, (img.height * 72) / 200]).drawImage(img, { x: 0, y: 0, width: (img.width * 72) / 200, height: (img.height * 72) / 200 });
            straight++;
            if (a) turned++;
            continue;
          }
          const [page] = await out.copyPages(src, [n - 1]);
          if (a) {
            page.setRotation(degrees((page.getRotation().angle + a) % 360));
            turned++;
          }
          out.addPage(page);
        }
      } finally {
        await v.destroy();
      }
      if (!out.getPageCount()) throw fail("Every page appears blank. No file was created.", "BLANK");
      return { out: await ctx.emit(stem(f) + "_cleaned", ".pdf", await U.save(out)), note: turned + " rotated, " + straight + " straightened, " + blank + " blank removed" };
    }),
  async quality({ files, ctx }) {
    const rows = [];
    for (const [i, f] of files.entries()) {
      ctx.progress({ done: i, total: files.length, file: path.basename(f) });
      const add = async (label, input, canvas) => {
        const s = await sharpness(input),
          blank = canvas && (await inkRatio(canvas)) < 0.0004;
        rows.push([path.basename(f), label, blank ? "Blank" : s < 60 ? "Blurred" : s < 140 ? "Check" : "Clear", Math.round(s)]);
      };
      if (/\.pdf$/i.test(f)) {
        const v = await E.openPdf(await read(f));
        for (let n = 1; n <= v.numPages && !ctx.stopped(); n++) {
          const r = await E.renderPage(v, n, { width: 1200 });
          await add(n, r.canvas.toBuffer("image/png"), r.canvas);
        }
        await v.destroy();
      } else await add("Image", await read(f));
    }
    return { summary: rows.filter((r) => r[2] !== "Clear").length + " pages need attention", headers: ["File", "Page", "Result", "Sharpness"], rows, notes: ["The score is a guide. Review marked pages before rejecting them."] };
  },
  async classify({ files, p, ctx }) {
    const rows = [];
    for (const [i, f] of files.entries()) {
      if (ctx.stopped()) break;
      ctx.progress({ done: i, total: files.length, file: path.basename(f) });
      let text = "",
        source = "Text";
      const v = await E.openPdf(await read(f));
      try {
        for (let n = 1; n <= Math.min(3, v.numPages); n++) text += (await E.pageLines(await v.getPage(n))).map((l) => l.text).join("\n") + "\n";
        if (text.trim().length < 30) {
          source = "OCR";
          text = (await ocrPage(v, 1, p.langs)).text;
        }
      } finally {
        await v.destroy();
      }
      const a = await C.analyse(text, path.basename(f)),
        id = a.ids.find((x) => x.kind === "enrollment")?.value || a.ids.find((x) => x.kind === "registration")?.value || "";
      let out = "";
      if (p.rename && a.category !== "unknown" && id) out = path.basename(await ctx.emit([id, a.student].filter(Boolean).join("_"), ".pdf", await read(f)));
      rows.push([path.basename(f), C.CATEGORIES[a.category], Math.round(a.confidence * 100) + "%", id, a.student, source, out || (p.rename ? "Needs review" : "")]);
    }
    return { summary: rows.filter((r) => r[1] !== "Unclassified").length + " of " + files.length + " classified", headers: ["File", "Category", "Confidence", "Identifier", "Student", "Source", "Named copy"], rows };
  },
  async compare({ files, ctx }) {
    if (files.length !== 2) throw fail("Choose exactly two PDFs.", "INPUT");
    const [A, B] = [await E.openPdf(await read(files[0])), await E.openPdf(await read(files[1]))],
      rows = [],
      out = await PDFDocument.create();
    let changed = 0;
    try {
      const total = Math.max(A.numPages, B.numPages);
      for (let n = 1; n <= total && !ctx.stopped(); n++) {
        ctx.progress({ done: n - 1, total, file: "Page " + n });
        const lines = async (d) => (n <= d.numPages ? (await E.pageLines(await d.getPage(n))).map((l) => l.text.replace(/\s+/g, " ").trim()) : []);
        const text = diffLines(await lines(A), await lines(B));
        (text || [["Changed", "Too much text to compare line by line"]]).forEach(([k, t]) => rows.push([n, k, t]));
        if (n > A.numPages || n > B.numPages) {
          rows.push([n, n > A.numPages ? "Page added" : "Page removed", ""]);
          changed++;
          continue;
        }
        const [p, q] = [await E.renderPage(A, n, { width: 1000 }), await E.renderPage(B, n, { width: 1000 })];
        const h = Math.max(p.canvas.height, q.canvas.height),
          norm = (c) => sharp(c.toBuffer("image/png")).greyscale().resize(1000, h, { fit: "contain", position: "top", background: "#fff" }).raw().toBuffer();
        const [x, y] = [await norm(p.canvas), await norm(q.canvas)],
          rgbData = Buffer.alloc(1000 * h * 3);
        let diff = 0;
        for (let i = 0; i < x.length; i++) {
          const d = Math.abs(x[i] - y[i]) > 48,
            v = 255 - ((255 - y[i]) >> 1);
          rgbData[i * 3] = d ? 220 : v;
          rgbData[i * 3 + 1] = d ? 30 : v;
          rgbData[i * 3 + 2] = d ? 60 : v;
          if (d) diff++;
        }
        const ratio = diff / x.length;
        if (ratio > 0.00002) {
          changed++;
          rows.push([n, "Visual difference", (ratio * 100).toFixed(3) + "% of the page"]);
          const img = await out.embedJpg(await sharp(rgbData, { raw: { width: 1000, height: h, channels: 3 } }).jpeg({ quality: 85 }).toBuffer());
          out.addPage([595, (595 * h) / 1000]).drawImage(img, { x: 0, y: 0, width: 595, height: (595 * h) / 1000 });
        }
      }
    } finally {
      await A.destroy();
      await B.destroy();
    }
    if (out.getPageCount()) await ctx.emit("Comparison_" + stem(files[0]), ".pdf", await U.save(out));
    if (rows.length) await ctx.emit("Comparison_" + stem(files[0]), ".xlsx", await workbook([["Differences", [["Page", "Change", "Text"], ...rows], true]]));
    return { summary: rows.length ? changed + " pages differ" : "No differences found", headers: ["Page", "Change", "Text"], rows };
  },
  ...require("./sign.cjs").ops({ eachPdf, read, stem }),
};
module.exports = { ops, pageList, formFields, workbook, drawObjects, space, sharpness, skew, burn, findBoxes };
