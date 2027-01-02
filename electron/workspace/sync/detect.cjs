"use strict";
// Finds the header row of a sheet and decides which destination the sheet feeds. When the evidence is weak or contradicts itself
// the answer is "review", never a guess: SD rows must never land in ASD and the other way round.
const path = require("node:path");
const M = require("./map.cjs");
const SCAN = 30, SAMPLE = 200;
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
const letter = (c) => { let s = ""; for (c++; c; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };
const TOTAL = /^(?:grand\s*|sub\s*-?\s*)?totals?\b|^sum\b|^count\b|^no\.? of students\b|^total\s+(?:students|candidates)/i;
const IRRELEVANT = /\b(summary|pivot|report|chart|dashboard|abstract|lookup|lists?|dropdowns?|instructions?|readme|read me|notes?|count|totals?|analysis|graph|index|contents)\b/i;
const GENERIC = new Set(["no", "code", "id", "date", "name", "number", "1", "2", "3", "first", "last", "middle", "type", "status"]);
const text = (v) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).replace(/\s+/g, " ").trim();
const simple = (s) => " " + String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
/** A cell that reads like a heading: text with a letter, not a date, an email or a long sentence. */
const heading = (v) => typeof v === "string" && v.trim().length <= 80 && /\p{L}/u.test(v) && !/@/.test(v) && !/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(v.trim());

const BUILTIN = new Set(); for (const l of Object.values(M.CONCEPTS)) for (const a of l) BUILTIN.add(M.norm(a));
function vocabulary(project) {
  const v = new Set(BUILTIN); if (!project) return v;
  for (const s of project.sheets || []) for (const c of s.columns || []) for (const n of [c.name, ...(c.aliases || [])]) v.add(M.norm(n));
  for (const n of project.programColumn || []) v.add(M.norm(n));
  return v;
}

function width(row) { let n = 0; if (row) for (const v of row) if (!blank(v)) n++; return n; }
/** How much a row looks like the header of the rows under it. */
function score(rows, r, vocab, widest) {
  const row = rows[r] || []; let f = 0, t = 0, hits = 0; const seen = new Set(), cols = [];
  for (let c = 0; c < row.length; c++) { const v = row[c]; if (blank(v)) continue; f++; if (!heading(v)) continue; t++; cols.push(c); const n = M.norm(v); seen.add(n); if (vocab.has(n)) hits++; }
  if (f < 2 || !t) return { s: -9, hits: 0 };
  // Under a real header, the values look different from the heading: digits, dates, other words.
  let contrast = 0, below = 0;
  for (let k = r + 1, n = 0; k < rows.length && n < 6; k++) { const x = rows[k]; if (!width(x)) continue; n++; if (width(x) >= f * 0.4) below++; }
  for (const c of cols) { let diff = 0, n = 0; for (let k = r + 1; k < rows.length && n < 6; k++) { const x = rows[k]?.[c]; if (blank(x)) continue; n++; if (!heading(x) || /\d/.test(String(x)) || M.norm(x) !== M.norm(row[c])) diff++; } if (n && diff / n > 0.6) contrast++; }
  const s = (t / f) * 2 + (seen.size / t) * 1.5 + Math.min(3, hits * 0.6) + (f / widest) * 1.5 + (contrast / t) + (below ? 0.5 : -1) - ((f - t) / f) * 3 - r * 0.01;
  return { s, hits };
}
const allText = (row) => { let n = 0; for (const v of row || []) { if (blank(v)) continue; if (!heading(v)) return false; n++; } return n >= 2; };
/** Two header rows filled from merges: the same text over both rows somewhere, or one group label over several columns. */
function pairs(u, l) {
  if (!allText(u) || !allText(l)) return false; const n = Math.max(u.length, l.length);
  for (let c = 0; c < n; c++) if (!blank(u[c]) && !blank(l[c]) && text(u[c]) === text(l[c])) return true;
  for (let c = 0; c + 1 < n; c++) if (!blank(u[c]) && text(u[c]) === text(u[c + 1]) && !blank(l[c]) && !blank(l[c + 1]) && text(l[c]) !== text(l[c + 1])) return true;
  return false;
}
function joined(u, l, c) {
  const a = text(u[c]), b = text(l[c]); if (!a) return b; if (!b || a === b) return a;
  const group = text(u[c - 1]) === a || text(u[c + 1]) === a, nb = M.norm(b);
  if (nb.split(" ").every((w) => GENERIC.has(w))) return a + " " + b;
  return group ? b : a + " " + b;
}
function label(names) { const seen = new Map(); return names.map((n, c) => { let x = n || "Column " + letter(c); const k = x.toLowerCase(), i = (seen.get(k) || 0) + 1; seen.set(k, i); return i > 1 ? x + " (" + i + ")" : x; }); }

/**
 * findHeader(rows, opts?) → { row, rows: [header row indexes], names, confidence }
 * row is the last header row (data starts below it); -1 when no header was found. The header may be on any of the first 30 rows;
 * title rows and blank rows above it are skipped, and two merged header rows are joined ("Contact" over "Mobile", "Email").
 * opts: { vocab: Set of normalized known names } (classify passes the project's columns and aliases).
 */
function findHeader(rows, opts = {}) {
  const vocab = opts.vocab || BUILTIN, n = Math.min(rows.length, SCAN); let widest = 1;
  for (let r = 0; r < Math.min(rows.length, SCAN + 30); r++) widest = Math.max(widest, width(rows[r]));
  let best = -1, top = { s: 1.5, hits: 0 };
  for (let r = 0; r < n; r++) { const w = width(rows[r]); if (w < 2 || w < widest * 0.3) continue; const x = score(rows, r, vocab, widest); if (x.s > top.s + 0.001) { top = x; best = r; } }
  if (best < 0) return { row: -1, rows: [], names: [], confidence: 0 };
  let head = [best], names;
  const hitsOf = (l) => l.reduce((a, x) => a + (vocab.has(M.norm(x)) ? 1 : 0), 0);
  const tryPair = (u, l) => { const U = rows[u] || [], L = rows[l] || []; if (!pairs(U, L)) return null; const w = Math.max(U.length, L.length), j = []; for (let c = 0; c < w; c++) j.push(joined(U, L, c)); return hitsOf(j) >= Math.max(1, hitsOf(rows[best].map(text))) ? j : null; };
  let j = best + 1 < rows.length ? tryPair(best, best + 1) : null;
  if (j) head = [best, best + 1]; else if (best > 0 && (j = tryPair(best - 1, best))) head = [best - 1, best];
  names = j || (rows[best] || []).map(text);
  // Data wider than the header still gets a name for every column.
  let wide = names.length; for (let r = head.at(-1) + 1, k = 0; r < rows.length && k < 50; r++, k++) wide = Math.max(wide, rows[r]?.length || 0);
  while (names.length < wide) names.push("");
  while (names.length && !names.at(-1) && !(rows.slice(head.at(-1) + 1, head.at(-1) + 51).some((x) => !blank(x?.[names.length - 1])))) names.pop();
  const confidence = Math.round(Math.max(0, Math.min(1, (top.s - 1.5) / 5 + top.hits * 0.04)) * 100) / 100;
  return { row: head.at(-1), rows: head, names: label(names), confidence };
}

/**
 * dataRows(rows, header) → { rows: [indexes], repeated: [indexes], totals: [indexes], notes: [indexes], blank: count }
 * Every row under the header except blank rows, header rows repeated inside the data (printed pages), totals rows and one-cell notes.
 */
function dataRows(rows, header) {
  const out = { rows: [], repeated: [], totals: [], notes: [], blank: 0 }; if (!header || header.row < 0) return out;
  const hn = header.names.map((x) => M.norm(x.replace(/ \(\d+\)$/, ""))), raw = header.rows.map((r) => (rows[r] || []).map((v) => M.norm(v))), cols = header.names.filter((x) => !/^Column [A-Z]+$/.test(x)).length;
  for (let r = header.row + 1; r < rows.length; r++) {
    const row = rows[r]; let f = 0, same = 0, first = null;
    if (row) for (let c = 0; c < row.length; c++) { const v = row[c]; if (blank(v)) continue; f++; if (first === null) first = v; const k = M.norm(v); if (k && (k === hn[c] || raw.some((x) => x[c] === k))) same++; }
    if (!f) { out.blank++; continue; }
    if (same >= Math.max(2, f * 0.6)) { out.repeated.push(r); continue; }
    if (typeof first === "string" && TOTAL.test(first.trim()) && f <= Math.max(2, cols * 0.75)) { out.totals.push(r); continue; }
    if (f === 1 && cols >= 4 && typeof first === "string" && !/\d/.test(first)) { out.notes.push(r); continue; }
    out.rows.push(r);
  }
  return out;
}

/** The destination that a text names, by the longest matching phrase; a destination whose exclude word occurs is never named. */
function named(textValue, project, field) {
  const t = simple(textValue); if (t.trim() === "") return { dest: null, len: 0 };
  let best = null, len = 0, tie = false;
  for (const d of project.sheets || []) {
    const m = d.match || {}, list = field === "programs" ? [...(m.programs || []), ...(m.names || [])] : m.names || [];
    if ((m.exclude || []).some((x) => simple(x).trim() && t.includes(simple(x)))) continue;
    for (const p of list) { const q = simple(p); if (q.trim() && t.includes(q)) { const l = q.length; if (l > len) { best = d.name; len = l; tie = false; } else if (l === len && best !== d.name) tie = true; } }
  }
  return tie ? { dest: null, len, tie: true } : { dest: best, len };
}
const progOf = (v, project) => (blank(v) ? null : named(text(v), project, "programs").dest);

function programColumn(names, project) {
  const want = (project.programColumn || ["Program", "Course", "Programme"]).map(M.norm);
  let i = names.findIndex((n) => want.includes(M.norm(n))); if (i >= 0) return i;
  i = names.findIndex((n) => M.conceptOf(M.norm(n)) === "program");
  return i >= 0 ? i : names.findIndex((n) => /^students?\s+(course|programme?)\s+name$/i.test(String(n).trim()));
}

/**
 * classify(sheet, project, file?) → { kind: <dest name>|"mixed"|"irrelevant"|"review", confidence, reasons, header, programIndex, guess, fit, data }
 * file (or sheet.file) gives the basename for project.memory.sheets["<file basename>|<sheet name>"], which overrides everything.
 * guess: the most likely destination when kind is "review". data: the result of dataRows().
 */
function classify(sheet, project, file) {
  const reasons = [], base = path.basename(file || sheet.file || ""), mem = project.memory?.sheets?.[base + "|" + sheet.name];
  const rows = sheet.rows || [], header = findHeader(rows, { vocab: vocabulary(project) }), data = dataRows(rows, header);
  const programIndex = header.row >= 0 ? programColumn(header.names, project) : -1;
  let evidence = null;
  const done = (kind, confidence, guess = null, fit = {}) => ({ kind, confidence: Math.round(confidence * 100) / 100, reasons, header, programIndex, guess, fit, data, evidence });
  if (mem) { const kind = typeof mem === "string" ? mem : mem.kind; reasons.push("Decided earlier by a person"); return done(kind, 1); }
  if (header.row < 0) { reasons.push(width(rows.find((r) => width(r)) || []) ? "No row with column headings was found" : "The sheet is empty"); return done("irrelevant", 0.95); }
  if (!data.rows.length) { reasons.push("Column headings found on row " + (header.row + 1) + ", but no data rows under them"); return done("irrelevant", 0.9); }
  const dests = project.sheets || [], sample = data.rows.slice(0, SAMPLE).map((i) => rows[i]), fit = {}, req = {};
  for (const d of dests) {
    const cols = d.columns || []; if (!cols.length) { fit[d.name] = 0; continue; }
    const m = M.suggest(header.names, sample, cols), got = new Set(m.filter((x) => x.dest && x.confidence >= 0.7).map((x) => x.dest));
    fit[d.name] = Math.round((got.size / cols.length) * 100) / 100; req[d.name] = cols.filter((c) => c.required && !got.has(c.name)).map((c) => c.name);
  }
  const best = Math.max(0, ...Object.values(fit)), top = Object.keys(fit).find((k) => fit[k] === best);
  const counts = {}; let known = 0, unknown = 0;
  // Every row is counted (a sample could miss the few ASD rows of a sheet); program values repeat, so each distinct value is matched once.
  if (programIndex >= 0) { const seen = new Map(); for (const i of data.rows) { const v = rows[i]?.[programIndex]; if (blank(v)) continue; const k = text(v); let d = seen.get(k); if (d === undefined) seen.set(k, (d = progOf(k, project))); if (d) { counts[d] = (counts[d] || 0) + 1; known++; } else unknown++; } }
  const byName = named(sheet.name, project, "names"), byFile = named(path.parse(base).name, project, "names");
  // Structured, aggregate-only evidence for advisory local AI. Do not include cell samples or file names.
  evidence = { programCounts: counts, known, unknown, hasProgram: programIndex >= 0, namedSheet: byName.dest, namedFile: byFile.dest, nameTie: !!byName.tie || !!byFile.tie };
  if (byName.tie) reasons.push("The sheet name matches more than one destination");
  reasons.push(`${Math.round(best * 100)}% of the ${top ? top + " " : ""}columns were found (${data.rows.length} data rows from row ${header.row + 2})`);
  // Not student data: few matching columns and no program values, or a summary / list sheet.
  if (best < 0.3) { reasons.push("The columns do not match any destination"); return done("irrelevant", 0.8, null, fit); }
  if (IRRELEVANT.test(sheet.name) && best < 0.5) { reasons.push("The sheet name and columns look like a summary or a list, not student rows"); return done("irrelevant", 0.85, null, fit); }
  if (sheet.hidden && best < 0.5) { reasons.push("Hidden sheet with few matching columns"); return done("irrelevant", 0.8, null, fit); }
  const weak = best < 0.5;
  if (weak) reasons.push("Only a few columns match, so a person should check this sheet");
  if (top && req[top]?.length) reasons.push("Required columns not found: " + req[top].join(", "));
  if (dests.length === 1) { const d = dests[0].name; return weak ? done("review", best, d, fit) : done(d, Math.min(0.95, 0.5 + best / 2), null, fit); }
  if (known) {
    const present = Object.keys(counts).filter((k) => counts[k] >= Math.max(1, known * 0.02)).sort((a, b) => counts[b] - counts[a]);
    reasons.push("Program column \"" + header.names[programIndex] + "\": " + present.map((k) => k + " " + counts[k]).join(", ") + (unknown ? ", not recognised " + unknown : ""));
    if (present.length >= 2) { reasons.push("This sheet holds rows of more than one destination; it will be split by the program column"); return done(weak ? "review" : "mixed", weak ? 0.5 : 0.9, "mixed", fit); }
    const p = present[0];
    if (byName.dest && byName.dest !== p) { reasons.push(`The sheet name says ${byName.dest} but the program column says ${p}`); return done("review", 0.4, null, fit); }
    if (unknown / (known + unknown) > 0.2) { reasons.push("Many program values were not recognised"); return done("review", 0.6, p, fit); }
    if (weak) return done("review", 0.6, p, fit);
    if (byName.dest === p) reasons.push("The sheet name also says " + p);
    return done(p, Math.min(0.99, 0.85 + (byName.dest === p ? 0.1 : 0) + best * 0.04), null, fit);
  }
  if (programIndex >= 0 && unknown) reasons.push("Program values were not recognised");
  if (byName.dest) {
    reasons.push("The sheet name says " + byName.dest);
    if (weak || (byFile.dest && byFile.dest !== byName.dest)) { if (byFile.dest && byFile.dest !== byName.dest) reasons.push("but the file name says " + byFile.dest); return done("review", 0.55, byName.dest, fit); }
    return done(byName.dest, programIndex >= 0 && unknown ? 0.86 : 0.9, null, fit);
  }
  if (byFile.dest) { reasons.push("Only the file name says " + byFile.dest + "; a person should confirm"); return done("review", 0.6, byFile.dest, fit); }
  reasons.push("Nothing tells which destination these rows belong to");
  return done("review", 0.3, null, fit);
}

/**
 * split(rows, programIndex, project, indexes?) → { [destName]: rowIndexes[], unknown: rowIndexes[] }
 * indexes: the data rows to split (classify().data.rows); found with findHeader/dataRows when left out.
 */
function split(rows, programIndex, project, indexes) {
  const out = { unknown: [] }; for (const d of project.sheets || []) out[d.name] = [];
  const list = indexes || dataRows(rows, findHeader(rows, { vocab: vocabulary(project) })).rows;
  const seen = new Map();
  for (const i of list) { const v = rows[i]?.[programIndex], k = blank(v) ? "" : text(v); let d = seen.get(k); if (d === undefined) seen.set(k, (d = k ? progOf(k, project) : null)); (d ? out[d] : out.unknown).push(i); }
  return out;
}

module.exports = { findHeader, dataRows, classify, split, progOf, named, vocabulary };
