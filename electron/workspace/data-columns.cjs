"use strict";
// All columns next to each other: counts, repeated values, written forms, formulas, and how the columns fit together. Every count names its rows.
const M = require("./data-mean.cjs"), S = require("./data-steps.cjs");
const { KIND, show, isMissing, parseNumber, parseDate, byId, TEST } = M, LIMIT = 6e6, PAIRS = 60;
const DATE = [[/^\d{4}-\d{1,2}-\d{1,2}\b/, "2026-03-05"], [/^\d{1,2}\/\d{1,2}\/\d{4}\b/, "05/03/2026"], [/^\d{1,2}-\d{1,2}-\d{4}\b/, "05-03-2026"], [/^\d{1,2}\.\d{1,2}\.\d{4}\b/, "05.03.2026"], [/^\d{1,2}[/.-]\d{1,2}[/.-]\d{2}\b/, "05/03/26"], [/^\d{1,2}[ -][a-z]{3,9}[ ,-]+\d{2,4}/i, "5 Mar 2026"], [/^[a-z]{3,9} \d{1,2},? \d{4}/i, "March 5, 2026"]];
const many = (n, one) => n + " " + one + (n === 1 ? "" : "s");
/** The form in which a value is written, in plain words. */
function form(v, k, c) {
  if (k === KIND.error) return "Formula error"; if (k === KIND.flag) return "Yes or no"; if (k === KIND.date) return c.type === "date" ? "Excel date" : "Date";
  const test = byId[c.concept]?.test, s = show(v).trim();
  if (c.type === "date") { if (k === KIND.number) return "Number, not a date"; const t = parseDate(v, c.mdy); if (t === null) return "Text, not a date"; if (Number.isNaN(t)) return "Date that does not exist"; return "Text such as " + (DATE.find(([r]) => r.test(s)) || [0, "a date"])[1]; }
  if (c.type === "number") { if (k === KIND.number) return "Number"; if (parseNumber(v) === null) return "Text, not a number"; return /₹|rs|inr/i.test(s) ? "Text with ₹" : /[$€£]/.test(s) ? "Text with a currency" : /%$/.test(s) ? "Text with %" : "Number stored as text"; }
  if (test === "email") return TEST.email(s) ? "Email" : "Not an email";
  if (c.role === "serial") return /^\d+$/.test(s) ? "Number" : "Text";
  if (c.role === "id" || test) { const parts = s.match(/\p{L}+|\d+|\s+|[^\p{L}\d\s]+/gu) || []; if (parts.length > 6) return "Other form"; return parts.map((x) => (/^\d/.test(x) ? many(x.length, "digit") : /^\s/.test(x) ? "space" : /^\p{L}/u.test(x) ? many([...x].length, "letter") : x)).join(" + ").slice(0, 80); }
  const l = s.replace(/[^\p{L}]/gu, ""); if (!l) return /\d/.test(s) ? "Only digits" : "Only signs"; if (l.toUpperCase() === l.toLowerCase()) return "Other script"; if (l === l.toUpperCase()) return l.length < 5 ? "Short capitals" : "ALL CAPITALS"; if (l === l.toLowerCase()) return "small letters"; return s.split(/[\s.,/()&-]+/).every((w) => !/^\p{Ll}/u.test(w) || w.length < 4) ? "First Letter Capital" : "Mixed letters";
}
/** A formula with the headings instead of the cell names, for references in the same row. */
function readable(f, from, src) {
  const row = /\d+$/.exec(from)?.[0], names = (col) => { let n = 0; for (const x of col) n = n * 26 + x.charCodeAt(0) - 64; return src.names[n - 1 - src.left]; };
  return f.replace(/"[^"]*"|'[^']*'!\$?[A-Z]+\$?\d+|\w+!\$?[A-Z]+\$?\d+|\$?([A-Z]{1,3})\$?(\d{1,7})(?![\w(])/g, (m, c, r) => (c && r === row && names(c) ? "[" + names(c) + "]" : m));
}
/** t: the table of the engine, with `source` as it was read. */
async function columns(t) {
  if (t.wide) return t.wide; const n = t.rows.length, prof = await t.profile(), prob = (await t.problems()).list, cross = n * t.cols.length <= LIMIT, dict = new Map(), code = [], src = t.source, at = new Map(); if (src) for (let i = 0; i < n; i++) at.set(t.index[i], i);
  const list = t.cols.map((c) => {
    const p = prof[c.i], ids = cross ? new Int32Array(n).fill(-1) : null, seen = new Map(), forms = new Map(), miss = [];
    for (let i = 0; i < n; i++) {
      const v = t.rows[i][c.i], k = c.kinds[i]; if (isMissing(k)) { miss.push(i); continue; } if (k === KIND.na) continue; const s = show(v).trim().toLowerCase(); let l = seen.get(s); l ? l.push(i) : seen.set(s, [i]);
      const f = form(v, k, c); (forms.get(f) || forms.set(f, []).get(f)).push(i);
      if (cross) { const m = c.type === "number" ? S.num(v) : c.type === "date" ? t.time(v, c) : null, key = m !== null ? (c.type === "date" ? "d" : "") + m : s; let d = dict.get(key); if (d === undefined) dict.set(key, (d = dict.size)); ids[i] = d; }
    }
    code.push(ids); const rep = [], copies = []; let groups = 0; for (const l of seen.values()) if (l.length > 1) { groups++; for (let j = 0; j < l.length; j++) { rep.push(l[j]); if (j) copies.push(l[j]); } } rep.sort((a, b) => a - b); copies.sort((a, b) => a - b);
    const F = [...forms].sort((a, b) => b[1].length - a[1].length), key = c.role === "serial" || (c.role === "id" && !["pin", "ifsc"].includes(c.concept)), out = { name: c.name, i: c.i, role: c.role, type: c.type, title: c.title, concept: c.concept, secret: c.secret, required: c.required, total: n, filled: p.filled, missing: p.missing, missingSet: miss.length ? t.keep("gap:" + c.i, miss) : "", na: p.na, distinct: seen.size, once: seen.size - groups, groups, repeated: rep.length, repeatedSet: rep.length ? t.keep("rep:" + c.i, rep) : "", extra: copies.length, extraSet: copies.length ? t.keep("cop:" + c.i, copies) : "", unique: key, sum: p.sum, mean: p.mean, min: p.min, max: p.max, first: p.first, last: p.last };
    out.forms = F.slice(0, 5).map(([name, l], j) => ({ name, count: l.length, set: t.keep("form:" + c.i + ":" + j, l) })); out.moreForms = Math.max(0, F.length - 5); const odd = F.slice(1).flatMap((x) => x[1]).sort((a, b) => a - b); out.odd = odd.length; out.oddSet = odd.length ? t.keep("odd:" + c.i, odd) : "";
    const top = [...seen.values()].reduce((a, l) => (l.length > a.length ? l : a), []); if (top.length > 1 && c.role !== "serial") { const say = new Map(); for (const i of top) { const s = show(t.rows[i][c.i]).trim(); say.set(s, (say.get(s) || 0) + 1); } const v = [...say].sort((a, b) => b[1] - a[1])[0][0]; out.top = [c.secret && c.role !== "measure" ? M.mask(v) : v.slice(0, 60), top.length]; }
    out.problems = prob.filter((x) => x.col === c.name && x.count).map((x) => ({ title: x.title, count: x.count, set: x.set, level: x.level }));
    const j = src ? src.names.indexOf(c.name) : -1, f = j >= 0 && src.calc?.[j]; if (f && !t.made) { const rows = (l) => l.map((r) => at.get(r)).filter((r) => r !== undefined).sort((a, b) => a - b), all = rows(f.rows), bad = [...new Set(rows(f.odd))]; if (all.length) out.formula = { count: all.length, set: t.keep("calc:" + c.i, all), usual: f.usual ? readable(f.usual, f.from, src) : "", kinds: f.kinds, odd: bad.length, oddSet: bad.length ? t.keep("calcodd:" + c.i, bad) : "" }; if (bad.length) out.problems.unshift({ title: "Formulas to check", count: bad.length, set: out.formula.oddSet, level: "high" }); }
    return out;
  });
  const matches = cross && n ? fit(t, list, code) : []; for (const c of list) c.matches = matches.flatMap((m, i) => (m.cols.includes(c.name) ? [i] : []));
  const gaps = []; for (let i = 0; i < n; i++) if (t.cols.some((c) => c.role !== "empty" && isMissing(c.kinds[i]))) gaps.push(i); const same = prob.find((x) => x.id === "copies");
  return (t.wide = { rows: n, gaps: { count: gaps.length, set: gaps.length ? t.keep("gap:any", gaps) : "" }, copies: { count: same?.count || 0, set: same?.set || "" }, columns: list, matches, skipped: !cross });
}
/** How the columns fit together: the same values, values from another column, one column decides another, and calculations. */
function fit(t, list, code) {
  const n = t.rows.length, out = [], use = list.filter((c) => c.role !== "empty" && c.role !== "serial" && c.filled > 4).slice(0, PAIRS), pick = (m) => Array.from({ length: Math.min(n, m) }, (_, i) => Math.floor((i * n) / Math.min(n, m))), sample = pick(3000), done = new Set(), q = (c) => `"${c.name}"`;
  const add = (kind, cols, text, ok, of, off) => { off.sort((a, b) => a - b); out.push({ kind, cols: cols.map((c) => c.name), text, ok, of, off: off.length, set: off.length ? t.keep("fit:" + out.length, off) : "" }); };
  // The same value in the same row.
  for (const a of use) for (const b of use) { if (a.i >= b.i || a.distinct < 3) continue; const A = code[a.i], B = code[b.i], test = (l) => { let both = 0, same = 0; const off = []; for (const i of l) { if (A[i] < 0 || B[i] < 0) continue; both++; if (A[i] === B[i]) same++; else off.push(i); } return { both, same, off }; }, s = test(sample); if (s.both < 5 || s.same / s.both < 0.85) continue; const f = test(t.rows.keys()); if (f.same / f.both < 0.9 || f.both < Math.min(a.filled, b.filled) * 0.5) continue; done.add(a.i + "," + b.i); add("same", [a, b], `${q(a)} and ${q(b)} have the same value in the row`, f.same, f.both, f.off); }
  const twin = (a, b) => done.has(Math.min(a.i, b.i) + "," + Math.max(a.i, b.i));
  // The values of one column come from another column.
  const own = use.map((c) => new Set(code[c.i])); own.forEach((s) => s.delete(-1));
  use.forEach((a, x) => use.forEach((b, y) => { if (a === b || twin(a, b) || [a, b].some((c) => c.type === "date" || c.type === "number") || own[x].size < 5 || own[x].size > own[y].size) return; let hit = 0; for (const d of own[x]) if (own[y].has(d)) hit++; if (hit / own[x].size < 0.8 || (own[x].size === own[y].size && a.i > b.i)) return; const off = []; let of = 0; for (let i = 0; i < n; i++) { const d = code[a.i][i]; if (d < 0) continue; of++; if (!own[y].has(d)) off.push(i); } add("inside", [a, b], `The values of ${q(a)} also occur in ${q(b)}`, of - off.length, of, off); }));
  // Calculations. The result is a column with formulas, a heading such as Total, or the column on the right.
  const num = use.filter((c) => c.type === "number" && c.role !== "id" && c.distinct > 2).slice(0, 24), val = new Map(num.map((c) => [c, Float64Array.from(t.rows, (r) => S.num(r[c.i]) ?? NaN)])), z = (x) => (Number.isNaN(x) ? 0 : x), score = (c) => (c.formula ? 2 : 0) + (/total|net|amount|balance|sum|gross|एकूण|कुल/i.test(c.name) ? 1 : 0) + c.i / 1000, known = new Map(), wins = (c, l) => l.every((a) => (known.has(a) ? !known.get(a).has(c) : score(c) > score(a)));
  const small = pick(80), near = (got, want, loose) => Math.abs(got - want) <= (loose && Number.isInteger(want) && Math.abs(want) > 20 ? 0.501 : Math.max(0.011, Math.abs(want) * 1e-7));
  const prove = (c, f, loose, plain) => { const C = val.get(c), run = (l, least) => { let of = 0, ok = 0, real = 0; const off = []; for (const i of l) { if (Number.isNaN(C[i])) continue; const g = f(i); if (Number.isNaN(g) || !Number.isFinite(g)) continue; of++; if (near(g, C[i], loose)) { ok++; if (!plain || !plain(i)) real++; } else off.push(i); } return of > 4 && ok / of >= least && real / of > 0.3 ? { ok, of, off } : null; }; return run(small, 0.85) && run(C.keys(), 0.9); };
  const calc = (c, l, words, r) => { known.set(c, new Set(l.flatMap((x) => [x, ...(known.get(x) || [])]))); add("calc", [c, ...l], `${q(c)} = ${words}`, r.ok, r.of, r.off); };
  for (const c of [...num].sort((a, b) => score(b) - score(a))) {
    if (known.has(c)) continue; let found = false; const V = (x) => val.get(x), rest = num.filter((x) => x !== c && !twin(x, c)), C = V(c);
    for (let i = 0; i < rest.length && !found; i++) for (let j = i + 1; j < rest.length && !found; j++) { const a = rest[i], b = rest[j]; if (twin(a, b) || !wins(c, [a, b])) continue; const A = V(a), B = V(b), plain = (k) => near(A[k], C[k]) || near(B[k], C[k]); for (const [w, f, loose] of [[`${q(a)} + ${q(b)}`, (k) => (Number.isNaN(A[k]) && Number.isNaN(B[k]) ? NaN : z(A[k]) + z(B[k]))], [`${q(a)} − ${q(b)}`, (k) => (Number.isNaN(A[k]) ? NaN : A[k] - z(B[k]))], [`${q(b)} − ${q(a)}`, (k) => (Number.isNaN(B[k]) ? NaN : B[k] - z(A[k]))], [`${q(a)} × ${q(b)}`, (k) => A[k] * B[k], true], [`${q(a)} × ${q(b)} %`, (k) => (A[k] * B[k]) / 100, true], [`${q(a)} ÷ ${q(b)}`, (k) => A[k] / B[k], true], [`${q(b)} ÷ ${q(a)}`, (k) => B[k] / A[k], true], [`${q(a)} ÷ ${q(b)} in %`, (k) => (A[k] / B[k]) * 100, true], [`${q(b)} ÷ ${q(a)} in %`, (k) => (B[k] / A[k]) * 100, true]]) { const r = prove(c, f, loose, plain); if (r) { calc(c, [a, b], w, r); found = true; break; } } }
    for (let i = 0; i < num.length && !found; i++) for (let j = num.length - 1; j >= i + 2 && !found; j--) { const l = num.slice(i, j + 1); if (l.includes(c) || !wins(c, l) || l.some((x) => twin(x, c))) continue; const r = prove(c, (k) => l.reduce((s, x) => s + z(V(x)[k]), 0)); if (r) { calc(c, l, l.length > 4 ? `sum of ${q(l[0])} to ${q(l.at(-1))} (${l.length} columns)` : l.map(q).join(" + "), r); found = true; } }
    for (const a of rest) { if (found || !wins(c, [a])) continue; const A = V(a), rate = small.map((k) => C[k] / A[k]).filter((x) => Number.isFinite(x) && x !== 0).sort((x, y) => x - y), m = rate[rate.length >> 1]; if (!m || rate.length < 5) continue; for (const f of [+m.toFixed(4), +m.toPrecision(3)]) if (f && f !== 1 && !found) { const r = prove(c, (k) => A[k] * f, true); if (r) { calc(c, [a], `${q(a)} × ${f}` + (f < 1 ? ` (${+(f * 100).toFixed(4)}%)` : ""), r); found = true; } } }
  }
  // One column decides another: every City belongs to one State. Only if values repeat, so it means something.
  const calcs = new Set(out.filter((m) => m.kind === "calc").map((m) => m.cols[0]));
  for (const a of use) for (const b of use) {
    if (a === b || twin(a, b) || a.concept === "person" || a.type === "number" || a.type === "date" || b.role === "id" || a.distinct < 3 || b.distinct < 2 || b.distinct > a.distinct || a.distinct > a.filled * 0.7 || calcs.has(b.name)) continue; const A = code[a.i], B = code[b.i];
    const test = (l) => { const m = new Map(), all = new Map(); let of = 0; for (const i of l) { if (A[i] < 0 || B[i] < 0) continue; of++; all.set(B[i], (all.get(B[i]) || 0) + 1); let g = m.get(A[i]); if (!g) m.set(A[i], (g = new Map())); g.set(B[i], (g.get(B[i]) || 0) + 1); } let ok = 0, rep = 0; const best = new Map(); for (const [k, g] of m) { let top = -1, c = 0, s = 0; for (const [v, x] of g) { s += x; if (x > c) (c = x), (top = v); } best.set(k, top); if (s > 1) { rep += s; ok += c; } } return { of, ok, rep, best, main: Math.max(0, ...all.values()) / (of || 1) }; };
    const s = test(sample); if (s.rep > 20 && s.ok / s.rep < 0.9) continue; const f = test(t.rows.keys()); if (f.rep < 9 || f.rep < f.of * 0.3 || f.ok / f.rep < 0.95 || f.main > 0.8) continue; const off = []; for (let i = 0; i < n; i++) if (A[i] >= 0 && B[i] >= 0 && f.best.get(A[i]) !== B[i]) off.push(i); add("decides", [a, b], `Each ${q(a)} belongs to one ${q(b)}`, f.of - off.length, f.of, off);
  }
  const order = { calc: 0, same: 1, decides: 2, inside: 3 }; return out.sort((a, b) => order[a.kind] - order[b.kind] || b.off - a.off).slice(0, 80);
}
/** The same overview as sheets for Excel. */
function sheets(r) {
  const c = (l) => l.map((name) => ({ name }));
  return [{ name: "Columns", columns: c(["Column", "Meaning", "Records", "Filled", "Missing", "Not applicable", "Different values", "Used once", "Rows with a repeated value", "Main form", "Rows in another form", "Rows with a formula", "Formula", "Formula to check", "Problems", "Total", "Average", "Lowest or first", "Highest or last", "Most frequent", "Times", "Matches"]), rows: r.columns.map((x) => [x.name, x.title || null, x.total, x.filled, x.missing, x.na, x.distinct, x.once, x.repeated, x.forms[0]?.name, x.odd, x.formula?.count || 0, x.formula?.usual || null, x.formula?.odd || 0, x.problems.map((p) => `${p.title} (${p.count})`).join("; ") || null, x.sum ?? null, x.mean ?? null, x.min ?? x.first ?? null, x.max ?? x.last ?? null, x.top?.[0] ?? null, x.top?.[1] ?? null, x.matches.map((i) => r.matches[i].text).join("; ") || null]) },
    { name: "Formats", columns: c(["Column", "Form", "Rows"]), rows: r.columns.flatMap((x) => x.forms.map((f) => [x.name, f.name, f.count])) }, { name: "Matches", columns: c(["Match", "Rows that fit", "Rows compared", "Rows that do not fit"]), rows: r.matches.map((m) => [m.text, m.ok, m.of, m.off]) }];
}
module.exports = { columns, sheets, form, readable };
