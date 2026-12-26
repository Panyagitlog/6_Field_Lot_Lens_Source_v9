'use strict';
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const yauzl = require('yauzl');
const { parseChat } = require('./parse.cjs');

const IMG = /\.(jpe?g|png|webp)$/i, MAX_IMG = 30e6, MAX_TXT = 60e6, MAX_FILES = 20000;

function kind(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return '';
}
/** Read a zip in memory-safe order; entry names are only labels and never become paths on disk. */
function eachEntry(file, want, fn) {
  return new Promise((ok, bad) => yauzl.open(file, { lazyEntries: true }, (err, zip) => {
    if (err) return bad(new Error('This ZIP file is damaged or not a ZIP'));
    let n = 0;
    zip.on('error', bad); zip.on('end', ok);
    zip.on('entry', (e) => {
      const base = path.posix.basename(e.fileName);
      if (/\/$|__MACOSX/.test(e.fileName) || base.startsWith('.') || !want(base, e) || ++n > MAX_FILES) return zip.readEntry();
      zip.openReadStream(e, (er, st) => {
        if (er) return bad(er.message.includes('encrypted') ? new Error('This ZIP is password protected') : er);
        const parts = [];
        st.on('data', (d) => parts.push(d)); st.on('error', bad);
        st.on('end', () => Promise.resolve(fn(base, Buffer.concat(parts))).then(() => zip.readEntry(), bad));
      });
    });
    zip.readEntry();
  }));
}

/** WhatsApp names its exports "WhatsApp Chat with GROUP.zip" (Android) or "WhatsApp Chat - GROUP.zip" (iPhone). */
const groupFromZip = (f) => (path.basename(f).match(/^WhatsApp Chat (?:with|-) (.+?)(?: ?\(\d+\))?\.zip$/i) || [])[1] || '';

/** Copies images into the app's own store and queues them. Returns {added, repeated, unreadable}. */
function makeIntake(db, storeDir) {
  fs.mkdirSync(storeDir, { recursive: true });
  const t0 = () => ({ added: 0, repeated: 0, unreadable: 0 });
  async function one(examId, name, buf, sender, t, grp) {
    const ext = kind(buf);
    if (!ext) { t.unreadable++; return; }
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const dest = path.join(storeDir, `${sha}.${ext}`);
    if (!fs.existsSync(dest)) await fsp.writeFile(dest, buf);
    if (db.addShot({ exam_id: examId, sha, ext, orig_name: name, sender, grp })) t.added++; else t.repeated++;
  }
  async function zip(examId, file, t, grp) {
    grp ||= groupFromZip(file);
    let chat = new Map();
    await eachEntry(file, (b, e) => /\.txt$/i.test(b) && e.uncompressedSize < MAX_TXT, (_, buf) => { chat = new Map([...chat, ...parseChat(buf.toString('utf8'))]); });
    await eachEntry(file, (b, e) => IMG.test(b) && e.uncompressedSize < MAX_IMG, (b, buf) => one(examId, b, buf, chat.get(b.toLowerCase()), t, grp));
  }
  async function add(examId, files, grp = '') {
    const t = t0();
    for (const f of files) {
      const st = await fsp.stat(f);
      if (st.isDirectory()) { const sub = await add(examId, (await fsp.readdir(f)).filter((x) => IMG.test(x) || /\.zip$/i.test(x)).map((x) => path.join(f, x)), grp); for (const k in t) t[k] += sub[k]; }
      else if (/\.zip$/i.test(f)) await zip(examId, f, t, grp);
      else if (IMG.test(f) && st.size < MAX_IMG) await one(examId, path.basename(f), await fsp.readFile(f), '', t, grp);
    }
    return t;
  }
  return { add };
}

/** Polls a folder and reports files that appeared after the start and have stopped growing. */
function watchFolder(dir, onFiles, every = 2500) {
  const started = Date.now(), done = new Set(), size = new Map();
  let stop = false, first = true, timer;
  async function tick() {
    try {
      const ready = [];
      for (const n of await fsp.readdir(dir)) {
        if (done.has(n) || !(IMG.test(n) || /\.zip$/i.test(n))) continue;
        const st = await fsp.stat(path.join(dir, n)).catch(() => null);
        if (!st?.isFile()) continue;
        if (first && Math.max(st.mtimeMs, st.birthtimeMs) < started) { done.add(n); continue; }
        if (st.size && size.get(n) === st.size) { done.add(n); ready.push(path.join(dir, n)); } else size.set(n, st.size);
      }
      first = false;
      if (ready.length && !stop) await onFiles(ready);
    } catch (e) { onFiles([], e); }
    if (!stop) timer = setTimeout(tick, every);
  }
  tick();
  return () => { stop = true; clearTimeout(timer); };
}
module.exports = { eachEntry, kind, groupFromZip, makeIntake, watchFolder };
