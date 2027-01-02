"use strict";
// Template projects: the rules of one output column. Suggested from the column name, changed by the employee, checked
// here on every value. Pure functions. A value that breaks a rule is kept as it was typed and reported, never dropped.
const M = require("./map.cjs"), R = require("./rules.cjs");
const TYPES = ["text", "number", "decimal", "date", "aadhaar", "mobile", "email", "currency", "percentage", "alphanumeric", "custom"];
// A bare / in a number format is the date separator of Windows, so a PC set to "-" shows 22-02-2026. \/ is always a slash.
const DATES = { "DD/MM/YYYY": "dd\\/mm\\/yyyy", "DD-MM-YYYY": "dd-mm-yyyy", "DD.MM.YYYY": "dd.mm.yyyy", "DD-MMM-YYYY": "dd-mmm-yyyy", "MM/DD/YYYY": "mm\\/dd\\/yyyy", "YYYY-MM-DD": "yyyy-mm-dd" };
const CASES = ["", "upper", "lower", "title"], TESTS = ["", "starts", "ends", "contains", "oneof", "mask", "min", "max"];
/** Kinds of findings. Each has its own switch in the project's checks. */
const KINDS = ["missing", "aadhaar", "date", "mobile", "invalid"];
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
const squash = (s) => s.replace(/[\s\u00a0]+/g, " ").trim();
const fail = (m) => Object.assign(Error(m), { code: "INPUT" });

// ---------- Suggestions from the column name ----------
const WORDS = [
  ["aadhaar", /\b(aadhaar|uid|uidai)\b/], ["email", /\bemail\b/], ["mobile", /\b(mobile|phone|whatsapp|cell)\b|\bcontact no\b/],
  ["date", /\b(date|birthdate|dob|doj)\b|\b(valid|expires?) (from|till|until|upto|on)\b/], ["percentage", /\b(percent|percentage|pct)\b/],
  ["currency", /\b(amount|amt|fee|fees|salary|stipend|price|cost|rupees|rs|inr|ctc|wages?|payment|balance|paid|dues?|scholarship)\b/],
  ["decimal", /\b(marks?|score|cgpa|sgpa|gpa|height|weight|average|avg|rate)\b/], ["number", /\b(age|quantity|qty|count|attempts?)\b/],
];
const MASKS = [[/\b(pincode|pin code|postal code|zip)\b|^pin$/, "######"], [/\bifsc\b/, "@@@@0******"], [/^pan$|\bpan (no|card)\b/, "@@@@@####@"]];
/** The type that a number format shows, or "" when it tells nothing. */
function typeOfFormat(f) {
  if (!f || f === "General" || f === "@") return ""; const s = f.replace(/"[^"]*"|\\./g, "");
  if (/%/.test(s)) return "percentage"; if (/[₹$€£]|\[\$/.test(f)) return "currency"; if (/[dy]/i.test(s) && !/[#0]/.test(s)) return "date"; if (/0\.0/.test(s)) return "decimal";
  return "";
}
/** The date layout of the list that a template cell uses, so "dd-mm-yyyy" in the template stays that way. */
function dateLayout(f) { const s = String(f || "").toLowerCase().replace(/\[[^\]]*\]|;.*$|\\|"/g, ""); return Object.keys(DATES).find((k) => DATES[k].replace(/\\/g, "") === s) || ({ "mm-dd-yy": "DD/MM/YYYY", "d/m/yyyy": "DD/MM/YYYY", "d-m-yyyy": "DD-MM-YYYY", "d-mmm-yyyy": "DD-MMM-YYYY", "dd-mmm-yy": "DD-MMM-YYYY", "d-mmm-yy": "DD-MMM-YYYY", "m/d/yyyy": "MM/DD/YYYY" })[s] || "DD/MM/YYYY"; }
/** "enrollmentNo" or "maxess" when the heading names a student's own number, also inside a longer name (Jain University Enrolment Number). */
const identity = (n) => { const k = M.conceptOf(n); if (k === "enrollmentNo" || k === "maxess") return k; return /\b(enrollment|registration|roll)\b.*\b(no|id|code)$/.test(n) && !/\b(date|company|employer|vehicle|gst)\b/.test(n) ? "enrollmentNo" : ""; };
const base = (name) => ({ name, type: "text", required: false, unique: false, duplicate: false, spaces: true, case: "", min: 0, max: 0, default: "", date: "DD/MM/YYYY", mask: "", test: { op: "", value: "" }, verhoeff: false, serial: false, aliases: [], by: "name" });
/** suggest(name, format) → a column with rules. by: "name" (recognised), "format" (from the template cell) or "" (unknown: plain text, offered to the local AI). */
function suggest(name, format = "") {
  const c = base(name), n = M.norm(String(name).replace(/%/g, " percentage ")), k = M.conceptOf(n), f = typeOfFormat(format);
  c.date = f === "date" ? dateLayout(format) : c.date;
  if (k === "serial") return { ...c, type: "number", serial: true };
  if (k === "aadhaar") return { ...c, type: "aadhaar", required: true, duplicate: true };
  if (identity(n)) return { ...c, type: "alphanumeric", required: true };
  if (k === "name") return { ...c, required: true };
  for (const [re, mask] of MASKS) if (re.test(n)) return { ...c, type: "custom", mask };
  // "Contact Number, mail ID and Address" holds several things at once, so it stays plain text.
  if (WORDS.slice(0, 4).filter(([, re]) => re.test(n)).length > 1) return c;
  for (const [type, re] of WORDS) if (re.test(n)) return { ...c, type };
  if (k) return c;
  if (f) return { ...c, type: f, by: "format" };
  if (/\bgst(in)?\b/.test(n)) return { ...c, type: "alphanumeric", min: 15, max: 15 };
  if (/\b(no|code|id)$/.test(n)) return { ...c, type: "alphanumeric" };
  if (/\b(name|address|remarks?|city|state|district|village|designation|department|category|status|company|location|trade|gender|caste|religion|blood group)\b/.test(n)) return c;
  return { ...c, by: "" };
}
/** Suggestions for a whole template. One column becomes the unique identifier: the enrollment number, else the Maxess code, else Aadhaar. */
function suggestAll(cols) {
  const l = cols.map((c) => ({ ...suggest(c.name, c.format), at: c.at, width: c.width || 0, format: c.format || "" }));
  for (const k of ["enrollmentNo", "maxess", "aadhaar"]) { const c = l.find((x) => (k === "aadhaar" ? M.conceptOf(M.norm(x.name)) : identity(M.norm(x.name))) === k); if (c) { c.unique = true; break; } }
  return l;
}

// ---------- Stored rules are checked before they are saved ----------
const whole = (v, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(max, n) : 0; };
const text = (v, n, max) => { const s = String(v ?? ""); if (s.length > max) throw fail(n + " is too long."); return s; };
const pick = (v, list, n) => { if (!list.includes(v)) throw fail("Unknown " + n + "."); return v; };
function clean(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) throw fail("Invalid column.");
  const name = text(c.name, "Column name", 250).trim(); if (!name) throw fail("Every column needs a name.");
  const o = { ...base(name), type: pick(c.type || "text", TYPES, "data type of " + name), required: c.required === true, unique: c.unique === true, duplicate: c.duplicate === true, spaces: c.spaces !== false, case: pick(c.case || "", CASES, "letter case"), min: whole(c.min, 32767), max: whole(c.max, 32767), default: text(c.default, "The default value", 500), date: pick(c.date || "DD/MM/YYYY", Object.keys(DATES), "date format"), mask: text(c.mask, "The custom format", 100).trim(), test: { op: pick(c.test?.op || "", TESTS, "validation"), value: text(c.test?.value, "The validation value", 2000) }, verhoeff: c.verhoeff === true, serial: c.serial === true, aliases: (Array.isArray(c.aliases) ? c.aliases : []).slice(0, 50).map((a) => text(a, "Other name", 200)), by: ["name", "format", "ai", "you", ""].includes(c.by) ? c.by : "you", at: whole(c.at, 16384) || 1, width: Math.max(0, Math.min(255, Number(c.width) || 0)), format: text(c.format, "Number format", 200) };
  if (o.min && o.max && o.min > o.max) throw fail(name + ": the minimum length is larger than the maximum length.");
  if (o.type === "custom" && !o.mask) throw fail(name + ": write the custom format, for example AB####.");
  if (["min", "max"].includes(o.test.op) && num(o.test.value) === null) throw fail(name + ": the validation needs a number.");
  if (o.test.op && !o.test.value.trim()) throw fail(name + ": the validation needs a value.");
  if (o.default && o.type === "aadhaar") throw fail(name + ": an Aadhaar number cannot have a default value.");
  if (o.default) { const r = check(o.default, { ...o, default: "" }); if (r.issues.length) throw fail(name + ": the default value does not follow the rules of this column. " + r.issues[0].message); }
  return o;
}

// ---------- Values ----------
/** A number, or null. Commas only where a thousands separator can stand (1,00,000 or 100,000). */
function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null; if (typeof v !== "string") return null;
  let s = v.replace(/[\s\u00a0]/g, "").replace(/^([+-]?)(?:₹|rs\.?|inr|\$)/i, "$1").replace(/\/-$/, "");
  if (s.includes(",")) { if (!/^[+-]?\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(s)) return null; s = s.replace(/,/g, ""); }
  return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : null;
}
const MASKRX = new Map();
/** "AB####" → digits for #, letters for @, a letter or digit for *; every other character stands for itself. */
function maskOf(mask) { let r = MASKRX.get(mask); if (!r) MASKRX.set(mask, (r = new RegExp("^" + [...mask].map((c) => (c === "#" ? "\\d" : c === "@" ? "\\p{L}" : c === "*" ? "[\\p{L}\\p{N}]" : c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))).join("") + "$", "iu"))); return r; }
const title = (s) => s.toLowerCase().replace(/(^|[\s\-'(./])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const dmy = (d) => String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + d.getUTCFullYear();
const plain = (v) => (v instanceof Date ? dmy(v) : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
/** Excel dates come from the reader at UTC, so the UTC day is the day that Excel shows. */
function date(v, layout) {
  if (v instanceof Date) return Number.isNaN(+v) ? { error: "is not a date" } : { value: new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate())) };
  if (typeof v === "boolean") return { error: "is not a date" };
  const s = String(v).trim();
  // A bare number is an Excel day count only in a plausible range (1927 to 2119); 2024 or 250315 is a mistake, not a day.
  if (/^\d+(\.\d+)?$/.test(s) && !/^(19|20)\d{6}$/.test(s)) return +s >= 10000 && +s <= 80000 ? { value: R.serial(+s).date } : { error: "is not a date" };
  const us = layout === "MM/DD/YYYY", m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}\b/.exec(s);
  // 12/25/2024 in a DD/MM/YYYY column: day and month are the other way round, so 05/03/2024 beside it is doubtful too.
  if (m && +(us ? m[1] : m[2]) > 12) return { error: "does not follow " + layout };
  const r = R.readDate(s, us ? "MDY" : "DMY"); return r.error ? { error: r.error } : { value: r.date };
}
/** Exactly 12 digits, kept as text so a leading zero survives. Printed groups (1234 5678 9012) are joined; nothing else is repaired. */
function aadhaar(v, verhoeff) {
  if (v instanceof Date || typeof v === "boolean") return { error: "Aadhaar must have 12 digits" };
  let s = typeof v === "number" ? (Number.isSafeInteger(v) ? String(v) : "x" + v) : String(v).replace(/\u00a0/g, " ").trim().replace(/^'/, "");
  if (/^\d{4}([ -])\d{4}\1\d{4}$/.test(s)) s = s.replace(/[ -]/g, "");
  if (/^x?\d(\.\d+)?e\+?\d+$/i.test(s)) return { error: "Aadhaar was saved as 1.23E+11, so its digits are lost" };
  if (!/^\d+$/.test(s)) return { error: "Aadhaar may only contain digits" };
  if (s.length !== 12) return { error: "Aadhaar has " + s.length + " digits instead of 12" + (typeof v === "number" && s.length === 11 ? " (Excel may have removed a leading zero)" : "") };
  if (verhoeff && !R.verhoeff(s)) return { error: "Aadhaar check digit is wrong, so a digit is probably mistyped" };
  return { value: s };
}
function typed(v, c) {
  switch (c.type) {
    case "aadhaar": return aadhaar(v, c.verhoeff);
    case "date": { const r = date(v, c.date); return r.error ? { error: "Date " + r.error } : r; }
    case "mobile": return v instanceof Date || typeof v === "boolean" ? { error: "Mobile is not a number" } : R.mobile(typeof v === "string" ? v.replace(/\u00a0/g, " ").replace(/^'/, "") : v);
    case "email": { const s = plain(v).trim(); return /^[^\s@,;]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(s) ? { value: s } : { error: "Email is not valid" }; }
    case "number": case "decimal": case "currency": { const n = num(v); if (n === null) return { error: "This is not a number" }; return c.type === "number" && !Number.isInteger(n) ? { error: "This must be a whole number" } : { value: n }; }
    // The reader gives a cell shown as 85% as "85%". A bare 85 means 85%, a bare 0.85 is already the share.
    case "percentage": { const s = typeof v === "string" ? v.trim() : v, p = typeof s === "string" && /%$/.test(s), n = num(p ? s.slice(0, -1) : s); if (n === null) return { error: "This is not a percentage" }; return { value: p || Math.abs(n) > 1 ? Number((n / 100).toPrecision(15)) : n }; }
    default: return { value: plain(v) };
  }
}
const ERRORS = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)$/;
/**
 * check(value, column, { spaces }) → { value, issues: [{ kind, message }] }. value: string | number | Date (UTC day) | null.
 * kind: one of KINDS. A wrong value stays in the output as it was, so nothing is lost and the employee can see it.
 */
function check(v, c, { spaces = true } = {}) {
  const tidy = spaces && c.spaces; if (typeof v === "string" && tidy) v = squash(v);
  if (blank(v)) { if (c.default === "") return { value: null, issues: c.required ? [{ kind: "missing", message: c.name + " is missing" }] : [] }; v = c.default; }
  if (typeof v === "string" && ERRORS.test(v.trim())) return { value: v.trim(), issues: [{ kind: "invalid", message: "Excel error " + v.trim() + " in the source workbook" }] };
  const kind = ["aadhaar", "date", "mobile"].includes(c.type) ? c.type : "invalid", r = typed(v, c);
  if (r.error) return { value: v instanceof Date || typeof v === "boolean" ? plain(v) : v, issues: [{ kind, message: r.error }] };
  let x = r.value; const issues = [], bad = (message) => issues.push({ kind, message });
  if (typeof x === "string" && c.case && c.type !== "aadhaar" && c.type !== "mobile") x = c.case === "upper" ? x.toUpperCase() : c.case === "lower" ? x.toLowerCase() : title(x);
  const s = plain(x), k = s.trim().toLowerCase();
  if (c.type === "alphanumeric" && !/^[\p{L}\p{N}]([\p{L}\p{N} _/-]*[\p{L}\p{N}])?$/u.test(s.trim())) bad("Only letters, digits, spaces and - / _ are allowed");
  if (c.type === "custom" && !maskOf(c.mask).test(s)) bad("This does not follow the format " + c.mask);
  if (c.min && s.length < c.min) bad("Shorter than " + c.min + " characters"); if (c.max && s.length > c.max) bad("Longer than " + c.max + " characters");
  const t = c.test.value.trim(), w = t.toLowerCase();
  switch (c.test.op) {
    case "starts": if (!k.startsWith(w)) bad("Must start with " + t); break;
    case "ends": if (!k.endsWith(w)) bad("Must end with " + t); break;
    case "contains": if (!k.includes(w)) bad("Must contain " + t); break;
    case "oneof": { const l = t.split(/[,\n]/).map((z) => z.trim()).filter(Boolean); if (!l.some((z) => z.toLowerCase() === k)) bad("Must be one of: " + l.slice(0, 12).join(", ")); break; }
    case "mask": if (!maskOf(t).test(s)) bad("This does not follow the format " + t); break;
    case "min": case "max": { const shown = c.type === "percentage" ? x * 100 : num(x), lim = num(t); if (typeof shown !== "number" || Number.isNaN(shown)) bad("This is not a number"); else if (c.test.op === "min" ? shown < lim : shown > lim) bad((c.test.op === "min" ? "Below the minimum " : "Above the maximum ") + t); break; }
  }
  return { value: x, issues };
}
/** The number format of the output cells. Identifiers are always text, so Excel never drops a zero or shows 1.23E+11. */
function formatOf(c) {
  if (["aadhaar", "mobile", "alphanumeric", "custom"].includes(c.type)) return "@"; if (c.type === "date") return DATES[c.date];
  const f = c.format && c.format !== "General" ? c.format : "", t = typeOfFormat(f);
  if (c.type === "currency") return t === "currency" || t === "decimal" ? f : "\"₹\" #,##0.00"; if (c.type === "percentage") return t === "percentage" ? f : "0.##%"; if (c.type === "decimal") return t === "decimal" ? f : "0.00";
  if (c.type === "number") return f && !t ? f : "0"; return t ? "" : f;
}
module.exports = { TYPES, DATES, KINDS, suggest, suggestAll, clean, check, formatOf, maskOf, num, blank, dmy, plain, squash };
