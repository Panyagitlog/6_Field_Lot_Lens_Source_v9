'use strict';
const { fmtDate, fmtTime } = require('./match.cjs');
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** One A4 page for people who will not open the Excel file. */
function summaryHtml({ exam, rows, totals: t }) {
  const n = (x) => Number(x).toLocaleString('en-IN'), pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const parts = [['Exam done', t.done, '#16A394'], ['Need review', t.rowReview, '#3B7DC4'], ['Not received', t.missing, '#D98C8C'], ['Absent', t.absent, '#8A98A6']];
  const slot = new Map(), co = new Map();
  for (const r of rows) {
    if (r.status === 'duplicate') continue;
    if (r.submitted_time) { const [h, m] = r.submitted_time.split(':').map(Number), k = Math.floor((h * 60 + m) / 15); slot.set(k, (slot.get(k) || 0) + 1); }
    const k = r.company || 'Company not given', x = co.get(k) || { k, n: 0, done: 0, left: 0 }; x.n++; if (r.status === 'done') x.done++; if (r.status === 'missing') x.left++; co.set(k, x);
  }
  let bars = '';
  if (slot.size) {
    let a = Math.min(...slot.keys()), b = Math.max(...slot.keys()); while (b - a < 9) b++;
    b = Math.min(b, a + 47); const max = Math.max(...slot.values()), at = (k) => fmtTime(`${String(Math.floor(k / 4) % 24).padStart(2, '0')}:${String((k % 4) * 15).padStart(2, '0')}`);
    bars = `<h2>When students submitted</h2><div class="bars">${Array.from({ length: b - a + 1 }, (_, i) => { const v = slot.get(a + i) || 0; return `<span><em>${v || ''}</em><i style="height:${(v / max) * 74}%"></i></span>`; }).join('')}</div><div class="axis"><span>${at(a)}</span><span>Every 15 minutes</span><span>${at(b)}</span></div>`;
  }
  const list = [...co.values()].sort((a, b) => b.left - a.left || b.n - a.n), top = list.slice(0, 12), rest = list.length - top.length;
  const notes = [t.byHand && `${n(t.byHand)} marked done by hand`, t.late && `${n(t.late)} submitted after ${fmtTime(exam.end_time)}`, t.early && `${n(t.early)} submitted before ${fmtTime(exam.start_time)}`, t.duplicate && `${n(t.duplicate)} duplicate screenshots`, t.notlisted && `${n(t.notlisted)} screenshots from students not in the list`, t.pending && `${n(t.pending)} screenshots not read yet`].filter(Boolean);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(exam.name)}</title><style>
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;padding:12mm 16mm;font:10.5pt/1.4 'Segoe UI','Nirmala UI','Noto Sans','Liberation Sans',sans-serif;color:#102A43;-webkit-print-color-adjust:exact;font-variant-numeric:tabular-nums}
h1{font-size:22pt;line-height:1.15;margin:0;overflow-wrap:anywhere}h2{font-size:12pt;margin:7mm 0 2.500mm}p{margin:0;color:#52667A}.lead{font-size:14pt;color:#102A43;margin:7mm 0 3mm}.lead b{color:#0E7C6B}
.bar{display:flex;height:8mm;border-radius:1.500mm;overflow:hidden;background:#E6ECF1;gap:.6mm}.key{display:flex;gap:9mm;margin-top:3mm}.key div{border-left:1.200mm solid;padding-left:2.500mm}.key b{display:block;font-size:17pt;line-height:1.1}
.bars{display:flex;gap:1mm;height:31mm;align-items:flex-end;border-bottom:.3mm solid #9FB1C2}.bars span{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;text-align:center}.bars i{background:#16A394;border-radius:.8mm .8mm 0 0}.bars em{font-style:normal;font-size:8pt;color:#52667A}.axis{display:flex;justify-content:space-between;font-size:8.500pt;color:#52667A;margin-top:1mm}
table{width:100%;border-collapse:collapse}th{text-align:left;font-weight:600;background:#E8EEF4;padding:1.400mm 2mm;white-space:nowrap}td{padding:1mm 2mm;border-bottom:.2mm solid #DDE5EC}.r{text-align:right}td:first-child{max-width:96mm;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}footer{margin-top:5mm;font-size:8.500pt;color:#52667A}</style>
<h1>${esc(exam.name)}</h1><p>Exam date ${fmtDate(exam.date)}${exam.start_time && exam.end_time ? `, ${fmtTime(exam.start_time)} to ${fmtTime(exam.end_time)}` : ''}</p>
<p class="lead"><b>${n(t.done)} of ${n(t.listed)} students (${pct(t.done, t.listed)}%)</b> have completed the exam.</p>
<div class="bar">${parts.filter((p) => p[1]).map((p) => `<i style="flex:${p[1]};background:${p[2]}"></i>`).join('')}</div><div class="key">${parts.map((p) => `<div style="border-color:${p[2]}"><b>${n(p[1])}</b>${p[0]}</div>`).join('')}</div>
${notes.length ? `<p style="margin-top:4mm">Also: ${notes.join('; ')}.</p>` : ''}${bars}
<h2>Companies with most students remaining</h2><table><tr><th>Company</th><th class="r">Students</th><th class="r">Exam done</th><th class="r">Not received</th><th class="r">Done</th></tr>${top.map((c) => `<tr><td>${esc(c.k)}</td><td class="r">${n(c.n)}</td><td class="r">${n(c.done)}</td><td class="r">${n(c.left)}</td><td class="r">${pct(c.done, c.n)}%</td></tr>`).join('')}</table>
<footer>${rest > 0 ? `${n(rest)} more companies are in the Excel report. ` : ''}Made with DMCFS Exam Tracker on ${esc(new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}.</footer></html>`;
}
module.exports = { summaryHtml };
