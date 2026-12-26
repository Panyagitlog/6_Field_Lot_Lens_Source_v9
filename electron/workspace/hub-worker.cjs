"use strict";
// Reads the index and documents in a separate process. One instance scans, another answers the interface, so
// browsing stays responsive during a scan and a damaged document can only stop this process.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Access } = require("./access.cjs");
const { Hub, TYPES } = require("./hub-index.cjs");
const { detect } = require("./detect.cjs");
const E = require("./engines.cjs");
const access = new Access({});
let hub,
  stopped = false,
  last = 0;
const send = (m) => process.connected && process.send(m);
const db = () => {
  if (!hub) throw Object.assign(Error("The search index is not open."), { code: "INDEX_CLOSED" });
  return hub;
};
const sharp = (...a) => require("./compress.cjs").sharp(...a);
const docs = new Map(); // Two open PDFs, so paging does not read the file again.
async function pdf(file) {
  const st = await fsp.stat(file),
    k = file + "|" + st.mtimeMs;
  if (!docs.has(k)) {
    if (st.size > 400 * 1048576) throw E.fail("This PDF is too large to preview.", "TOO_LARGE");
    if (docs.size >= 2) {
      const [old, d] = docs.entries().next().value;
      docs.delete(old);
      d.then((x) => x.destroy()).catch(() => {});
    }
    const p = fsp.readFile(file).then((b) => E.openPdf(b));
    p.catch(() => docs.delete(k));
    docs.set(k, p);
  }
  return docs.get(k);
}
const thumbs = new Map(); // Memory only. Document pictures are never cached on disk.
async function image(file, max, quality = 78) {
  let input = file;
  if (/\.bmp$/i.test(file)) {
    const b = require("./bmp.cjs").decodeBmp(await fsp.readFile(file));
    if (!b) throw E.fail("This image cannot be previewed.", "PREVIEW");
    return sharp(b.data, { raw: { width: b.width, height: b.height, channels: b.channels } }).resize(max, max, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality }).toBuffer({ resolveWithObject: true });
  }
  return sharp(input, { limitInputPixels: 300e6 }).rotate().resize(max, max, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality }).toBuffer({ resolveWithObject: true });
}
const entry = (f, st, dir) => ({ folder: dir, path: f, name: path.basename(f), dir, size: dir ? 0 : st.size, modified: Math.round(st.mtimeMs), ext: dir ? "" : path.extname(f).slice(1).toLowerCase() });
const ops = {
  async browse({ dir }) {
    dir = access.assertRead(dir);
    let list;
    try {
      list = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      throw E.fail(e.code === "ENOENT" ? "This folder is offline or was moved." : "Windows denied access to this folder.", e.code === "ENOENT" ? "NAS_OFFLINE" : "PERMISSION_DENIED");
    }
    const known = hub ? hub.inFolder(dir) : new Map(),
      { key } = require("./access.cjs");
    const all = list.filter((e) => !e.isSymbolicLink() && !/^(~\$|\.|\$|thumbs\.db$|desktop\.ini$)/i.test(e.name) && !access.restricted().some((r) => key(r) === key(path.join(dir, e.name)))),
      items = [];
    const cap = all.slice(0, 5000);
    for (let i = 0; i < cap.length; i += 32)
      for (const x of await Promise.all(cap.slice(i, i + 32).map(async (e) => { const f = path.join(dir, e.name); const st = await fsp.stat(f).catch(() => null); return st && entry(f, st, e.isDirectory()); })))
        if (x) items.push({ ...x, info: known.get(key(x.path)) || null });
    return { dir, items, total: all.length, truncated: all.length > cap.length, writable: access.inWorkspace(dir), parent: access.canRead(path.dirname(dir)) && path.dirname(dir) !== dir ? path.dirname(dir) : null };
  },
  search: (q) => db().search(q),
  details({ path: f }) {
    f = access.assertRead(f);
    const st = fs.statSync(f);
    return { ...entry(f, st, st.isDirectory()), created: Math.round(st.birthtimeMs), info: hub ? hub.info(f) : null, writable: access.inWorkspace(f) };
  },
  async thumb({ path: f, size = 220 }) {
    f = access.assertRead(f);
    const st = await fsp.stat(f),
      k = f + "|" + st.mtimeMs + "|" + size;
    if (thumbs.has(k)) return thumbs.get(k);
    const ext = path.extname(f).slice(1).toLowerCase();
    let data = null;
    if (ext === "pdf" && st.size < 60 * 1048576) {
      const d = await E.openPdf(await fsp.readFile(f));
      try {
        data = (await E.renderPage(d, 1, { width: size })).canvas.toBuffer("image/jpeg", 74);
      } finally {
        await d.destroy();
      }
    } else if (TYPES.image.includes(ext) && st.size < 80 * 1048576) data = (await image(f, size, 74)).data;
    if (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value);
    thumbs.set(k, data);
    return data;
  },
  async page({ path: f, page = 1, width = 1000 }) {
    f = access.assertRead(f);
    if (!/\.pdf$/i.test(f)) {
      const r = await image(f, width);
      return { data: r.data, width: r.info.width, height: r.info.height, pages: 1 };
    }
    const d = await pdf(f);
    if (page < 1 || page > d.numPages) throw E.fail("This PDF has " + d.numPages + " pages.", "PAGES");
    const r = await E.renderPage(d, page, { width });
    return { data: r.canvas.toBuffer("image/jpeg", 82), width: r.canvas.width, height: r.canvas.height, pageWidth: r.width, pageHeight: r.height, pages: d.numPages };
  },
  async preview({ path: f }) {
    f = access.assertRead(f);
    const st = await fsp.stat(f),
      ext = path.extname(f).slice(1).toLowerCase(),
      { kind, family } = await detect(f);
    if (family === "pdf") return { kind: "pdf", pages: (await pdf(f)).numPages };
    if (family === "image") return { kind: "image" };
    if (st.size > 60 * 1048576) return { kind: "none", note: "This file is too large to preview." };
    if (["xlsx", "ods"].includes(kind) || TYPES.excel.includes(ext)) {
      if (family === "office" && require("./compress.cjs").zipSize(await fsp.readFile(f)) > 300 * 1048576) return { kind: "none", note: "The unpacked workbook is too large to preview." };
      // Values only. Formulas are not calculated and macros are never loaded.
      const X = require("xlsx"),
        b = X.read(await fsp.readFile(f), { type: "buffer", sheetRows: 201, cellFormula: false, cellHTML: false, bookVBA: false, codepage: 65001 });
      return { kind: "table", sheets: b.SheetNames.slice(0, 20).map((name) => ({ name, rows: X.utils.sheet_to_json(b.Sheets[name], { header: 1, raw: false, defval: "", blankrows: false }).slice(0, 200).map((r) => r.slice(0, 40)) })) };
    }
    if (family === "office") return { kind: "text", text: (await require("./hub-index.cjs").extract(f, kind === "zip" ? ext : kind)).text.replace(/\n{3,}/g, "\n\n").slice(0, 60000), note: "Text preview. Layout is not shown." };
    if (family === "text") {
      const fd = await fsp.open(f);
      try {
        const { buffer, bytesRead } = await fd.read(Buffer.alloc(200000), 0, 200000, 0);
        return { kind: "text", text: buffer.toString("utf8", 0, bytesRead), note: st.size > 200000 ? "First 200 KB" : "" };
      } finally {
        await fd.close();
      }
    }
    if (kind === "zip") return { kind: "list", rows: (await require("./detect.cjs").zipNames(f)).slice(0, 1000) };
    return { kind: "none", note: "No preview for this file type." };
  },
  /** Text of every page for AI Legal Agent. Pages without text are read with OCR. */
  async contract({ path: f, langs = "eng" }) {
    f = access.assertRead(f);
    if ((await fsp.stat(f)).size > 200 * 1048576) throw E.fail("This document is larger than 200 MB.", "TOO_LARGE");
    const kind = path.extname(f).slice(1).toLowerCase();
    if (kind !== "pdf") return { pages: [(await require("./hub-index.cjs").extract(f, kind)).text], scanned: 0 };
    const d = await E.openPdf(await fsp.readFile(f)), out = [];
    let scanned = 0;
    try {
      if (d.numPages > 300) throw E.fail("This document has more than 300 pages. Split it first.", "PAGES");
      for (let n = 1; n <= d.numPages; n++) {
        let t = (await E.pageLines(await d.getPage(n))).map((l) => l.text).join("\n");
        if (t.replace(/\s/g, "").length < 20) {
          tick({ stage: "Reading scanned pages", done: n - 1, total: d.numPages });
          const { canvas } = await E.renderPage(d, n, { scale: 200 / 72 });
          t = (await (await E.ocr(langs)).recognize(canvas.toBuffer("image/png"), {}, { text: true })).data.text;
          scanned++;
        }
        out.push(t);
      }
    } finally { await d.destroy(); await E.closeOcr(); }
    return { pages: out, scanned };
  },
  async fields({ path: f }) {
    f = access.assertRead(f);
    const d = await require("./pdfutil.cjs").load(await fsp.readFile(f));
    return d.catalog.getAcroForm() ? require("./pdfops.cjs").formFields(d) : [];
  },
  /** Expand picked folders to supported files, in natural order. */
  async expand({ paths, accept }) {
    const out = [],
      ok = new Set(accept || []);
    const add = async (p, depth) => {
      if (out.length >= 5000) return;
      const st = await fsp.lstat(p).catch(() => null);
      if (!st || st.isSymbolicLink()) return;
      if (st.isDirectory()) {
        if (depth > 6 || access.isRestricted(p)) return;
        for (const n of (await fsp.readdir(p).catch(() => [])).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) if (!/^(~\$|\.)/.test(n)) await add(path.join(p, n), depth + 1);
      } else if (!ok.size || ok.has(path.extname(p).slice(1).toLowerCase())) out.push(entry(p, st, false));
    };
    for (const p of paths) await add(access.assertRead(p), 0);
    return out;
  },
  lastScan: () => db().db.prepare("SELECT COALESCE(MAX(finished),0) t FROM scans WHERE state='completed'").get().t,
  analytics: () => db().analytics(),
  suggest: ({ paths }) => db().suggest(paths.map((p) => access.assertRead(p))),
  check: () => db().check(),
  async scan({ root, force }) {
    stopped = false;
    db().resume();
    const r = await db().scan(root, { force, stopped: () => stopped, progress: tick });
    await E.closeOcr();
    return r;
  },
  duplicates() {
    stopped = false;
    return db().duplicates({ stopped: () => stopped, progress: tick });
  },
};
function tick(p) {
  if (Date.now() - last < 200) return;
  last = Date.now();
  send({ progress: p });
}
process.on("message", async (m) => {
  if (m.stop) return void (stopped = true);
  if (m.setup) {
    access.configure(m.setup.config);
    access.files = new Set(m.setup.files);
    access.dirs = new Set(m.setup.dirs);
    if (m.setup.db && !hub)
      try {
        hub = new Hub({ file: m.setup.db, access });
      } catch (e) {
        send({ indexError: e.message });
      }
    if (hub && m.setup.enforce) access.fresh().then(() => hub.enforce());
    return;
  }
  try {
    if (!Object.hasOwn(ops, m.op)) throw Error("Unknown operation.");
    await access.fresh();
    send({ id: m.id, result: await ops[m.op](m.args || {}) });
  } catch (e) {
    send({ id: m.id, error: { message: e.message, code: e.code || "ERROR" } });
  }
});
process.on("disconnect", () => process.exit(0));
