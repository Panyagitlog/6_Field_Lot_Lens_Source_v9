'use strict';
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const JSZip = require('jszip'), { DatabaseSync } = require('node:sqlite');
const { eachEntry, kind } = require('./intake.cjs');
const SHA = /^[0-9a-f]{64}$/;

/* ---------- one exam for a teammate ---------- */
async function writeExamFile(db, id, store, to) {
  const z = new JSZip(), d = db.dumpExam(id), seen = new Set();
  z.file('exam.json', JSON.stringify(d));
  for (const s of d.shots) { const f = `${s.sha}.${s.ext}`; if (!seen.has(f) && fs.existsSync(path.join(store, f))) { seen.add(f); z.file(f, fs.createReadStream(path.join(store, f)), { compression: 'STORE' }); } }
  await new Promise((ok, no) => z.generateNodeStream({ streamFiles: true, compression: 'DEFLATE' }).on('error', no).pipe(fs.createWriteStream(to)).on('finish', ok).on('error', no));
}
async function readExamFile(db, file, store) {
  let d = null;
  await eachEntry(file, (b, e) => b === 'exam.json' && e.uncompressedSize < 100e6, (_, buf) => { try { d = JSON.parse(buf.toString('utf8')); } catch { /* reported below */ } });
  if (d?.format !== 'dmcfs-exam' || !Array.isArray(d.roster) || !Array.isArray(d.shots) || !d.exam?.uid || !/^\d{4}-\d{2}-\d{2}$/.test(d.exam.date)) throw new Error('This is not an exam file from Exam Tracker.');
  if (d.version > 1) throw new Error('This file was made with a newer version of Exam Tracker. Update this computer first.');
  // An image is kept only if its content matches the fingerprint in its name
  await eachEntry(file, (b, e) => /^[0-9a-f]{64}\.(jpg|png|webp)$/.test(b) && e.uncompressedSize < 30e6, async (b, buf) => {
    if (kind(buf) !== b.slice(65) || crypto.createHash('sha256').update(buf).digest('hex') !== b.slice(0, 64)) return;
    const to = path.join(store, b); if (!fs.existsSync(to)) await fsp.writeFile(to, buf);
  });
  return db.mergeExam(d, (s) => SHA.test(s.sha) && ['jpg', 'png', 'webp'].includes(s.ext) && fs.existsSync(path.join(store, `${s.sha}.${s.ext}`)));
}

/* ---------- backup ---------- */
const DIR = 'Exam Tracker Backup', KEEP = 14;
async function copyNew(from, to) {
  await fsp.mkdir(to, { recursive: true });
  const have = new Set(await fsp.readdir(to)); let n = 0;
  for (const f of await fsp.readdir(from).catch(() => [])) if (/^[0-9a-f]{64}\.\w+$/.test(f) && !have.has(f)) { const tmp = path.join(to, `${f}.part`); await fsp.copyFile(path.join(from, f), tmp); await fsp.rename(tmp, path.join(to, f)); n++; }
  return n;
}
/** A dated copy of the database, plus any screenshots not copied before. The newest 14 database copies are kept. */
async function backup(db, store, dir, day) {
  const root = path.join(dir, DIR), name = `exam-tracker-${day}.db`, to = path.join(root, name), tmp = `${to}.part`;
  await fsp.mkdir(root, { recursive: true });
  await copyNew(store, path.join(root, 'screenshots'));
  await fsp.rm(tmp, { force: true }); db.snapshot(tmp); await fsp.rename(tmp, to);
  for (const f of (await fsp.readdir(root)).filter((x) => /^exam-tracker-\d{4}-\d{2}-\d{2}\.db$/.test(x)).sort().slice(0, -KEEP)) await fsp.rm(path.join(root, f), { force: true });
  return to;
}
function inspect(file) {
  let d;
  try {
    d = new DatabaseSync(file, { readOnly: true });
    if (d.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('damaged');
    return { exams: d.prepare('SELECT count(*) n FROM exams').get().n, students: d.prepare('SELECT count(*) n FROM students').get().n, shots: d.prepare('SELECT count(*) n FROM shots').get().n };
  } catch { throw new Error('This is not a working Exam Tracker backup.'); } finally { d?.close(); }
}

/** Newest app file in a shared folder, if it is newer than this version. */
function newer(dir, version) {
  const v = (s) => s.split('.').map(Number), gt = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };
  let best = null;
  for (const f of fs.readdirSync(dir)) { const m = f.match(/Exam.?Tracker.*?(\d+\.\d+\.\d+).*\.(zip|exe)$/i); if (m && gt(v(m[1]), v(best?.version || version))) best = { version: m[1], file: path.join(dir, f) }; }
  return best;
}
module.exports = { writeExamFile, readExamFile, backup, inspect, copyNew, newer };
