'use strict';
// Text clean-up and comparison helpers shared by the importer, the OCR parser and the matcher.
const USN = /^\d{2}JCSV\d{6}$/;
const ENROL = /^(DMCFSJU\d{5}|DMCCW\d{4,5})$/;

const squash = (v) => String(v ?? '').replace(/[\s\u00a0\u200e\u200f\u202a-\u202f]+/g, ' ').trim();
const cleanName = (v) => squash(v).toUpperCase();
const words = (v) => cleanName(v).replace(/[^A-Z ]+/g, ' ').split(' ').filter(Boolean);
/** Same letters, ignoring word order, spacing and punctuation. */
const nameKey = (v) => words(v).sort().join(' ');
const tightKey = (v) => words(v).join('');

function phone10(v) {
  const d = String(v ?? '').replace(/\.0$/, '').replace(/\D/g, '');
  const p = d.slice(-10);
  return /^[6-9]\d{9}$/.test(p) ? p : '';
}

/** 0-100 similarity based on the longest common subsequence. */
function similar(a, b) {
  if (a === b) return 100;
  if (!a || !b) return 0;
  let prev = new Uint16Array(b.length + 1), cur = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++)
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    [prev, cur] = [cur, prev];
  }
  return (200 * prev[b.length]) / (a.length + b.length);
}
// Name keys and letter counts are kept, because the same few hundred names are compared again and again
const seen = new Map();
function profile(name) {
  let p = seen.get(name);
  if (!p) {
    if (seen.size > 20000) seen.clear();
    const k = nameKey(name), t = tightKey(name), n = new Uint8Array(26);
    for (let i = 0; i < t.length; i++) n[t.charCodeAt(i) - 65]++;
    seen.set(name, (p = { k, t, n, gaps: k.length - t.length }));
  }
  return p;
}
/** Similarity of two names, or 0 as soon as the letters alone show it cannot reach `min`. */
function nameScore(a, b, min = 0) {
  const x = profile(a), y = profile(b);
  if (min) {
    let common = 0;
    for (let i = 0; i < 26; i++) common += Math.min(x.n[i], y.n[i]);
    const best = Math.max((200 * common) / (x.t.length + y.t.length || 1), (200 * (common + Math.min(x.gaps, y.gaps))) / (x.k.length + y.k.length || 1));
    if (best < min) return 0;
  }
  return Math.max(similar(x.k, y.k), similar(x.t, y.t));
}

function subjectParts(v) {
  const s = cleanName(v).replace(/\(?\s*LEVEL\s*-?\s*\d\s*\)?/g, ' ').replace(/WORK INTEGRATED/g, ' ');
  return {
    advanced: /ADVANCED/.test(s),
    kind: /DIPLOMA/.test(s) ? 'DIPLOMA' : /CERTIFICATE/.test(s) ? 'CERTIFICATE' : '',
    field: s.replace(/ADVANCED|SKILL|DIPLOMA|CERTIFICATE|\bIN\b/g, ' ').replace(/[^A-Z ]/g, ' ').replace(/ +/g, ' ').trim(),
  };
}
function sameSubject(a, b) {
  const x = subjectParts(a), y = subjectParts(b);
  return x.advanced === y.advanced && x.kind === y.kind && similar(x.field, y.field) >= 85;
}
module.exports = { USN, ENROL, squash, cleanName, nameKey, tightKey, phone10, similar, nameScore, sameSubject };
