'use strict';
const ExcelJS = require('exceljs');
const { fmtDate, fmtTime, rowNote } = require('./match.cjs');

const NAVY = 'FF102A43', FILL = { done: 'FFD9F2E6', duplicate: 'FFFCE8C8', review: 'FFDCE9F7', missing: 'FFF9DCDC', notlisted: 'FFE9E3F5', absent: 'FFE4E7EB' };
const num = (v) => (/^\d{1,10}$/.test(v) ? Number(v) : v);
const when = (s) => (s.date ? `${fmtDate(s.date)} ${fmtTime(s.time)}`.trim() : '');

function sheet(wb, name, cols, rows, statusCol) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
  rows.forEach((r) => ws.addRow(r));
  const h = ws.getRow(1);
  h.height = 24;
  h.eachCell((c) => { c.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; c.alignment = { vertical: 'middle' }; });
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: cols.length } };
  const ci = cols.findIndex((c) => c[1] === statusCol) + 1;
  if (ci) rows.forEach((r, i) => { const f = FILL[r._s]; if (f) { const c = ws.getRow(i + 2).getCell(ci); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: f } }; c.font = { bold: true }; } });
  if (!rows.length) { ws.getCell('A2').value = 'No records'; ws.getCell('A2').font = { italic: true, color: { argb: 'FF627D98' } }; }
  return ws;
}

async function writeReport(file, exam, result) {
  const { rows, shots, totals } = result;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'DMCFS Exam Tracker'; wb.created = new Date();
  const sum = wb.addWorksheet('Summary', { pageSetup: { paperSize: 9, fitToPage: true, fitToHeight: 0 } });

  const last = rows.length + 1, L = "'Exam List'!$D$2:$D$" + last;
  sheet(wb, 'Exam List', [['Sr No', 'sr', 8], ['Login ID', 'usn', 16], ['Student Name', 'name', 34], ['Remark', 'remark', 18], ['Submitted At', 'at', 21], ['Extra Screenshots', 'extra', 18], ['Enrolment No', 'enrol', 17], ['Course', 'course', 52], ['Company', 'company', 38], ['Phone', 'phone', 14], ['Note', 'note', 44], ['Call Status', 'call_status', 18], ['Call Note', 'call_note', 30]],
    rows.map((r) => ({ ...r, _s: r.status, at: when({ date: r.submitted_date, time: r.submitted_time }), sr: num(r.sr), phone: num(r.phone), extra: r.extra || null, note: rowNote(r) })), 'remark');
  const shotRow = (s) => { const r = byId.get(s.roster_id); return { _s: s.status, file: s.orig_name, seen: s.name, usn: r?.usn || '', name: r?.name || '', subject: s.subject, at: when(s), sender: s.sender || '', grp: s.grp || '', remark: s.remark, reason: s.reason }; };
  const only = (k) => shots.filter((s) => s.status === k);
  const cols = [['Screenshot File', 'file', 34], ['Name in Screenshot', 'seen', 32], ['Submitted At', 'at', 21], ['Remark', 'remark', 18], ['Reason', 'reason', 52], ['Login ID', 'usn', 16], ['Matched Student', 'name', 32], ['Subject', 'subject', 52], ['WhatsApp Sender', 'sender', 22], ['WhatsApp Group', 'grp', 30]];
  sheet(wb, 'Not Received', [['Company', 'company', 42], ['Student Name', 'name', 34], ['Phone', 'phone', 14], ['Login ID', 'usn', 16], ['Call Status', 'call_status', 18], ['Call Note', 'call_note', 30], ['Course', 'course', 52]],
    rows.filter((r) => r.status === 'missing').map((r) => ({ ...r, phone: num(r.phone), company: r.company || 'Company not given' })).sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name)));
  sheet(wb, 'Duplicate Entries', cols, only('duplicate').map(shotRow), 'remark');
  sheet(wb, 'Need Review', cols, only('review').map(shotRow), 'remark');
  sheet(wb, 'Not in Exam List', cols, only('notlisted').map((s) => ({ ...shotRow(s), usn: (s.master || []).map((m) => m.usn).join(', '), name: s.master?.[0]?.name || '' })), 'remark');
  sheet(wb, 'All Screenshots', cols, shots.map(shotRow), 'remark');

  sum.columns = [{ width: 40 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }];
  sum.addRow([exam.name]).font = { size: 16, bold: true, color: { argb: NAVY } };
  sum.addRow([`Exam date ${fmtDate(exam.date)}`]);
  sum.addRow([`Report made ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`]);
  sum.addRow([]);
  const title = (cells) => { const r = sum.addRow(cells); r.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; }); };
  const cnt = (t, result) => (rows.length ? { formula: `COUNTIF(${L},"${t}")`, result } : 0);
  title(['Students', 'Count']);
  const a = sum.rowCount + 1;
  sum.addRow(['Exam Done', cnt('Exam Done', totals.done)]);
  sum.addRow(['Need Review', cnt('Need Review', totals.rowReview)]);
  sum.addRow(['Not Received', cnt('Not Received', totals.missing)]);
  sum.addRow(['Absent', cnt('Absent', totals.absent)]);
  const t = sum.addRow(['Total students', { formula: `SUM(B${a}:B${a + 3})`, result: totals.listed }]); t.font = { bold: true };
  sum.addRow(['Repeated rows in the exam list', cnt('Duplicate Entry', totals.listDuplicates)]);
  if (totals.byHand) sum.addRow(['Exam Done marked by hand (included above)', totals.byHand]);
  if (exam.end_time) sum.addRow([`Submitted after ${fmtTime(exam.end_time)}`, totals.late]);
  if (exam.start_time) sum.addRow([`Submitted before ${fmtTime(exam.start_time)}`, totals.early]);
  sum.addRow([]);
  title(['Screenshots', 'Count']);
  for (const [k, v] of [['Received', totals.shots], ['Counted as Exam Done', totals.done - totals.byHand], ['Duplicate Entry', totals.duplicate], ['Need Review', totals.review], ['Not in Exam List', totals.notlisted], ['Ignored', totals.ignored], ...(totals.pending ? [['Not read yet', totals.pending]] : [])]) sum.addRow([k, v]);
  sum.addRow([]);
  if (shots.some((s) => s.grp)) {
    title(['WhatsApp group', 'Screenshots', 'Exam Done', 'Need Review', 'Duplicate']);
    const m = new Map();
    for (const s of shots) { const k = s.grp || 'Group not known', x = m.get(k) || { n: 0 }; x.n++; x[s.status] = (x[s.status] || 0) + 1; m.set(k, x); }
    for (const [k, x] of [...m].sort((p, q) => q[1].n - p[1].n)) sum.addRow([k, x.n, x.done || 0, x.review || 0, x.duplicate || 0]);
    sum.addRow([]);
  }
  title(['Company', 'Students', 'Exam Done', 'Need Review', 'Not Received', 'Absent', 'Done %']);
  const g = new Map();
  for (const r of rows) if (r.status !== 'duplicate') { const k = r.company || 'Company not given'; const x = g.get(k) || { n: 0, done: 0, review: 0, missing: 0, absent: 0 }; x.n++; x[r.status]++; g.set(k, x); }
  for (const [k, x] of [...g].sort((p, q) => q[1].missing - p[1].missing || p[0].localeCompare(q[0]))) sum.addRow([k, x.n, x.done, x.review, x.missing, x.absent, { formula: `IF(B${sum.rowCount + 1}=0,0,C${sum.rowCount + 1}/B${sum.rowCount + 1})`, result: x.done / x.n }]).getCell(7).numFmt = '0%';
  await wb.xlsx.writeFile(file);
}
module.exports = { writeReport };
