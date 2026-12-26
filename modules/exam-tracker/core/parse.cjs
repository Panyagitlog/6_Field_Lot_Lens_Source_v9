'use strict';
const { squash } = require('./text.cjs');

/** Pull the four facts we need out of the raw OCR text of a "Submission Successful" page. */
function parseScreenshot(text) {
  const t = String(text || '');
  const out = { submitted: /exam\s+submi?t+ed/i.test(t), name: '', subject: '', date: '', time: '' };
  const m = t.match(/Candidate\s*:?([\s\S]*?)Subject\s*:?([\s\S]*?)(?:Submitted\s*:?([\s\S]*?)(?:Logout|Your proctoring|$)|$)/);
  if (!m) return out;
  // The portal prints names in capitals, so a lone small l or a bar is a misread I
  const raw = /[a-km-z]/.test(m[1]) ? m[1] : m[1].replace(/[l|]/g, 'I');
  out.name = squash(raw.toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/[^A-Z. ]+/g, ' '));
  out.subject = squash(m[2].toUpperCase().replace(/[^A-Z0-9()&\- ]+/g, ' '));
  const when = squash((m[3] || '').replace(/\bOn\b/g, ' '));
  const d = when.match(/(20\d{2})\s*[-–—]\s*(\d{2})\s*[-–—]\s*(\d{2})/);
  if (d && +d[2] >= 1 && +d[2] <= 12 && +d[3] >= 1 && +d[3] <= 31) out.date = `${d[1]}-${d[2]}-${d[3]}`;
  const c = when.match(/(\d{1,2})\s*:\s*(\d{2})\s*([AP])\.?M/i);
  if (c && +c[1] >= 1 && +c[1] <= 12 && +c[2] < 60) {
    const h = (+c[1] % 12) + (c[3].toUpperCase() === 'P' ? 12 : 0);
    out.time = `${String(h).padStart(2, '0')}:${c[2]}`;
  }
  return out;
}
const isComplete = (p) => p.submitted && p.name && p.subject && p.date && p.time;

/** WhatsApp "Export chat" text -> Map(lower-case file name -> sender). Handles Android and iPhone exports. */
function parseChat(text) {
  const map = new Map();
  const clean = String(text || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/[\u202f\u00a0]/g, ' ');
  for (const line of clean.split(/\r?\n/)) {
    const h = line.match(/^\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},? [^\]-]*?(?:\] ?| - )([^:]+): (.*)$/);
    if (!h) continue;
    const f = h[2].match(/<attached: ([^>]+)>|^(.+?\.(?:jpe?g|png|webp)) \(/i);
    if (f) map.set((f[1] || f[2]).trim().toLowerCase(), h[1].trim());
  }
  return map;
}
module.exports = { parseScreenshot, isComplete, parseChat };
