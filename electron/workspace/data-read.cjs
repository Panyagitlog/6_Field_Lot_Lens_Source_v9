"use strict";
// Reads a file and finds the real tables in it: titles, header rows, totals, repeated headers, blank areas. The file is only read. Macros never run.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { show, kindOf, isMissing, isError, head, byId } = require("./data-mean.cjs");
const TYPES = ["xlsx", "xls", "xlsb", "xlsm", "ods", "csv", "tsv", "txt", "json", "xml", "parquet", "sqlite", "db"], MAX = 300 * 1048576, CELLS = 40e6;
const fail = (m, code = "FILE") => Object.assign(Error(m), { code });
const letter = (c) => { let s = ""; for (c++; c; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };
const place = (r, c) => letter(c) + (r + 1);
function workbook(file) {
  const X = require("xlsx"), w = X.read(fs.readFileSync(file), { dense: true, cellFormula: true, cellNF: true, cellHTML: false, cellText: false, cellDates: false, bookVBA: false }), shift = w.Workbook?.WBProps?.date1904 ? 1462 : 0, dates = new Map(), sheets = [];
  const isDate = (z) => { let x = dates.get(z); if (x === undefined) dates.set(z, (x = typeof z === "string" && z !== "General" && X.SSF.is_date(z))); return x; };
  w.SheetNames.forEach((name, i) => {
    const s = w.Sheets[name], src = s["!data"] || s, rows = [], formulas = [], money = new Map(); let n = 0;
    for (const key of Object.keys(src)) { const r = +key; if (!Number.isInteger(r)) continue; const from = src[r], to = []; if (!from) continue;
      for (let c = 0; c < from.length; c++) { const x = from[c]; if (!x) continue; if (x.f) formulas.push({ r, c, f: x.f, v: x.t === "e" ? X.utils.format_cell({ ...x, w: undefined }) || "#ERROR!" : undefined, array: !!x.F }); if (x.v === undefined || x.v === null) continue;
        if (++n > CELLS) throw fail("This workbook is too large for one computer. Split it into smaller files.");
        if (x.t === "e") to[c] = { e: x.w || { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A" }[x.v] || "#ERROR!" };
        else if (x.t === "n") { if (isDate(x.z)) { const v = x.v + shift; to[c] = v >= 1 && v < 110000 ? new Date(Math.round((v + (v < 60 ? 1 : 0) - 25569) * 86400) * 1000) : X.SSF.format(x.z, x.v); } else if (/^0{2,}$/.test(x.z || "")) to[c] = String(x.v).padStart(x.z.length, "0"); else { to[c] = x.v; if (x.z && x.z !== "General") { const m = /%/.test(x.z) ? "%" : /₹|\[\$₹|Rs/i.test(x.z) ? "₹" : /€/.test(x.z) ? "€" : /£/.test(x.z) ? "£" : /\$(?!-)/.test(x.z.replace(/\[\$[^\]]*\]/g, "")) ? "$" : ""; if (m) { const o = money.get(c) || {}; o[m] = (o[m] || 0) + 1; money.set(c, o); } } } }
        else to[c] = x.v; }
      rows[r] = to; }
    sheets.push({ name, hidden: !!w.Workbook?.Sheets?.[i]?.Hidden, rows, formulas, merges: s["!merges"] || [], formats: Object.fromEntries(money) });
  });
  return sheets;
}
const utf8 = (b) => { try { new TextDecoder("utf-8", { fatal: true }).decode(b, { stream: true }); return true; } catch { return false; } };
const lit = (s) => "'" + String(s).replaceAll("'", "''") + "'";
async function flat(file, db, ext) {
  const h = fs.openSync(file, "r"), b = Buffer.alloc(Math.min(fs.fstatSync(h).size, 4 << 20)); fs.readSync(h, b, 0, b.length, 0); fs.closeSync(h);
  if (!b.length) throw fail("This file is empty.");
  const code = b[0] === 0xff && b[1] === 0xfe ? "utf-16" : utf8(b) ? "utf-8" : "latin-1";
  const text = new TextDecoder(code === "utf-16" ? "utf-16le" : code === "utf-8" ? "utf-8" : "windows-1252").decode(b), sep = ext === "tsv" ? "\t" : best(text);
  // A small file is read here, because Windows-1252 signs such as ₹-like quotes stay correct. DuckDB reads the large ones.
  if (b.length < 4 << 20) return [{ name: path.parse(file).name, rows: split(text, sep) }];
  const r = await db.run(`select * from read_csv(${lit(file)}, all_varchar=true, header=false, delim=${lit(sep)}, quote='"', escape='"', null_padding=true, strict_mode=false, ignore_errors=false, encoding=${lit(code)}, max_line_size=4000000, parallel=false)`);
  return [{ name: path.parse(file).name, rows: await all(r) }];
}
async function all(r) { const out = []; for (;;) { const c = await r.fetchChunk(); if (!c || !c.rowCount) return out; for (const x of c.getRows()) { for (let i = 0; i < x.length; i++) x[i] = plain(x[i]); out.push(x); } if (out.length * (out[0]?.length || 1) > CELLS) throw fail("This file is too large for one computer. Split it into smaller files."); } }
/** A value of DuckDB or SQLite as a plain cell value. */
function plain(v) { if (v === null || v === undefined || v === "") return null; if (typeof v === "bigint") return Math.abs(Number(v)) < 1e15 ? Number(v) : String(v); if (typeof v !== "object") return v; if (v instanceof Uint8Array) return "(binary)"; if ("micros" in v) return new Date(Number(v.micros / 1000n)); if ("days" in v && Object.keys(v).length === 1) return new Date(v.days * 864e5); if ("scale" in v) return Number(v.toString()); return String(v); }
const best = (t) => { const l = t.split(/\r?\n/, 25).filter(Boolean); return [",", ";", "\t", "|"].map((d) => { const n = l.map((x) => x.replace(/"[^"]*"/g, "").split(d).length - 1), m = [...n].sort((a, b) => a - b)[n.length >> 1]; return [d, m ? m * 10 - n.filter((x) => x !== m).length : 0]; }).sort((a, b) => b[1] - a[1])[0][0]; };
function split(t, d) {
  const rows = []; let row = [], i = t.charCodeAt(0) === 0xfeff ? 1 : 0, n = 0; const end = t.length;
  while (i <= end) {
    let v = "";
    if (t[i] === '"') { i++; for (;;) { const q = t.indexOf('"', i); if (q < 0) { v += t.slice(i); i = end; break; } v += t.slice(i, q); i = q + 1; if (t[i] === '"') { v += '"'; i++; } else break; } }
    let e = i; while (e < end && t[e] !== d && t[e] !== "\n" && t[e] !== "\r") e++;
    v += t.slice(i, e); row.push(v === "" ? null : v); i = e;
    if (++n > CELLS) throw fail("This file is too large for one computer.");
    if (t[i] === d) { i++; continue; }
    rows.push(row); row = []; if (i >= end) break; if (t[i] === "\r" && t[i + 1] === "\n") i++; i++; if (i >= end) break;
  }
  return rows;
}
/** Records as rows. A nested group becomes "group.field"; a list becomes text. */
function records(list) {
  const cols = new Map(), flatten = (o, pre, to, deep) => { for (const [k, v] of Object.entries(o)) { const key = pre + k; if (v && typeof v === "object" && !Array.isArray(v) && deep < 3) flatten(v, key + ".", to, deep + 1); else { if (!cols.has(key)) cols.set(key, cols.size); to[cols.get(key)] = Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? JSON.stringify(x) : x)).join(", ") : v === "" ? null : v; } } };
  const rows = list.map((o) => { const r = []; if (o && typeof o === "object" && !Array.isArray(o)) flatten(o, "", r, 0); else r[0] = o; return r; });
  return [[...cols.keys()], ...rows];
}
function json(file) {
  const t = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""); let d;
  try { d = JSON.parse(t); } catch { try { d = t.split(/\r?\n/).filter((x) => x.trim()).map((x) => JSON.parse(x)); } catch { throw fail("This JSON file is damaged."); } }
  const sheets = [], add = (name, l) => l.length && sheets.push({ name, rows: records(l), known: true });
  if (Array.isArray(d)) add(path.parse(file).name, d); else { for (const [k, v] of Object.entries(d)) if (Array.isArray(v) && v.some((x) => x && typeof x === "object")) add(k, v); if (!sheets.length) add(path.parse(file).name, [d]); }
  return sheets;
}
function xml(file) {
  const { DOMParser } = require("@xmldom/xmldom"), t = fs.readFileSync(file, "utf8"); if (/<!ENTITY/i.test(t)) throw fail("This XML file contains entity definitions and is not opened for safety.");
  const doc = new DOMParser({ errorHandler: { warning() {}, error() {}, fatalError() { throw fail("This XML file is damaged."); } } }).parseFromString(t, "text/xml"), kids = (n) => Array.from(n.childNodes || []).filter((x) => x.nodeType === 1);
  let top = null; const walk = (n, deep) => { const by = new Map(); for (const k of kids(n)) by.set(k.nodeName, [...(by.get(k.nodeName) || []), k]); for (const [name, l] of by) if (l.length > 1 && l.some((x) => kids(x).length || x.attributes?.length) && (!top || l.length > top.l.length)) top = { name, l }; if (deep < 6) for (const k of kids(n).slice(0, 200)) walk(k, deep + 1); };
  if (!doc?.documentElement) throw fail("This XML file is damaged."); walk(doc, 0); if (!top) throw fail("No list of records was found in this XML file.");
  const obj = (n, deep = 0) => { const o = {}; for (const a of Array.from(n.attributes || [])) if (!/^xmlns/.test(a.name)) o[a.name] = a.value; for (const k of kids(n)) o[k.nodeName] = kids(k).length && deep < 3 ? obj(k, deep + 1) : k.textContent.trim(); return o; };
  return [{ name: top.name, rows: records(top.l.map((x) => obj(x))), known: true }];
}
function sqlite(file) {
  const { DatabaseSync } = require("node:sqlite"), db = new DatabaseSync(file, { readOnly: true }), out = [];
  try { for (const { name } of db.prepare("select name from sqlite_master where type in ('table','view') and name not like 'sqlite_%' order by name").all()) { const s = db.prepare(`select * from "${name.replaceAll('"', '""')}"`); s.setReadBigInts(true); const cols = s.columns().map((c) => c.name), rows = [cols]; for (const r of s.iterate()) { rows.push(cols.map((c) => plain(r[c]))); if (rows.length * cols.length > CELLS) throw fail("This database is too large for one computer."); } out.push({ name, rows, known: true }); } }
  catch (e) { throw e.code === "FILE" ? e : fail("This database could not be read."); } finally { db.close(); }
  return out;
}
async function read(file, db) {
  const ext = path.extname(file).slice(1).toLowerCase(); if (!TYPES.includes(ext)) throw fail("This file type is not supported.");
  const s = fs.statSync(file); if (s.size > MAX) throw fail("This file is larger than 300 MB. Split it into smaller files.");
  try {
    if (["csv", "tsv", "txt"].includes(ext)) return await flat(file, db, ext);
    if (ext === "json") return json(file);
    if (ext === "xml") return xml(file);
    if (ext === "sqlite" || ext === "db") return sqlite(file);
    if (ext === "parquet") { const r = await db.run(`select * from read_parquet(${lit(file)})`); return [{ name: path.parse(file).name, rows: [r.columnNames(), ...(await all(r))], known: true }]; }
    return workbook(file);
  } catch (e) {
    if (e.code === "FILE") throw e;
    if (/password/i.test(e.message)) throw fail("This workbook has a password. Remove the password in Excel, then open it again.");
    throw fail("This file could not be read. It may be damaged or of another type than its name says.");
  }
}
const TOTAL = /^(?:grand\s*|sub\s*-?\s*)?totals?\b|^sum\b|^कुल|^एकूण/i, filled = (v) => v !== null && v !== undefined && v !== "" && !(typeof v === "string" && !v.trim());
/** Header words that the dictionary knows. */
const WORDS = new Set(Object.values(byId).flatMap((c) => c.words));
function looksHeader(rows, r, a, b, last) {
  const row = rows[r] || []; let text = 0, other = 0, known = 0, contrast = 0, again = 0; const seen = new Set();
  for (let c = a; c <= b; c++) { const v = row[c]; if (!filled(v)) continue; if (typeof v !== "string" || v.length > 90 || !/\p{L}|#/u.test(v)) { other++; continue; } text++; const h = head(v); seen.add(h); if (WORDS.has(h)) known++; let kinds = 0, n = 0; for (let k = r + 1; k <= Math.min(last, r + 25); k++) { const x = rows[k]?.[c]; if (!filled(x)) continue; n++; if (typeof x !== "string" || /\d/.test(x) !== /\d/.test(v)) kinds++; if (typeof x === "string" && head(x) === h) again++; } if (n && kinds / n > 0.6) contrast++; }
  const width = text + other; if (text < 1 || !width) return -9;
  return (text / width) * 2 + (seen.size / text) * 1 + Math.min(1.5, known * 0.6) + (contrast / width) * 2 - (other / width) * 4 - Math.min(2, again * 0.25);
}
/** Finds the tables of one sheet. */
function tables(sheet, at = 0) {
  const { rows, merges = [] } = sheet, out = []; let last = -1, right = -1; const used = [];
  for (let r = 0; r < rows.length; r++) { const x = rows[r]; if (!x) continue; for (let c = 0; c < x.length; c++) if (filled(x[c])) { last = r; if (c > right) right = c; used[c] = (used[c] || 0) + 1; } }
  if (last < 0) return out;
  if (sheet.known) return [make(sheet, { at, a: 0, b: right, head: [0], from: 1, to: last, title: "" })];
  // Side by side: an empty column separates two areas, unless both have exactly the same rows.
  const bands = []; for (let c = 0; c <= right; c++) if (used[c]) { if (bands.length && bands.at(-1)[1] === c - 1) bands.at(-1)[1] = c; else bands.push([c, c]); }
  const span = ([a, b]) => { let f = -1, l = -1, n = 0; for (let r = 0; r <= last; r++) { let k = 0; for (let c = a; c <= b; c++) if (filled(rows[r]?.[c])) k++; if (k) { n++; if (k >= Math.min(2, b - a + 1)) { if (f < 0) f = r; l = r; } } } return [f, l, n]; };
  const joined = []; for (const b of bands) { const p = joined.at(-1); if (p) { const x = span(p), y = span(b); if (b[1] === b[0] || p[1] === p[0] || (x[0] === y[0] && Math.abs(x[1] - y[1]) <= 1)) { p[1] = b[1]; continue; } } joined.push([...b]); }
  for (const [a, b] of joined) {
    const width = (r) => { let n = 0; const x = rows[r]; if (x) for (let c = a; c <= b; c++) if (filled(x[c])) n++; return n; }, w = []; for (let r = 0; r <= last; r++) w[r] = width(r);
    const usual = (() => { const s = w.filter(Boolean).sort((x, y) => x - y); return s[Math.floor(s.length * 0.6)] || 1; })();
    let r = 0;
    while (r <= last) {
      while (r <= last && !w[r]) r++; if (r > last) break;
      // The header is the best row among the first rows of the area.
      const start = r; let top = -1, score = 1.9; for (let k = r, n = 0; k <= last && n < 30; k++) { if (!w[k]) { if (score > 3.2) break; continue; } n++; if (w[k] < Math.max(b > a ? 2 : 1, Math.min(usual, w[k + 1] || usual) * 0.5)) continue; const s = looksHeader(rows, k, a, b, last) + (w[k] / (b - a + 1)) * 1.2 - n * 0.06; if (s > score + 0.001) { score = s; top = k; } }
      const headRows = []; let from;
      if (top < 0) { while (r <= last && w[r] < Math.max(1, usual * 0.5) && b > a) r++; from = r <= last ? r : start; } else {
        headRows.push(top); from = top + 1;
        // Rows above with groups, such as "Marks" over "Theory" and "Practical", are part of the header.
        for (let k = top - 1; k >= start && headRows.length < 3; k--) { const g = []; for (let c = a; c <= b; c++) if (filled(rows[k]?.[c])) g.push(c); if (!g.length || !g.every((c) => typeof rows[k][c] === "string") || !merges.some((m) => m.s.r <= k && m.e.r >= k && m.e.c > m.s.c && m.s.c >= a && m.e.c - m.s.c < (b - a) * 0.85) || (g.length < 2 && b - a > 3)) break; headRows.unshift(k); }
        // A row below that only fills the lower cells of a merged header.
        if (merges.some((m) => m.s.r === top && m.e.r > top) && looksHeader(rows, from, a, b, last) > 2 && merges.some((m) => m.s.r === top && m.e.c > m.s.c)) headRows.push(from++);
      }
      // The table goes on over blank rows until another header starts.
      let to = from - 1, k = from, gap = 0; const same = top >= 0 ? names(rows, headRows, merges, a, b).map(head).join("|") : "";
      for (; k <= last; k++) { if (!w[k]) { gap++; continue; } if (gap && top >= 0) { const s = looksHeader(rows, k, a, b, Math.min(last, k + 25)), next = names(rows, [k], merges, a, b).map(head).join("|"); if (next !== same && !repeats(rows, k, headRows, a, b) && s > 3.2 && w[k] >= 2 && w[k + 1]) break; if (w[k] === 1 && b > a + 1) { let n = k; while (n <= last && (w[n] === 1 || !w[n])) n++; if (n > last || looksHeader(rows, n, a, b, last) > 3.2) break; } } gap = 0; to = k; }
      if (to < from && top >= 0 && out.length && b > a) { r = k; continue; }
      const title = []; for (let q = start; q < (headRows[0] ?? from); q++) for (let c = a; c <= b; c++) if (filled(rows[q]?.[c])) title.push(show(rows[q][c]).trim());
      if (to >= from || top >= 0) out.push(make(sheet, { at: at + out.length, a, b, head: headRows, from, to, title: title.join(" · ").slice(0, 200) }));
      r = Math.max(k, to + 1);
      // Notes under the last table are no table.
      if (out.length) { let q = r; while (q <= last && w[q] <= 1) q++; if (q > last && b > a) { out.at(-1).notes = q - r - w.slice(r).filter((x) => !x).length; break; } }
    }
  }
  return out;
}
/** A row that repeats one of the header rows, as printed reports do on every page. */
const repeats = (rows, r, headRows, a, b) => headRows.some((h) => { let n = 0; for (let c = a; c <= b; c++) { const v = rows[r]?.[c]; if (!filled(v)) continue; if (typeof v !== "string" || typeof rows[h]?.[c] !== "string" || v.trim() !== rows[h][c].trim()) return false; n++; } return n > 0 && n >= Math.min(2, b - a + 1); });
function names(rows, headRows, merges, a, b) {
  const seen = new Map(), out = [];
  for (let c = a; c <= b; c++) {
    const parts = []; for (const r of headRows) { let v = rows[r]?.[c]; if (!filled(v)) { const m = merges.find((x) => x.s.r <= r && x.e.r >= r && x.s.c <= c && x.e.c >= c && (r !== headRows.at(-1) || x.s.r === r || headRows.length === 1)); if (m && m.e.c > m.s.c) v = rows[m.s.r]?.[m.s.c]; } if (filled(v)) { const t = show(v).replace(/\s+/g, " ").trim(); if (parts.at(-1) !== t) parts.push(t); } }
    let n = parts.join(" ").slice(0, 120) || "Column " + letter(c); const k = n.toLowerCase(), i = (seen.get(k) || 0) + 1; seen.set(k, i); if (i > 1) n += " (" + i + ")"; out.push(n);
  }
  return out;
}
function make(sheet, { at, a, b, head: headRows, from, to, title }) {
  const { rows, merges = [] } = sheet, cols = names(rows, headRows, merges, a, b), data = [], index = [], totals = [], repeated = []; let blank = 0;
  for (let r = from; r <= to; r++) {
    const x = rows[r] || [], y = new Array(b - a + 1); let n = 0, first = null, nums = 0; for (let c = a; c <= b; c++) { let v = x[c]; if (v === undefined || v === "") v = null; y[c - a] = v; if (filled(v)) { n++; if (first === null) first = v; if (typeof v === "number") nums++; } }
    if (!n) { blank++; continue; }
    if (repeats(rows, r, headRows, a, b)) { repeated.push(r + 1); continue; }
    if (typeof first === "string" && TOTAL.test(first.trim()) && (nums || n === 1) && n <= Math.max(2, cols.length * 0.75)) { totals.push(r + 1); continue; }
    data.push(y); index.push(r + 1);
  }
  // Columns without a heading and without a value belong to another table of the sheet.
  for (let i = cols.length - 1; i > 0 && /^Column [A-Z]+$/.test(cols[i]) && !data.some((y) => filled(y[i])); i--) { cols.pop(); for (const y of data) y.length = cols.length; }
  const keys = cols.map(head).filter((h) => h && !/^column [a-z]+$/.test(h)).sort();
  return { id: String(at), sheet: sheet.name, hidden: !!sheet.hidden, title, header: headRows.map((r) => r + 1), names: cols, rows: data, index, left: a, range: place(headRows[0] ?? from, a) + ":" + place(Math.max(to, from - 1), a + cols.length - 1), blank, totals, repeated, notes: 0, formats: sheet.formats || {}, keys, print: crypto.createHash("sha256").update(keys.join("|")).digest("hex").slice(0, 24) };
}
/** A1 references as distances, so the same formula in every row gives the same text. */
const relative = (f, r, c) => f.replace(/"[^"]*"|'[^']*'!|(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\w(])/g, (m, dc, col, dr, row) => { if (!col) return m; let n = 0; for (const x of col) n = n * 26 + x.charCodeAt(0) - 64; return "R" + (dr ? row : "[" + (row - 1 - r) + "]") + "C" + (dc ? n : "[" + (n - 1 - c) + "]"); });
/** Formula Doctor: errors, a formula that differs from its column, a typed value in a formula column, links to other files. */
function formulas(sheets, list) {
  const out = []; let total = 0;
  for (const s of sheets) {
    if (!s.formulas?.length) continue; total += s.formulas.length; const by = new Map(), say = (kind, r, c, text, more) => out.push({ kind, sheet: s.name, cell: place(r, c), row: r + 1, text, c, ...more });
    for (const x of s.formulas) { if (!by.has(x.c)) by.set(x.c, []); by.get(x.c).push(x); const v = s.rows[x.r]?.[x.c]; if (isError(v)) say("error", x.r, x.c, "Result " + v.e, { formula: x.f }); if (/\[[^\]]+\][^!]*!|\[\d+\]/.test(x.f)) say("link", x.r, x.c, "Reads another workbook", { formula: x.f }); }
    for (const [c, l] of by) { if (l.length < 4) continue; const n = new Map(); for (const x of l) { x.k = relative(x.f, x.r, x.c); n.set(x.k, (n.get(x.k) || 0) + 1); } const [k, m] = [...n].sort((p, q) => q[1] - p[1])[0]; if (m / l.length < 0.6) continue; const usual = l.find((x) => x.k === k); for (const x of l) if (x.k !== k && !TOTAL.test(show(s.rows[x.r]?.find(filled)))) say("differs", x.r, x.c, "Differs from the other formulas in this column", { formula: x.f, usual: usual.f, from: place(usual.r, usual.c) });
      const own = new Set(l.map((x) => x.r)), t = list.find((q) => q.sheet === s.name && c >= q.left && c < q.left + q.names.length); if (t) for (const row of t.index) { const r = row - 1; if (r >= l[0].r && r <= l.at(-1).r && !own.has(r) && filled(s.rows[r]?.[c])) say("typed", r, c, "A typed value where the other rows have a formula", { usual: usual.f, from: place(usual.r, usual.c), value: show(s.rows[r][c]) }); } }
  }
  // For each column of a table: the rows with a formula, the usual formula, and the rows to check.
  for (const t of list) { const s = sheets.find((x) => x.name === t.sheet); if (!t.formulas.length || !s) continue; const inside = new Set(t.index); t.calc = {}; for (const f of s.formulas) { const j = f.c - t.left; if (j < 0 || j >= t.names.length || !inside.has(f.r + 1)) continue; const o = (t.calc[j] ||= { rows: [], odd: [], kinds: {}, usual: f.f, from: place(f.r, f.c) }); o.rows.push(f.r + 1); } for (const x of out) { const o = x.sheet === t.sheet && t.calc[x.c - t.left]; if (!o || !inside.has(x.row)) continue; if (x.usual) { o.usual = x.usual; o.from = x.from; } o.odd.push(x.row); o.kinds[x.kind] = (o.kinds[x.kind] || 0) + 1; } }
  return { total, list: out.slice(0, 5000), found: out.length };
}
/** Everything that is known about a file after it was read. */
function dna(sheets) { const list = []; for (const s of sheets) { const t = tables(s, list.length); s.formulas ||= []; for (const x of t) { const cols = new Set(); for (const f of s.formulas) if (f.r + 1 >= (x.index[0] || 0) && f.r + 1 <= (x.index.at(-1) || 0) && f.c >= x.left && f.c < x.left + x.names.length) cols.add(f.c - x.left); x.formulas = [...cols]; } list.push(...t); } return { tables: list, formulas: formulas(sheets, list), empty: sheets.filter((s) => !list.some((t) => t.sheet === s.name)).map((s) => s.name) }; }
module.exports = { TYPES, read, dna, tables, split, best, all, lit, letter, fail, isMissing, kindOf };
