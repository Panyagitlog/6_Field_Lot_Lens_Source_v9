// LectureFlow display helpers. Times are shown in the time zone of the lecture (default Asia/Kolkata).
export const TZ = "Asia/Kolkata";
export const WEEK = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const f = (o, tz = TZ) => new Intl.DateTimeFormat("en-IN", { timeZone: tz, ...o });
export const time = (t, tz) => (t ? f({ hour: "numeric", minute: "2-digit", hour12: true }, tz).format(t).toUpperCase() : "—");
export const date = (t, tz) => (t ? f({ weekday: "short", day: "numeric", month: "short", year: "numeric" }, tz).format(t) : "—");
export const stamp = (t, tz) => (t ? f({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }, tz).format(t) : "—");
export const ymd = (t, tz = TZ) => { const p = f({ year: "numeric", month: "2-digit", day: "2-digit" }, tz).formatToParts(t).reduce((o, x) => ({ ...o, [x.type]: x.value }), {}); return p.year + "-" + p.month + "-" + p.day; };
export const dur = (ms) => { if (ms == null || !Number.isFinite(ms) || ms < 0) return "—"; const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? h + " h " + String(m).padStart(2, "0") + " min" : m ? m + " min " + String(x).padStart(2, "0") + " s" : x + " s"; };
export const clock = (ms) => { if (ms == null || !Number.isFinite(ms) || ms < 0) return "--:--"; const s = Math.floor(ms / 1000); return (s >= 3600 ? Math.floor(s / 3600) + ":" : "") + String(Math.floor((s % 3600) / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
export const mb = (b) => (b ? (b >= 1e9 ? (b / 1e9).toFixed(2) + " GB" : (b / 1e6).toFixed(1) + " MB") : "—");
export const pct = (n) => (n == null ? "—" : (Math.round(n * 10) / 10).toLocaleString("en-IN") + "%");
export const words = (s) => String(s || "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
/** Tone of a state or outcome for badges. */
export const tone = (s) => (s === "COMPLETED" ? "ok" : /FAILED|MISSED|CANCELLED/.test(s) ? "bad" : /PARTIALLY|PENDING|REQUIRED|RECONNECTING|WAITING/.test(s) ? "warn" : /RUNNING|BROADCASTING|RECORDING|CONNECTED|PREPARING|OPENING|STOPPING|FINALIZING|GENERATING|PAUSED|SYSTEM_CHECK|BROWSER/.test(s) ? "live" : "");
export const OUTCOME = { COMPLETED: "Completed", PARTIALLY_COMPLETED: "Partially completed", FAILED: "Failed", CANCELLED: "Cancelled", ATTENDANCE_PENDING: "Attendance pending", MISSED: "Missed", SCHEDULED: "Scheduled", RUNNING: "Running" };
export const outcome = (s) => OUTCOME[s] || words(s);
