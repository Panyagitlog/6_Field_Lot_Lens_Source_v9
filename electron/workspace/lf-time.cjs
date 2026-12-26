"use strict";
// LectureFlow scheduling rules. Pure functions: no Electron, no clock of their own, so tests drive the same code.
// A lecture is planned in wall-clock time of a time zone (default Asia/Kolkata) and stored as UTC instants.
const DAY = 86400000;
const DATE = /^\d{4}-\d{2}-\d{2}$/,
  TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const fmt = new Map();
function parts(ms, tz) {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, (f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
/** Offset of the zone from UTC at this instant, in ms. */
function offset(ms, tz) {
  const p = parts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}
function validZone(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return !!tz; } catch { return false; }
}
/** The UTC instant of a wall-clock date and time in a zone. Two passes settle daylight-saving edges. */
function zoned(date, time, tz) {
  const [y, m, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offset(guess, tz);
  t = guess - offset(t, tz);
  return t;
}
/** The calendar date (YYYY-MM-DD) of an instant in a zone. */
function dateIn(ms, tz) {
  const p = parts(ms, tz);
  return p.y + "-" + String(p.m).padStart(2, "0") + "-" + String(p.d).padStart(2, "0");
}
/** Wall-clock time (HH:MM:SS) of an instant in a zone. */
function timeIn(ms, tz) {
  const p = parts(ms, tz);
  return [p.h, p.mi, p.s].map((n) => String(n).padStart(2, "0")).join(":");
}
const weekday = (date) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const addDays = (date, n) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d) + n * DAY).toISOString().slice(0, 10); };
const realDate = (s) => typeof s === "string" && DATE.test(s) && addDays(s, 0) === s;
const minutes = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

/**
 * Check a schedule and return a list of problems (empty when valid).
 * schedule: { mode: once|recurring|custom, startDate, endDate, startTime, endTime, tz, days[], dates[], excluded[], prepMinutes }
 */
function check(s) {
  const e = [];
  if (!s || typeof s !== "object") return ["The schedule is missing."];
  if (!["once", "recurring", "custom"].includes(s.mode)) e.push("Choose one-time, recurring or custom dates.");
  if (!validZone(s.tz || "")) e.push("The time zone is not known.");
  if (!TIME.test(s.startTime || "")) e.push("The daily start time is not valid.");
  if (!TIME.test(s.endTime || "")) e.push("The daily end time is not valid.");
  if (TIME.test(s.startTime || "") && TIME.test(s.endTime || "")) {
    const len = minutes(s.endTime) - minutes(s.startTime);
    if (len <= 0) e.push("The end time must be after the start time on the same day.");
    else if (len < 5) e.push("A lecture must last at least 5 minutes.");
  }
  if (s.mode === "once" || s.mode === "recurring") if (!realDate(s.startDate)) e.push("The start date is not valid.");
  if (s.mode === "recurring") {
    if (!realDate(s.endDate)) e.push("The end date is not valid.");
    else if (realDate(s.startDate) && s.endDate < s.startDate) e.push("The end date is before the start date.");
    else if (realDate(s.startDate) && (Date.parse(s.endDate) - Date.parse(s.startDate)) / DAY > 731) e.push("A recurring schedule can cover at most two years.");
    if (!Array.isArray(s.days) || !s.days.length || s.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) e.push("Choose at least one weekday.");
  }
  if (s.mode === "custom") {
    if (!Array.isArray(s.dates) || !s.dates.length) e.push("Choose at least one date.");
    else if (s.dates.some((d) => !realDate(d))) e.push("One of the custom dates is not valid.");
    else if (s.dates.length > 1000) e.push("Choose at most 1000 dates.");
  }
  if (s.excluded != null && (!Array.isArray(s.excluded) || s.excluded.some((d) => !realDate(d)))) e.push("One of the excluded dates is not valid.");
  if (s.prepMinutes != null && (!Number.isInteger(s.prepMinutes) || s.prepMinutes < 0 || s.prepMinutes > 60)) e.push("Preparation time must be between 0 and 60 minutes.");
  return e;
}
/** Dates the schedule covers, ascending, without excluded dates. */
function dates(s) {
  const out = new Set(), skip = new Set(s.excluded || []);
  if (s.mode === "once") out.add(s.startDate);
  else if (s.mode === "custom") for (const d of s.dates) out.add(d);
  else for (let d = s.startDate, i = 0; d <= s.endDate && i < 800; d = addDays(d, 1), i++) if (s.days.includes(weekday(d))) out.add(d);
  return [...out].filter((d) => !skip.has(d)).sort();
}
/**
 * Individual occurrences, each with a stable ID made of the setup ID and the date: the same lecture on the same day
 * can never be created twice. Options: from (only those that end after it), limit.
 */
function occurrences(setupId, s, { from = -Infinity, limit = 1000 } = {}) {
  if (check(s).length) return [];
  const list = [];
  for (const date of dates(s)) {
    const start = zoned(date, s.startTime, s.tz), end = zoned(date, s.endTime, s.tz);
    if (end <= from) continue;
    list.push({ id: setupId + ":" + date, setupId, date, start, end, prep: (s.prepMinutes ?? 5) * 60000 });
    if (list.length >= limit) break;
  }
  return list;
}
/** Pairs of occurrences of different setups whose times overlap (preparation included). */
function conflicts(a, b) {
  const out = [];
  for (const x of a) for (const y of b) if (x.setupId !== y.setupId && x.start - x.prep < y.end && y.start - y.prep < x.end) out.push([x, y]);
  return out;
}
module.exports = { check, dates, occurrences, conflicts, zoned, dateIn, timeIn, weekday, addDays, offset, validZone, realDate, DAY };
