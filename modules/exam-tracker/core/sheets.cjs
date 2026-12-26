'use strict';
const ExcelJS = require('exceljs');
const path = require('node:path');
const { USN, ENROL, squash, cleanName, phone10 } = require('./text.cjs');

function plain(v) {
  if (v == null) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((x) => x.text).join('');
    if ('result' in v) return plain(v.result);
    if ('text' in v) return plain(v.text);
    return '';
  }
  return v;
}
const str = (v) => (v instanceof Date ? '' : squash(v)).replace(/^#(N\/A|REF!|VALUE!|NAME\?)$/, '');

const HEAD = {
  name: /^(students?|candidates?)('?s)? *(full)? *name|^name( of (the )?(student|candidate))?$/i,
  phone: /phone|mobile|contact|whats ?app/i,
  course: /cou?rse.*name|name.*course|^course|^subject|students? course/i,
  company: /^com[op]any|^comp\.?$|industry (for|name|of)|^industry$/i,
  sr: /^(sr|s)\.? ?no/i,
};

// Result columns shown on a student's page. An allow-list, so passwords, Aadhaar, birth dates and family details stay out.
const EXTRA = /mark|grade|result|remark|status|percentage|exam date|start date|end date|joining|active|batch/i;
const NEVER = /pass ?w|aad|birth|father|mother|mail|course/i;
const show = (v) => (v instanceof Date ? v.toISOString().slice(0, 10).split('-').reverse().join('-') : str(v).slice(0, 80));

/** Read one worksheet. Only name, IDs, course, phone and company are taken: passwords and Aadhaar are never read out. */
function readSheet(ws) {
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    const cells = [];
    for (let c = 1; c <= Math.min(row.cellCount, 45); c++) cells.push(plain(row.getCell(c).value));
    rows.push({ n, cells });
  });
  const hi = rows.slice(0, 8).findIndex((r) => r.cells.some((c) => HEAD.name.test(str(c))));
  if (hi < 0) return { rows: [], problem: 'No "Student Name" heading found' };
  const head = rows[hi].cells.map(str), body = rows.slice(hi + 1);
  const col = (re) => head.findIndex((h) => re.test(h));
  const at = { name: col(HEAD.name), phone: col(HEAD.phone), course: col(HEAD.course), company: col(HEAD.company), sr: col(HEAD.sr) };
  if (at.company < 0) {
    // Several sheets keep the company in a column without a heading
    const width = Math.max(0, ...body.slice(0, 50).map((r) => r.cells.length));
    for (let c = 0; c < width && at.company < 0; c++) {
      if (head[c]) continue;
      const v = body.map((r) => str(r.cells[c])).filter(Boolean);
      if (v.length >= body.length * 0.6 && v.filter((x) => /[A-Za-z]{3}/.test(x) && x.length > 6 && !/\d+year/.test(x)).length >= v.length * 0.8) at.company = c;
    }
  }
  const more = head.map((h, c) => [h, c]).filter(([h]) => h && h.length < 60 && EXTRA.test(h) && !NEVER.test(h));
  const out = [];
  for (const { n, cells } of body) {
    const name = cleanName(str(cells[at.name]));
    if (!/[A-Z]{2}/.test(name)) continue;
    const ids = cells.map((c) => (typeof c === 'string' ? c.replace(/\s/g, '').toUpperCase() : ''));
    const get = (k) => (at[k] >= 0 ? str(cells[at[k]]) : '');
    out.push({ row: n, sr: get('sr') || String(out.length + 1), name, usn: ids.find((x) => USN.test(x)) || '', enrol: ids.find((x) => ENROL.test(x)) || '', course: get('course'), phone: phone10(at.phone >= 0 ? cells[at.phone] : ''), company: get('company'), extra: more.map(([h, c]) => [h, show(cells[c])]).filter(([, v]) => v && !/^\d{12}$/.test(v) && !USN.test(v)) });
  }
  // A list with IDs everywhere except a few stray notes: drop the notes
  const withId = out.filter((r) => r.usn || r.enrol).length;
  const kept = withId > out.length * 0.5 ? out.filter((r) => r.usn || r.enrol) : out;
  return { rows: kept, skipped: out.length - kept.length };
}

async function readBook(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb.worksheets.map((ws) => ({ sheet: ws.name, hidden: ws.state !== 'visible', ...readSheet(ws) }));
}
function guessYear(file) {
  const f = path.basename(file);
  if (/3rd|third|(^|[^a-z])TY/i.test(f)) return 3;
  if (/2nd|second|(^|[^a-z])SY/i.test(f)) return 2;
  if (/1st|first|(^|[^a-z])FY/i.test(f)) return 1;
  return 0;
}
module.exports = { readBook, guessYear };
