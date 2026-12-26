"use strict";
// Business keys, import modes, duplicates and conflicts. Linear in the number of rows: everything goes through Maps.
const crypto = require("node:crypto");
const SEP = "\u001f", blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
const fail = (m, code) => Object.assign(Error(m), { code });
const NAMES = new Set(["name", "student name", "candidate name", "full name", "trainee name", "learner name", "student full name"]);
const plainName = (c) => String(c).toLowerCase().replace(/[^a-z]+/g, " ").trim();
const checked = new Set();

/** Stops a key that is only a person's name: two students can share a name. */
function checkKey(keyCols) {
  const l = [].concat(keyCols || []); if (!l.length) throw fail("Choose a key column, such as Maxess Code, that is unique for each student.", "KEY");
  if (l.every((c) => NAMES.has(plainName(c)))) throw fail("A student name alone cannot be the key, because two students can share a name. Use Maxess Code, Aadhaar or add another column.", "KEY");
}
/** A value as key text: trimmed, one space, small letters; dates as yyyy-mm-dd; 12345.0 as 12345. */
function part(v) {
  if (blank(v)) return null;
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") return String(v);
  if (typeof v === "object" && v.formula) return null;
  return String(v).trim().replace(/\s+/g, " ").toLowerCase();
}
/** keyOf(record, keyCols) → "part1\u001fpart2" or null when any key part is blank. */
function keyOf(record, keyCols) {
  const l = [].concat(keyCols || []), id = l.join(SEP); if (!checked.has(id)) { checkKey(l); if (checked.size > 200) checked.clear(); checked.add(id); }
  const out = []; for (const c of l) { const p = part(record?.[c]); if (p === null) return null; out.push(p); } return out.join(SEP);
}

const val = (v) => (v === null || v === undefined ? "" : v instanceof Date ? "D" + v.toISOString() : typeof v === "object" ? JSON.stringify(v) : typeof v + ":" + String(v));
/** A stable hash of the values of a record (field order does not matter; fields starting with "_" are bookkeeping and ignored). */
function hash(record) {
  const h = crypto.createHash("sha1"); for (const k of Object.keys(record || {}).filter((k) => k[0] !== "_").sort()) { const v = val(record[k]); if (v) h.update(k + "=" + v + SEP); } return h.digest("hex").slice(0, 20);
}
// Values compared for conflicts: "RAVI " and "Ravi" are the same person.
const same = (a, b) => { if (blank(a) && blank(b)) return true; if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime(); if (typeof a === "string" || typeof b === "string") return String(a ?? "").trim().replace(/\s+/g, " ").toLowerCase() === String(b ?? "").trim().replace(/\s+/g, " ").toLowerCase(); return a === b; };
/** Fields filled in two sources with different values: [{ field, values: [{ value, lineage }] }]. A blank in one source is no conflict. */
function diff(items) {
  const fields = new Set(); for (const it of items) for (const k of Object.keys(it.record || {})) if (k[0] !== "_") fields.add(k);
  const out = []; for (const f of fields) { const got = items.filter((it) => !blank(it.record?.[f])); if (got.length < 2 || got.every((it) => same(it.record[f], got[0].record[f]))) continue; out.push({ field: f, values: items.map((it) => ({ value: it.record?.[f] ?? null, lineage: it.lineage })) }); }
  return out;
}
/** The chosen record with its blanks filled from the other copies (used when the copies do not contradict each other). */
function fill(pick, items) { const rec = { ...pick.record }; for (const it of items) for (const [k, v] of Object.entries(it.record || {})) if (blank(rec[k]) && !blank(v)) rec[k] = v; return { ...pick, record: rec }; }
/** Changes from the master to the new record: [{ field, from, to }]. */
function changes(from, to) { const out = []; for (const k of new Set([...Object.keys(from || {}), ...Object.keys(to || {})])) { if (k[0] === "_") continue; if (val(from?.[k]) !== val(to?.[k])) out.push({ field: k, from: from?.[k] ?? null, to: to?.[k] ?? null }); } return out; }

// A priority pattern: part of the path, with * for any text and ? for one character ("*/HO/*", "CompanyA", "D:/Masters/*.xlsx").
const glob = (p) => { const s = String(p).replace(/\\/g, "/").toLowerCase(); if (!/[*?]/.test(s)) return (f) => f.includes(s); const r = new RegExp(s.replace(/[.+^${}()|[\]]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".")); return (f) => r.test(f); };
const fileOf = (it) => String(it.lineage?.file || "").replace(/\\/g, "/").toLowerCase();
const timeOf = (it) => { const l = it.lineage || {}; const t = l.mtime ?? l.at ?? l.time; return t instanceof Date ? t.getTime() : typeof t === "string" ? Date.parse(t) || 0 : +t || 0; };
/** The item that wins a duplicate group, or null when the policy is "flag" and the values differ. */
function choose(items, policy, differ, tests) {
  const how = policy.duplicates || "flag";
  if (how === "flag") return differ ? null : items[0];
  if (how === "first") return items[0];
  if (how === "latest") { let best = items[0]; for (const it of items) if (timeOf(it) >= timeOf(best)) best = it; return best; }
  if (how === "priority") { let best = null, rank = Infinity; for (const it of items) { const f = fileOf(it), i = tests.findIndex((t) => t(f)); const r = i < 0 ? tests.length : i; if (r < rank) { rank = r; best = it; } } return best; }
  return differ ? null : items[0];
}

/**
 * plan(existing: Map<key, master>, incoming: [{ key, record, lineage }], policy) →
 *   { upserts: [{ key, record, lineage, action: "insert"|"update", changes, hash }], conflicts: [{ key, fields, items, chosen }],
 *     duplicates: [{ key, items, chosen, differ }], unchanged: [key], skipped: [{ key, reason }], missingKey: [item], absent: [key] }
 * master: a record, or { record, hash?, lineage? }. policy: { mode: append|update|upsert|full, duplicates: flag|first|latest|priority, priority: [path patterns], key? }.
 * A master from another source file takes part in the duplicate check, so the same student in two companies' files is caught
 * even when only one file changed. absent (keys no longer in any source) is filled for mode "full" only; deletion is decided elsewhere.
 */
function plan(existing, incoming, policy = {}) {
  if (policy.key) checkKey(policy.key);
  const mode = policy.mode || "upsert", tests = (policy.priority || []).map(glob), groups = new Map(), missingKey = [];
  const out = { upserts: [], conflicts: [], duplicates: [], unchanged: [], skipped: [], missingKey, absent: [] };
  for (const it of incoming) { if (it.key === null || it.key === undefined || it.key === "") { missingKey.push(it); continue; } const g = groups.get(it.key); g ? g.push(it) : groups.set(it.key, [it]); }
  const masterOf = (m) => (m && typeof m === "object" && m.record && typeof m.record === "object" ? m : { record: m });
  for (const [key, list] of groups) {
    const old = existing && existing.has(key) ? masterOf(existing.get(key)) : null;
    if (mode === "append" && old) { out.skipped.push({ key, reason: "Already in the master (append adds new keys only)" }); continue; }
    if (mode === "update" && !old) { out.skipped.push({ key, reason: "Not in the master yet (update changes existing keys only)" }); continue; }
    let items = list;
    // The master's own source joins the group when it is another file than the incoming rows.
    const files = new Set(list.map(fileOf)), oldFile = old?.lineage?.file ? String(old.lineage.file).replace(/\\/g, "/").toLowerCase() : "";
    if (old && oldFile && !files.has(oldFile)) items = [{ key, record: old.record, lineage: old.lineage, existing: true }, ...list];
    let pick = items[items.length - 1];
    if (items.length > 1) {
      const fields = diff(items), differ = fields.length > 0, chosen = choose(items, policy, differ, tests);
      out.duplicates.push({ key, items: items.map((i) => ({ record: i.record, lineage: i.lineage, existing: !!i.existing })), chosen: chosen ? chosen.lineage || null : null, differ });
      if (differ) out.conflicts.push({ key, fields, items: items.map((i) => ({ lineage: i.lineage, existing: !!i.existing })), chosen: chosen ? chosen.lineage || null : null });
      if (!chosen) continue; // flagged: the master stays as it is until someone decides
      pick = differ ? chosen : fill(chosen, items);
      if (pick.existing && (differ || hash(pick.record) === hash(old.record))) { out.unchanged.push(key); continue; }
      if (pick.existing) pick = { ...pick, existing: false, lineage: old.lineage };
    }
    const h = hash(pick.record);
    if (old && (old.hash || hash(old.record)) === h) { out.unchanged.push(key); continue; }
    out.upserts.push({ key, record: pick.record, lineage: pick.lineage, action: old ? "update" : "insert", changes: old ? changes(old.record, pick.record) : [], hash: h });
  }
  if (mode === "full" && existing) for (const k of existing.keys()) if (!groups.has(k)) out.absent.push(k);
  return out;
}

module.exports = { keyOf, plan, hash, diff, checkKey, SEP };
