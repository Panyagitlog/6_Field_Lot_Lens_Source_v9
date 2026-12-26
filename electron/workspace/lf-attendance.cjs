"use strict";
// LectureFlow attendance from participant session intervals. Pure functions.
// Rules: intervals of one verified participant are merged and clipped to the actual lecture, so simultaneous devices
// are never counted twice. Participants are never merged because their display names are equal.

/** Merge overlapping or touching intervals [{join, leave}] into a sorted list. */
function merge(list) {
  const s = list.filter((x) => Number.isFinite(x.join) && Number.isFinite(x.leave) && x.leave > x.join).map((x) => ({ join: x.join, leave: x.leave })).sort((a, b) => a.join - b.join);
  const out = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x.join <= last.leave) last.leave = Math.max(last.leave, x.leave);
    else out.push(x);
  }
  return out;
}
/** Keep only the part of each interval inside [start, end]. An open session (no leave) lasts until `end`. */
function clip(list, start, end) {
  return list.map((x) => ({ join: Math.max(start, x.join), leave: Math.min(end, x.leave ?? end) })).filter((x) => x.leave > x.join);
}
const total = (list) => list.reduce((n, x) => n + (x.leave - x.join), 0);

/**
 * participants: [{ key, name, email, source, verified, sessions: [{ join, leave }] }]
 * options: { start, end, threshold (percent, default 75), graceMin (late after, default 10), earlyMin (default 10) }
 * Returns one row per participant. Duration and percentage use the actual lecture period.
 */
function compute(participants, { start, end, threshold = 75, graceMin = 10, earlyMin = 10 }) {
  const length = Math.max(0, end - start);
  return participants.map((p) => {
    const raw = (p.sessions || []).filter((x) => Number.isFinite(x.join)).map((x) => ({ join: x.join, leave: Number.isFinite(x.leave) ? x.leave : end }));
    const kept = merge(clip(raw, start, end));
    const duration = total(kept);
    const first = raw.length ? Math.min(...raw.map((x) => x.join)) : null,
      last = raw.length ? Math.max(...raw.map((x) => x.leave)) : null;
    const pct = length ? Math.round((duration / length) * 10000) / 100 : 0;
    return {
      key: p.key, name: p.name || "Unknown participant", email: p.email || "", source: p.source || "", verified: !!p.verified,
      firstJoin: first, lastLeave: last, sessions: raw.length, rejoins: Math.max(0, raw.length - 1), duration, percent: pct,
      late: first != null && first > start + graceMin * 60000,
      early: last != null && last < end - earlyMin * 60000,
      status: duration <= 0 ? "Not in lecture period" : pct >= threshold ? "Present" : "Partial",
      intervals: raw,
    };
  });
}
const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
/**
 * Match attendance rows against the expected roster.
 * Verified match: equal email address. Probable match (needs review): exactly one roster name and exactly one participant
 * name are equal. Names alone are never treated as verified.
 * complete: the attendance data is final (from the official source). Without it nobody is marked absent.
 * manual: [{ student: roster index, participant: row key }] confirmed by the operator.
 */
function matchRoster(rows, roster, { complete, manual = [] } = {}) {
  const used = new Set(), out = [];
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const manualBy = new Map(manual.map((m) => [m.student, m.participant]));
  const nameCount = (list, f) => { const m = new Map(); for (const x of list) { const k = norm(f(x)); if (k) m.set(k, (m.get(k) || 0) + 1); } return m; };
  const rosterNames = nameCount(roster, (s) => s.name), rowNames = nameCount(rows, (r) => r.name);
  // Decisions of the operator come first: their participants are not offered to automatic matching.
  for (const [i, key] of manualBy) if (byKey.has(key) && roster[i]) used.add(key);
  roster.forEach((s, i) => {
    let r = null, method = "";
    const m = manualBy.get(i);
    if (m && byKey.has(m)) { r = byKey.get(m); method = "Reviewed by operator"; }
    if (!r && s.email) { r = rows.find((x) => !used.has(x.key) && x.email && norm(x.email) === norm(s.email)) || null; if (r) method = "Email"; }
    if (!r && s.name && rosterNames.get(norm(s.name)) === 1 && rowNames.get(norm(s.name)) === 1) { r = rows.find((x) => !used.has(x.key) && norm(x.name) === norm(s.name)) || null; if (r) method = "Name only, review needed"; }
    if (r) used.add(r.key);
    out.push({ index: i, student: s, row: r, method, status: r ? (r.status === "Not in lecture period" ? (complete ? "Absent" : "Unknown") : r.status) : complete ? "Absent" : "Unknown, attendance incomplete" });
  });
  return { students: out, unmatched: rows.filter((r) => !used.has(r.key)) };
}
module.exports = { merge, clip, total, compute, matchRoster, norm };
