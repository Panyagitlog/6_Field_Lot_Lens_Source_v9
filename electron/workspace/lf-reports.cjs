"use strict";
// LectureFlow reports: Excel workbook, PDF summary, standalone HTML report and screenshot index.
// They show only what was recorded. Missing data is written as "Not available" with the reason, never invented.
const fs = require("node:fs");
const path = require("node:path");
const T = require("./lf-time.cjs");
const MINT = "FFAAFFAA", INK = "FF10261A", NA = "Not available";
const BRAND = "DMCFS Pvt. Ltd. · LectureFlow – Google Meet Automation Studio";

const stamp = (ms, tz) => (ms ? T.dateIn(ms, tz).split("-").reverse().join("-") + " " + T.timeIn(ms, tz) : NA);
const clock = (ms, tz) => (ms ? T.timeIn(ms, tz) : NA);
const dur = (ms) => { if (ms == null || !Number.isFinite(ms)) return NA; const s = Math.round(ms / 1000); return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":"); };
const mb = (b) => (b ? (b / 1e6).toFixed(1) + " MB" : NA);
const yes = (v) => (v == null ? NA : v ? "Yes" : "No");
const safe = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Summary lines shared by all reports. */
function summary(m) {
  const s = m.session, a = m.attendance, rec = m.recordings.filter((r) => r.kind === "final" || r.kind === "live").sort((x, y) => (x.kind === "final" ? -1 : 1) - (y.kind === "final" ? -1 : 1))[0];
  const present = a.rows.filter((r) => r.status === "Present").length, partial = a.rows.filter((r) => r.status === "Partial").length;
  return [
    ["Lecture name", m.setup.name], ["Lecture ID", s.occurrenceId || "Run by the operator"], ["Session ID", s.id], ["Lecture date", s.actualStart || s.scheduledStart ? T.dateIn(s.actualStart || s.scheduledStart, m.tz) : NA],
    ["Google Meet link", m.setup.meetUrl], ["Organization", m.setup.organization || NA], ["Company", m.setup.company || NA], ["Trainer name", m.setup.trainer || NA], ["Course name", m.setup.course || NA], ["Subject", m.setup.subject || NA],
    ["Scheduled start time", stamp(s.scheduledStart, m.tz)], ["Scheduled end time", stamp(s.scheduledEnd, m.tz)], ["Actual start time", stamp(s.actualStart, m.tz)], ["Actual end time", stamp(s.actualEnd, m.tz)],
    ["Actual lecture duration", s.actualStart && s.actualEnd ? dur(s.actualEnd - s.actualStart) : NA],
    ["Expected student count", m.roster ? m.roster.students.length : "No roster imported"],
    ["Total unique verified participants", a.available ? a.rows.filter((r) => r.verified).length : NA],
    ["Total participants (all sources)", a.available ? a.rows.length : NA],
    ["Maximum observed concurrent participants", m.maxConcurrent ?? NA],
    ["Present students", a.available ? (m.roster ? m.roster.students.filter((x) => x.status === "Present").length : present) : NA],
    ["Partial attendance", a.available ? (m.roster ? m.roster.students.filter((x) => x.status === "Partial").length : partial) : NA],
    ["Absent students", m.roster && a.complete ? m.roster.students.filter((x) => x.status === "Absent").length : "Not determined"],
    ["Unmatched participants", m.roster ? m.roster.unmatched.length : NA],
    ["Attendance verification status", a.status],
    ["Screenshot count", m.screenshots.filter((x) => x.status === "captured").length + " captured, " + m.screenshots.filter((x) => x.status !== "captured").length + " failed"],
    ["Recording duration", rec?.duration ? dur(rec.duration * 1000) : NA], ["Recording size", mb(rec?.size)], ["Recording file path", rec?.path || NA],
    ["Recording validation", rec ? rec.status + (rec.detail ? " – " + rec.detail : "") : "No recording"],
    ["Completion status", s.outcome || s.state], ["Reason", s.reason || ""],
  ];
}

async function excel(m, file) {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "LectureFlow (DMCFS Pvt. Ltd.)";
  wb.created = new Date(m.generatedAt);
  const head = (ws, cols) => {
    ws.columns = cols.map(([header, key, width]) => ({ header, key, width: width || 18 }));
    const r = ws.getRow(1);
    r.font = { bold: true, color: { argb: INK } };
    r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: MINT } };
    r.alignment = { vertical: "middle", wrapText: true };
    r.height = 28;
    ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  };
  const s1 = wb.addWorksheet("Executive Summary");
  s1.columns = [{ width: 42 }, { width: 80 }];
  s1.addRow([BRAND]).font = { bold: true, size: 14, color: { argb: INK } };
  s1.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: MINT } };
  s1.mergeCells("A1:B1");
  s1.addRow(["Report generated", stamp(m.generatedAt, m.tz) + " (" + m.tz + ")"]);
  s1.addRow([]);
  for (const [k, v] of summary(m)) { const r = s1.addRow([k, v]); r.getCell(1).font = { bold: true }; r.getCell(2).alignment = { wrapText: true }; }
  s1.addRow([]);
  s1.addRow(["Attendance shows presence in the meeting only. It does not prove attention, engagement or learning."]).font = { italic: true, color: { argb: "FF555555" } };

  const s2 = wb.addWorksheet("Participant Attendance");
  head(s2, [["Serial number", "n", 8], ["Participant ID", "key", 28], ["Participant name", "name", 28], ["Student ID", "sid", 16], ["Email", "email", 26], ["Company", "company", 20], ["First joining time", "first", 12], ["Last leaving time", "last", 12], ["Total attendance duration", "dur", 14], ["Attendance percentage", "pct", 12], ["Rejoining count", "rejoins", 10], ["Late joining", "late", 9], ["Early leaving", "early", 9], ["Attendance status", "status", 14], ["Verification status", "ver", 16], ["Data source", "src", 20]]);
  const studentOf = new Map((m.roster?.students || []).filter((x) => x.row).map((x) => [x.row.key, x.student]));
  m.attendance.rows.forEach((r, i) => {
    const st = studentOf.get(r.key);
    const row = s2.addRow({ n: i + 1, key: r.key, name: r.name, sid: st?.studentId || st?.enrollment || "", email: r.email || st?.email || "", company: st?.company || "", first: clock(r.firstJoin, m.tz), last: clock(r.lastLeave, m.tz), dur: dur(r.duration), pct: r.percent / 100, rejoins: r.rejoins, late: yes(r.late), early: yes(r.early), status: r.status, ver: r.verified ? "Verified" : "Not verified", src: r.source });
    row.getCell("pct").numFmt = "0.0%";
  });
  if (!m.attendance.rows.length) s2.addRow({ name: m.attendance.status });
  if (m.attendance.rows.length) s2.addConditionalFormatting({ ref: "J2:J" + (m.attendance.rows.length + 1), rules: [{ type: "cellIs", operator: "lessThan", formulae: [m.attendance.threshold / 100], style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFE0E0" } } } }, { type: "cellIs", operator: "greaterThanOrEqual", formulae: [m.attendance.threshold / 100], style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFE2FFE2" } } } }] });

  const s3 = wb.addWorksheet("Participant Sessions");
  head(s3, [["Participant ID", "key", 28], ["Participant name", "name", 28], ["Session number", "n", 10], ["Join timestamp", "join", 20], ["Leave timestamp", "leave", 20], ["Session duration", "dur", 14], ["Data source", "src", 20], ["Verification status", "ver", 16]]);
  for (const r of m.attendance.rows) (r.intervals || []).forEach((x, i) => s3.addRow({ key: r.key, name: r.name, n: i + 1, join: stamp(x.join, m.tz), leave: stamp(x.leave, m.tz), dur: dur(x.leave - x.join), src: r.source, ver: r.verified ? "Verified" : "Not verified" }));

  const s4 = wb.addWorksheet("Expected Student Roster");
  head(s4, [["Student ID", "sid", 16], ["Student name", "name", 28], ["Company", "company", 20], ["Course", "course", 20], ["Attendance status", "status", 22], ["Attendance percentage", "pct", 12], ["Matching status", "match", 26]]);
  if (m.roster) for (const x of m.roster.students) { const r = s4.addRow({ sid: x.student.studentId || x.student.enrollment || "", name: x.student.name || "", company: x.student.company || "", course: x.student.course || "", status: x.status, pct: x.row ? x.row.percent / 100 : null, match: x.row ? x.method : "No match" }); r.getCell("pct").numFmt = "0.0%"; }
  else s4.addRow({ name: "No expected student roster was imported for this lecture." });

  const s5 = wb.addWorksheet("Screenshot Evidence");
  shotColumns(head, s5);
  shotRows(s5, m);

  const s6 = wb.addWorksheet("Activity Logs");
  head(s6, [["Timestamp", "at", 20], ["Event", "event", 50], ["Service", "service", 16], ["Status", "status", 10], ["Error code", "code", 14], ["Error description", "detail", 50], ["Recovery action", "recovery", 30]]);
  for (const l of m.logs) s6.addRow({ at: stamp(l.at, m.tz), event: l.event, service: l.service, status: l.status, code: l.code || "", detail: l.detail || "", recovery: l.recovery || "" });

  const s7 = wb.addWorksheet("Recording Details");
  head(s7, [["Recording filename", "name", 34], ["Type", "kind", 10], ["Recording start", "start", 20], ["Recording end", "end", 20], ["Duration", "dur", 12], ["Resolution", "res", 12], ["Frame rate", "fps", 10], ["File size", "size", 12], ["Video validation", "v", 12], ["Audio validation", "a", 12], ["Recording status", "status", 14], ["Details", "detail", 50]]);
  for (const r of m.recordings) s7.addRow({ name: r.path ? path.basename(r.path) : NA, kind: r.kind === "final" ? "Final" : "Live", start: stamp(r.started, m.tz), end: stamp(r.ended, m.tz), dur: r.duration ? dur(r.duration * 1000) : NA, res: r.width ? r.width + "×" + r.height : NA, fps: r.fps ? Math.round(r.fps) : NA, size: mb(r.size), v: yes(r.video_ok == null ? null : !!r.video_ok), a: yes(r.audio_ok == null ? null : !!r.audio_ok), status: r.status, detail: r.detail || "" });
  if (!m.recordings.length) s7.addRow({ name: "Recording was not enabled or did not start." });
  await wb.xlsx.writeFile(file);
  return file;
}
function shotColumns(head, ws) { head(ws, [["Screenshot number", "n", 10], ["Capture timestamp", "at", 20], ["Elapsed lecture duration", "el", 14], ["Available participant count", "pc", 12], ["Playback position", "pb", 12], ["File path", "path", 60], ["File size", "size", 12], ["Capture status", "status", 14], ["SHA-256", "sha", 66]]); }
function shotRows(ws, m) { for (const x of m.screenshots) ws.addRow({ n: x.seq, at: stamp(x.at, m.tz), el: dur(x.elapsed), pc: x.participants ?? NA, pb: x.playback != null ? dur(x.playback * 1000) : NA, path: x.path || "", size: x.size ? (x.size / 1024).toFixed(0) + " KB" : "", status: x.status === "captured" ? "Captured" : "Failed: " + (x.error || ""), sha: x.sha256 || "" }); }
async function shotIndex(m, file) {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Screenshot Index");
  const head = (w, cols) => { w.columns = cols.map(([header, key, width]) => ({ header, key, width })); w.getRow(1).font = { bold: true }; w.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: MINT } }; w.views = [{ state: "frozen", ySplit: 1 }]; w.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }; };
  shotColumns(head, ws);
  shotRows(ws, m);
  await wb.xlsx.writeFile(file);
  return file;
}

function pdf(m, file) {
  const PDFDocument = require("pdfkit");
  return new Promise((ok, no) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, bufferPages: true, info: { Title: m.setup.name + " – Lecture Summary", Author: "LectureFlow, DMCFS Pvt. Ltd." } });
    const out = fs.createWriteStream(file);
    out.on("finish", () => ok(file));
    out.on("error", no);
    doc.pipe(out);
    const W = doc.page.width - 96;
    doc.rect(0, 0, doc.page.width, 92).fill("#AAFFAA");
    doc.fillColor("#10261A").fontSize(20).font("Helvetica-Bold").text("Lecture Summary", 48, 26);
    doc.fontSize(10).font("Helvetica").text(BRAND, 48, 54);
    doc.moveDown(3).fillColor("#111");
    doc.font("Helvetica-Bold").fontSize(15).text(m.setup.name, 48, 112);
    const outcome = m.session.outcome || m.session.state;
    doc.font("Helvetica").fontSize(10).fillColor(outcome === "COMPLETED" ? "#16753a" : outcome === "FAILED" ? "#b3261e" : "#9a6400").text("Status: " + outcome.replace(/_/g, " ") + (m.session.reason ? " – " + m.session.reason : ""), { width: W });
    doc.fillColor("#111").moveDown(0.8);
    const kv = (k, v) => { const y = doc.y; doc.font("Helvetica-Bold").text(k, 48, y, { width: 190 }); doc.font("Helvetica").text(String(v), 245, y, { width: W - 197 }); doc.moveDown(0.25); };
    // The management summary leaves out the meeting link and file paths.
    for (const [k, v] of summary(m)) if (!["Google Meet link", "Recording file path", "Session ID"].includes(k)) kv(k, v);
    const inter = m.logs.filter((l) => l.status === "warning" || l.status === "error");
    doc.moveDown(0.6).font("Helvetica-Bold").fontSize(12).text("Interruptions and recovery");
    doc.font("Helvetica").fontSize(9);
    if (!inter.length) doc.text("No interruption was recorded.");
    for (const l of inter.slice(-25)) doc.text(clock(l.at, m.tz) + "  " + l.service + ": " + l.event + (l.recovery ? " → " + l.recovery : ""), { width: W });
    doc.moveDown(0.6).fontSize(8.5).fillColor("#555").text("Verified: from the official Google Meet API. Observed: read from the meeting page by LectureFlow, which shows who was visible at a moment and can miss short visits. Not available: the source gave no data. Attendance shows presence in the meeting only, not attention or learning.", { width: W });
    // Screenshot evidence: up to nine thumbnails spread over the lecture.
    const shots = m.screenshots.filter((x) => x.status === "captured" && x.path && fs.existsSync(x.path));
    if (shots.length) {
      doc.addPage().fillColor("#111").font("Helvetica-Bold").fontSize(13).text("Screenshot evidence (" + shots.length + " captured)");
      const pick = shots.length <= 9 ? shots : Array.from({ length: 9 }, (_, i) => shots[Math.round((i * (shots.length - 1)) / 8)]);
      const tw = (W - 20) / 3, th = tw * 0.5625;
      pick.forEach((x, i) => {
        const cx = 48 + (i % 3) * (tw + 10), cy = 90 + Math.floor(i / 3) * (th + 34);
        try { doc.image(x.path, cx, cy, { fit: [tw, th] }); } catch { doc.rect(cx, cy, tw, th).stroke("#ccc"); }
        doc.font("Helvetica").fontSize(8).fillColor("#333").text("#" + x.seq + "  " + clock(x.at, m.tz) + (x.participants != null ? "  · " + x.participants + " participants" : ""), cx, cy + th + 4, { width: tw });
      });
    }
    // Appendix: attendance details.
    doc.addPage().fillColor("#111").font("Helvetica-Bold").fontSize(13).text("Appendix: attendance details");
    doc.font("Helvetica").fontSize(9).text(m.attendance.status, { width: W }).moveDown(0.5);
    const cols = [["Participant", 150], ["First join", 60], ["Last leave", 60], ["Duration", 55], ["%", 40], ["Status", 70], ["Verified", 64]];
    const rowAt = (vals, bold) => { const y = doc.y; let x = 48; doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8.5); vals.forEach((v, i) => { doc.text(String(v), x, y, { width: cols[i][1] - 4, ellipsis: true, lineBreak: false }); x += cols[i][1]; }); doc.y = y + 14; if (doc.y > doc.page.height - 70) doc.addPage(); };
    rowAt(cols.map((c) => c[0]), true);
    for (const r of m.attendance.rows) rowAt([r.name, clock(r.firstJoin, m.tz), clock(r.lastLeave, m.tz), dur(r.duration), r.percent.toFixed(1), r.status, r.verified ? "Verified" : "Observed"]);
    if (!m.attendance.rows.length) doc.text("No attendance records are available.");
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.font("Helvetica").fontSize(8).fillColor("#777").text("LectureFlow · generated " + stamp(m.generatedAt, m.tz) + " · page " + (i + 1) + " of " + range.count, 48, doc.page.height - 36, { width: W, align: "center", lineBreak: false });
    }
    doc.end();
  });
}

function htmlReport(m, file) {
  const dir = path.dirname(file), rel = (p) => (p ? path.relative(dir, p).split(path.sep).map(encodeURIComponent).join("/") : "");
  const rows = m.attendance.rows.map((r) => `<tr><td>${safe(r.name)}</td><td>${safe(clock(r.firstJoin, m.tz))}</td><td>${safe(clock(r.lastLeave, m.tz))}</td><td>${dur(r.duration)}</td><td data-v="${r.percent}">${r.percent.toFixed(1)}%</td><td>${r.rejoins}</td><td>${r.late ? "Late" : ""}${r.early ? " Early leave" : ""}</td><td><b class="${r.status === "Present" ? "ok" : "warn"}">${safe(r.status)}</b></td><td>${r.verified ? "Verified" : "Observed"}</td><td>${safe(r.source)}</td></tr>`).join("");
  const shots = m.screenshots.map((x) => x.status === "captured" ? `<figure><a href="${rel(x.path)}" target="_blank"><img loading="lazy" src="${rel(x.path)}" alt="Screenshot ${x.seq}"></a><figcaption>#${x.seq} · ${safe(clock(x.at, m.tz))}${x.participants != null ? " · " + x.participants + " participants" : ""}</figcaption></figure>` : `<figure class="miss"><div>Capture failed</div><figcaption>#${x.seq} · ${safe(clock(x.at, m.tz))} · ${safe(x.error || "")}</figcaption></figure>`).join("");
  const recs = m.recordings.filter((r) => r.path).map((r) => `<li><a href="${rel(r.path)}">${safe(path.basename(r.path))}</a> – ${safe(r.status)}${r.duration ? ", " + dur(r.duration * 1000) : ""}${r.size ? ", " + mb(r.size) : ""}</li>`).join("") || "<li>No recording</li>";
  const log = m.logs.map((l) => `<li class="${l.status}"><time>${safe(clock(l.at, m.tz))}</time> <b>${safe(l.service)}</b> ${safe(l.event)}${l.detail ? " – " + safe(l.detail) : ""}</li>`).join("");
  const sum = summary(m).filter(([k]) => k !== "Recording file path").map(([k, v]) => `<tr><th>${safe(k)}</th><td>${k === "Google Meet link" ? `<a href="${safe(v)}">${safe(v)}</a>` : safe(v)}</td></tr>`).join("");
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe(m.setup.name)} – Lecture Report</title><style>
:root{--bg:#f6faf7;--card:#fff;--ink:#10261a;--muted:#5b6b62;--line:#dce8df;--mint:#aaffaa}
.dark{--bg:#0d1511;--card:#14201a;--ink:#e8f5ec;--muted:#9cb0a4;--line:#253a2d}
body{margin:0;font:14px/1.5 Segoe UI,Inter,Arial,sans-serif;background:var(--bg);color:var(--ink)}header{background:var(--mint);color:#10261a;padding:22px 32px}header h1{margin:0;font-size:24px}
main{max-width:1200px;margin:0 auto;padding:24px}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin-bottom:18px}h2{margin:0 0 12px;font-size:17px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}thead th{cursor:pointer;background:rgba(170,255,170,.18)}
.ok{color:#16753a}.warn{color:#9a6400}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}figure{margin:0}figure img{width:100%;border-radius:8px;border:1px solid var(--line)}figcaption{font-size:12px;color:var(--muted)}
.miss div{height:120px;display:grid;place-items:center;border:1px dashed #c44;border-radius:8px;color:#c44}ul.log{list-style:none;padding:0;max-height:420px;overflow:auto}ul.log li{padding:3px 0;border-bottom:1px solid var(--line)}li.error{color:#c44}li.warning{color:#9a6400}
.bar{display:flex;gap:8px;margin:0 0 14px}button,input{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink)}input{flex:1}
@media print{.bar,button{display:none}section{break-inside:avoid}}</style></head><body><header><h1>${safe(m.setup.name)}</h1><div>${safe(BRAND)} · generated ${safe(stamp(m.generatedAt, m.tz))}</div></header><main>
<div class="bar"><button onclick="print()">Print report</button><button onclick="document.body.classList.toggle('dark')">Light / dark</button><button onclick="exportCsv()">Export attendance (CSV)</button></div>
<section><h2>Lecture summary</h2><table>${sum}</table></section>
<section><h2>Attendance</h2><p>${safe(m.attendance.status)}</p><div class="bar"><input id="q" placeholder="Search participants" oninput="filter()"></div><table id="att"><thead><tr><th>Participant</th><th>First join</th><th>Last leave</th><th>Duration</th><th>%</th><th>Rejoins</th><th>Notes</th><th>Status</th><th>Verification</th><th>Source</th></tr></thead><tbody>${rows || `<tr><td colspan="10">No attendance records are available.</td></tr>`}</tbody></table></section>
<section><h2>Recording</h2><ul>${recs}</ul></section>
<section><h2>Screenshot evidence</h2><div class="grid">${shots || "No screenshots."}</div></section>
<section><h2>Activity timeline</h2><ul class="log">${log}</ul></section>
<p style="color:var(--muted);font-size:12px">Attendance shows presence in the meeting only. It does not prove attention, engagement or learning.</p></main>
<script>function filter(){const q=document.getElementById("q").value.toLowerCase();for(const r of document.querySelectorAll("#att tbody tr"))r.style.display=r.innerText.toLowerCase().includes(q)?"":"none"}
document.querySelectorAll("#att thead th").forEach((th,i)=>th.onclick=()=>{const b=document.querySelector("#att tbody"),rs=[...b.rows],d=th.dataset.d=th.dataset.d==="1"?"0":"1";rs.sort((x,y)=>{const a=x.cells[i]?.dataset.v??x.cells[i]?.innerText,c=y.cells[i]?.dataset.v??y.cells[i]?.innerText;const n=parseFloat(a)-parseFloat(c);return (isNaN(n)?String(a).localeCompare(c):n)*(d==="1"?1:-1)});rs.forEach(r=>b.appendChild(r))});
function exportCsv(){const t=[...document.querySelectorAll("#att tr")].map(r=>[...r.cells].map(c=>'"'+c.innerText.replace(/"/g,'""')+'"').join(",")).join("\\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([t],{type:"text/csv"}));a.download="attendance.csv";a.click()}</script></body></html>`;
  fs.writeFileSync(file, page, "utf8");
  return file;
}
module.exports = { excel, pdf, htmlReport, shotIndex, summary, stamp, dur, NA };
