"use strict";
// Cleans and checks values. Pure functions, no eval: a formula column only carries its formula text for the publisher.
// Dates are returned as JS Date at UTC midnight (Date.UTC(y, m, d)), so the publisher can write them as real Excel dates
// (exceljs treats a Date as UTC) with the format dd/mm/yyyy. Full Aadhaar numbers never appear in messages: use mask().
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());

// Verhoeff tables (dihedral group D5): multiplication d, permutation p, inverse inv.
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const INV = [0,4,3,2,1,5,6,7,8,9];
/** True when the last digit is the correct Verhoeff check digit of the others. */
function verhoeff(digits) { const s = String(digits); if (!/^\d+$/.test(s)) return false; let c = 0; for (let i = 0; i < s.length; i++) c = D[c][P[i % 8][+s[s.length - 1 - i]]]; return c === 0; }
/** The check digit to append to `digits`. */
function verhoeffDigit(digits) { const s = String(digits); let c = 0; for (let i = 0; i < s.length; i++) c = D[c][P[(i + 1) % 8][+s[s.length - 1 - i]]]; return INV[c]; }

/** Hides all but the last 4 characters: Aadhaar "XXXX XXXX 1234", mobile "XXXXXX3210", email "r***@gmail.com". */
function mask(value, type = "aadhaar") {
  if (blank(value)) return "";
  const s = value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "number" ? (Number.isInteger(value) ? String(value) : String(value)) : String(value).trim();
  if (type === "aadhaar") { const d = s.replace(/[\s-]/g, ""); if (/^\d{12}$/.test(d)) return "XXXX XXXX " + d.slice(8); return d.length > 4 ? "X".repeat(d.length - 4) + d.slice(-4) : "XXXX"; }
  if (type === "mobile") { const d = s.replace(/\D/g, ""); return d.length > 4 ? "X".repeat(d.length - 4) + d.slice(-4) : "XXXX"; }
  if (type === "email") { const at = s.indexOf("@"); return at > 0 ? s[0] + "***" + s.slice(at) : "***"; }
  return s;
}

// ---------- Dates ----------
const utc = (y, m, d) => { const t = Date.UTC(y, m - 1, d), x = new Date(t); if (y < 1000) x.setUTCFullYear(y); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? new Date(x.getTime()) : null; };
const year2 = (y) => { if (y >= 100) return y; const now = new Date().getUTCFullYear() % 100; return y <= now ? 2000 + y : 1900 + y; };
/** An Excel serial (1900 system) as a UTC date. Serial 60 is Excel's 29 Feb 1900, which never existed. */
function serial(n) {
  const s = Math.floor(n); if (!(s >= 1 && s <= 2958465)) return { error: "is not a valid Excel date number" };
  if (s === 60) return { error: "is 29 Feb 1900, a date that does not exist (Excel 1900 leap-year error)" };
  return { date: new Date(Date.UTC(1899, 11, s < 60 ? 31 : 30) + s * 864e5) };
}
/** { date } or { error } — the reason is shown to employees. order: "DMY" | "MDY" | "YMD" for ambiguous forms such as 05/03/2001. */
function readDate(v, order = "DMY") {
  if (blank(v)) return { error: "is empty" };
  if (v instanceof Date) {
    if (isNaN(v)) return { error: "is not a valid date" };
    // A Date made at local midnight (another library) keeps its local day; otherwise the UTC day counts.
    const local = !v.getHours() && !v.getMinutes() && !v.getSeconds() && (v.getUTCHours() || v.getUTCMinutes());
    return { date: local ? new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())) : new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate())) };
  }
  if (typeof v === "number") return Number.isFinite(v) ? serial(v) : { error: "is not a valid date" };
  if (typeof v === "boolean") return { error: "is not a date" };
  let t = String(v).trim().replace(/^'/, "").replace(/[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:am|pm)?\s*(?:z|[+-]\d{2}:?\d{2})?$/i, "").replace(/\s+/g, " ");
  let m, y, mo, d;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t))) {
    let a = +m[1], b = +m[2]; y = year2(+m[3]);
    if (a > 12 && b <= 12) [d, mo] = [a, b]; else if (b > 12 && a <= 12) [mo, d] = [a, b]; else if (order === "MDY") [mo, d] = [a, b]; else [d, mo] = [a, b];
  } else if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[-\s/.]*([a-z]{3,9})\.?[-\s/.,]+(\d{4}|\d{2})$/i.exec(t))) { d = +m[1]; mo = month(m[2]); y = year2(+m[3]); }
  else if ((m = /^([a-z]{3,9})\.?[-\s/.]+(\d{1,2})(?:st|nd|rd|th)?,?[-\s/.]+(\d{4})$/i.exec(t))) { mo = month(m[1]); d = +m[2]; y = +m[3]; }
  else if ((m = /^(\d{4})[-\s]([a-z]{3,9})[-\s](\d{1,2})$/i.exec(t))) { y = +m[1]; mo = month(m[2]); d = +m[3]; }
  else if ((m = /^(19|20)(\d{2})(\d{2})(\d{2})$/.exec(t))) [y, mo, d] = [+(m[1] + m[2]), +m[3], +m[4]];
  else if (/^\d{1,5}(\.\d+)?$/.test(t)) return serial(+t); // a serial number typed or exported as text
  else return { error: "is not a date" };
  if (!mo) return { error: "has a month name that is not known" };
  const r = utc(y, mo, d); return r ? { date: r } : { error: "is a date that does not exist" };
}
function month(s) { const i = MONTHS.indexOf(s.slice(0, 3).toLowerCase()); if (i < 0) return 0; const full = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][i]; const w = s.toLowerCase(); return w.length <= 3 || full.startsWith(w) || (w === "sept") ? i + 1 : 0; }
/** parseDate(v, order) → Date at UTC midnight, or null when the value is no date or a date that does not exist (31/02/2001). */
const parseDate = (v, order) => readDate(v, order).date || null;
const ymd = (d) => d.toISOString().slice(0, 10), show = (d) => { const s = ymd(d); return s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4); };

// ---------- Aadhaar ----------
/** { value } (a Number, written with format 0) or { error }. A blank is an error and never becomes 0. */
function aadhaar(v, opt = {}) {
  if (blank(v)) return { error: "Aadhaar is missing" };
  let s;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { error: "Aadhaar is not a number" };
    if (!Number.isInteger(v)) return { error: "Aadhaar has decimals" };
    if (v > Number.MAX_SAFE_INTEGER) return { error: "Aadhaar is too long" };
    s = String(v);
  } else {
    s = String(v).trim().replace(/^'/, "");
    if (/^\d(\.\d+)?e\+?\d+$/i.test(s.replace(/\s/g, ""))) return { error: "Aadhaar was saved in scientific notation (such as 1.23E+11) and its digits are lost" };
    s = s.replace(/[\s\-\u00a0]/g, "");
    if (/\./.test(s)) return { error: "Aadhaar has decimals or a dot" };
    if (/[^\d]/.test(s)) return { error: "Aadhaar contains letters or signs" };
  }
  if (s === "0" || /^0+$/.test(s)) return opt.zero === false ? { error: "Aadhaar 0 is not allowed in this project" } : { value: 0 };
  if (s.length !== 12) return { error: "Aadhaar has " + s.length + " digits instead of 12" };
  if (s[0] === "0" || s[0] === "1") return { error: "Aadhaar numbers never start with 0 or 1" };
  if (opt.verhoeff && !verhoeff(s)) return { error: "Aadhaar check digit is wrong (Verhoeff), so a digit is probably mistyped" };
  return { value: Number(s) };
}

// ---------- Other types ----------
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
function mobile(v) {
  let d = (typeof v === "number" ? String(v) : String(v)).trim().replace(/[\s\-().]/g, "");
  if (/e\+/i.test(d)) return { error: "Mobile was saved in scientific notation" };
  if (/^\+/.test(d)) { if (!/^\+91/.test(d)) return { error: "Mobile is not an Indian number" }; d = d.slice(3); }
  else if (d.length === 12 && d.startsWith("91")) d = d.slice(2); else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^\d+$/.test(d)) return { error: "Mobile contains letters or signs" };
  if (d.length !== 10) return { error: "Mobile has " + d.length + " digits instead of 10" };
  if (!/^[6-9]/.test(d)) return { error: "Mobile numbers start with 6, 7, 8 or 9" };
  return { value: d };
}
function number(v) {
  if (typeof v === "number") return Number.isFinite(v) ? { value: v } : { error: "is not a number" };
  if (typeof v === "boolean" || v instanceof Date) return { error: "is not a number" };
  let s = String(v).trim().replace(/^(?:₹|rs\.?|inr)\s*/i, "").replace(/\/-$/, "").replace(/,/g, "");
  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i.test(s)) return { error: "is not a number" };
  return { value: Number(s) };
}
const BOOL = { yes: true, y: true, true: true, 1: true, no: false, n: false, false: false, 0: false };
const title = (s) => s.toLowerCase().replace(/(^|[\s\-'(./])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

function convert(v, type, ctx) {
  switch (type || "text") {
    case "aadhaar": return aadhaar(v, ctx.aadhaar || {});
    case "date": { const r = readDate(v, ctx.dates?.order || "DMY"); if (r.error) return { error: "Date " + r.error }; return limits(r.date, ctx.dates); }
    case "number": { const r = number(v); return r.error ? { error: "Value " + r.error } : r; }
    case "integer": { const r = number(v); if (r.error) return { error: "Value " + r.error }; return Number.isInteger(r.value) ? r : { error: "Value must be a whole number" }; }
    case "email": { const s = String(v).trim().toLowerCase(); return EMAIL.test(s) ? { value: s } : { error: "Email is not valid" }; }
    case "mobile": return mobile(v);
    case "bool": { if (typeof v === "boolean") return { value: v }; const b = BOOL[String(v).trim().toLowerCase()]; return b === undefined ? { error: "Value must be yes or no" } : { value: b }; }
    default: return { value: v instanceof Date ? v : typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v };
  }
}
function limits(d, o = {}) {
  const min = o.min ? parseDate(o.min, "YMD") : null, max = o.max ? parseDate(o.max, "YMD") : null;
  if (min && d < min) return { value: d, error: "Date " + show(d) + " is before " + show(min) };
  if (max && d > max) return { value: d, error: "Date " + show(d) + " is after " + show(max) };
  return { value: d };
}

const RX = new Map(); const rx = (p, f) => { const k = f + "/" + p; let r = RX.get(k); if (!r) { if (RX.size > 500) RX.clear(); RX.set(k, (r = new RegExp(p, f || ""))); } return r; };
const cmpVal = (v) => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : typeof v === "string" ? (parseDate(v, "YMD")?.getTime() ?? (number(v).value ?? v.toLowerCase())) : v);
const size = (v) => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : null);
/** One column rule on one value; returns the new value and possibly an issue. Row rules (cross, when, formula) are skipped here. */
function rule(r, v, col) {
  const sev = r.severity === "warning" ? "warning" : "error", say = (message) => ({ value: v, issue: { rule: r.do, message: r.message || message, severity: sev } }), empty = blank(v);
  switch (r.do) {
    case "trim": return { value: typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v };
    case "case": { if (typeof v !== "string") return { value: v }; const to = r.to || r.case || "upper"; return { value: to === "lower" ? v.toLowerCase() : to === "title" ? title(v) : v.toUpperCase() }; }
    case "map": { if (empty) return { value: v }; const k = String(v).trim().toLowerCase(), m = r.values || {}; for (const [a, b] of Object.entries(m)) if (a.toLowerCase() === k) return { value: b }; return { value: v }; }
    case "required": return empty ? say(col.name + " is missing") : { value: v };
    case "default": return { value: v };
    case "regex": { if (empty) return { value: v }; let ok; try { ok = rx(r.pattern, r.flags).test(String(v)); } catch { return say("The pattern of " + col.name + " is not valid"); } return ok ? { value: v } : say(col.name + " does not have the expected form"); }
    case "allowed": { if (empty) return { value: v }; const list = r.values || [], k = String(v).trim().toLowerCase(), hit = list.find((x) => String(x).toLowerCase() === k); return hit !== undefined ? { value: hit } : say(col.name + " must be one of: " + list.join(", ")); }
    case "range": { if (empty) return { value: v }; const x = size(v); if (x === null) return { value: v }; const lo = r.min !== undefined && r.min !== "" ? cmpVal(r.min) : null, hi = r.max !== undefined && r.max !== "" ? cmpVal(r.max) : null; if (lo !== null && x < lo) return say(col.name + " is below the minimum " + r.min); if (hi !== null && x > hi) return say(col.name + " is above the maximum " + r.max); return { value: v }; }
    case "length": { if (empty) return { value: v }; const n = String(v instanceof Date ? ymd(v) : v).length; if (r.min && n < r.min) return say(col.name + " is shorter than " + r.min + " characters"); if (r.max && n > r.max) return say(col.name + " is longer than " + r.max + " characters"); return { value: v }; }
    default: return { value: v };
  }
}

/**
 * applyColumn(value, column, ctx) → { value, ok, issues }
 * ctx: { aadhaar: { verhoeff, zero }, dates: { order, min, max } } (the project). The column default fills a blank only when the column
 * has an explicit default; Aadhaar is never defaulted.
 */
function applyColumn(value, column, ctx = {}) {
  const issues = [], type = column.type || "text"; let v = value;
  if (typeof v === "string") v = v.replace(/\u00a0/g, " ").trim();
  if (column.formula) return { value: { formula: column.formula }, ok: true, issues };
  if (blank(v)) {
    const def = column.default ?? (column.rules || []).find((r) => r.do === "default")?.value;
    if (def !== undefined && def !== null && def !== "" && type !== "aadhaar") { v = def; issues.push({ rule: "default", message: column.name + " was empty, the default was used", severity: "warning" }); }
    else {
      if (type === "aadhaar") issues.push({ rule: "aadhaar", message: "Aadhaar is missing", severity: "error" });
      else if (column.required || (column.rules || []).some((r) => r.do === "required")) issues.push({ rule: "required", message: column.name + " is missing", severity: "error" });
      return { value: null, ok: !issues.some((i) => i.severity === "error"), issues };
    }
  }
  const c = convert(v, type, ctx);
  if (c.error) { issues.push({ rule: type, message: c.error, severity: "error" }); return { value: c.value !== undefined ? c.value : v, ok: false, issues }; }
  v = c.value;
  for (const r of column.rules || []) { if (r.do === "cross" || r.do === "when" || r.do === "formula" || r.do === "required") continue; const x = rule(r, v, column); v = x.value; if (x.issue) issues.push(x.issue); }
  return { value: v, ok: !issues.some((i) => i.severity === "error"), issues };
}

const OPS = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b, "=": (a, b) => a === b, "==": (a, b) => a === b, "!=": (a, b) => a !== b };
/** A condition of a "when" rule: { column, op: "="|"!="|"in"|"not in"|"empty"|"filled"|"<"|..., value }. */
function test(cond, rec) {
  const v = rec[cond.column], op = cond.op || "=";
  if (op === "empty") return blank(v); if (op === "filled") return !blank(v); if (blank(v)) return op === "!=" || op === "not in";
  if (op === "in" || op === "not in") { const k = String(v).trim().toLowerCase(), hit = (cond.values || cond.value || []).some((x) => String(x).trim().toLowerCase() === k); return op === "in" ? hit : !hit; }
  if (op === "contains") return String(v).toLowerCase().includes(String(cond.value).toLowerCase());
  const a = cmpVal(v instanceof Date || typeof v === "number" ? v : String(v).trim()), b = cmpVal(cond.value instanceof Date || typeof cond.value === "number" ? cond.value : String(cond.value ?? "").trim());
  return OPS[op] ? OPS[op](a, b) : false;
}
function cross(r, col, rec) {
  const a = rec[col.name], b = rec[r.other ?? r.column]; if (blank(a) || blank(b)) return null;
  const op = r.op || "<=", x = cmpVal(a), y = cmpVal(b); if (!OPS[op] || OPS[op](x, y)) return null;
  const words = { "<": "before", "<=": "on or before", ">": "after", ">=": "on or after", "=": "equal to", "==": "equal to", "!=": "different from" };
  return { rule: "cross", message: r.message || col.name + " must be " + words[op] + " " + (r.other ?? r.column), severity: r.severity === "warning" ? "warning" : "error" };
}

/**
 * validateRow(record, sheetSchema, ctx) → { record, issues: [{ column, rule, message, severity }] }
 * Runs the row rules on a record whose values went through applyColumn already: cross-column checks, "when" conditions and
 * formula columns (record[col] = { formula } for the publisher; never evaluated here).
 */
function validateRow(record, sheet, _ctx = {}) {
  const issues = [], rec = { ...record };
  for (const col of sheet.columns || []) {
    if (col.formula) rec[col.name] = { formula: col.formula };
    for (const r of col.rules || []) {
      if (r.do === "formula") { rec[col.name] = { formula: r.formula || r.value || "" }; continue; }
      if (r.do === "cross") { const i = cross(r, col, rec); if (i) issues.push({ column: col.name, ...i }); continue; }
      if (r.do !== "when" || !r.if || !test(r.if, rec)) continue;
      for (const t of [].concat(r.then || [])) {
        if (t.do === "required") { if (blank(rec[col.name])) issues.push({ column: col.name, rule: "when", message: t.message || col.name + " is needed when " + r.if.column + " is " + (r.if.value ?? r.if.op), severity: t.severity === "warning" ? "warning" : "error" }); continue; }
        if (t.do === "empty") { if (!blank(rec[col.name])) issues.push({ column: col.name, rule: "when", message: t.message || col.name + " must be empty when " + r.if.column + " is " + (r.if.value ?? r.if.op), severity: t.severity === "warning" ? "warning" : "error" }); continue; }
        if (t.do === "cross") { const i = cross(t, col, rec); if (i) issues.push({ column: col.name, ...i, rule: "when" }); continue; }
        if (t.do === "set") { rec[col.name] = t.value; continue; }
        const x = rule(t, rec[col.name], col); rec[col.name] = x.value; if (x.issue) issues.push({ column: col.name, ...x.issue, rule: "when" });
      }
    }
  }
  return { record: rec, issues };
}

/** Both steps for one source row: every column through applyColumn, then the row rules. raw: { "<dest column>": value }. */
function row(raw, sheet, ctx = {}) {
  const record = {}, issues = [];
  for (const col of sheet.columns || []) { const r = applyColumn(raw[col.name], col, ctx); record[col.name] = r.value; for (const i of r.issues) issues.push({ column: col.name, ...i }); }
  const v = validateRow(record, sheet, ctx); issues.push(...v.issues);
  return { record: v.record, issues, ok: !issues.some((i) => i.severity === "error") };
}

module.exports = { applyColumn, validateRow, row, verhoeff, verhoeffDigit, parseDate, readDate, mask, aadhaar, mobile, number, serial, show };
