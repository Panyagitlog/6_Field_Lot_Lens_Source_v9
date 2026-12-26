'use strict';
const path = require('node:path'), os = require('node:os'), fs = require('node:fs'), zlib = require('node:zlib');
const { createWorker } = require('tesseract.js');
const { parseScreenshot, isComplete } = require('./parse.cjs');

// Inside Lot Lens the strong model is copied beside the fast one when building (npm run build:exam-tracker).
const BUNDLED = path.join(__dirname, 'lang', 'eng-best.traineddata.gz');
const strongFile = () => (fs.existsSync(BUNDLED) ? BUNDLED : path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int', 'eng.traineddata.gz'));
const FAST = path.join(__dirname, 'lang', 'eng-fast.traineddata');
const TEXT = { text: true, blocks: false, hocr: false, tsv: false };
const lanes = () => Math.max(1, Math.min(8, os.cpus().length - 1, Math.floor(os.totalmem() / 1e9)));

/**
 * Offline OCR in two steps. Every image is read by the fast model. If anything is missing, or the name is not
 * exactly a known student, the strong model reads it again, so speed never decides a match.
 * `scale(file, factor)` returns an enlarged image, or null. `known(job, parsed)` says whether the name is a student.
 */
/** `workerPath`: a plain Node reader thread, so tesseract.js does not take Electron for a web page (Lot Lens passes its own). */
function makeOcr({ workDir, scale, known = () => false, size = lanes(), workerPath }) {
  let pool, strong;
  const limit = (p, ms, what) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what)), ms); })]).finally(() => clearTimeout(t)); };
  /** Model files are unpacked into the app's folder and read as a local cache, so nothing is fetched online. */
  async function workers(kind, count) {
    const cachePath = path.join(workDir, `reader-${kind}`), file = path.join(cachePath, 'eng.traineddata');
    const data = kind === 'fast' ? fs.readFileSync(FAST) : zlib.gunzipSync(fs.readFileSync(strongFile()));
    if (!fs.existsSync(file) || fs.statSync(file).size !== data.length) { fs.mkdirSync(cachePath, { recursive: true }); fs.writeFileSync(file, data); }
    const one = () => new Promise((ok, no) => { createWorker('eng', 1, { cachePath, cacheMethod: 'readOnly', errorHandler: no, ...(workerPath ? { workerPath } : {}) }).then(ok, no); });
    return limit(Promise.all(Array.from({ length: count }, one)), 60000, 'the screenshot reader did not start. Close the app and open it again.');
  }
  const start = () => { if (!pool) { pool = workers('fast', size); pool.catch(() => { pool = null; }); } return pool; };
  // Strong readers are few and shared; a lane waits its turn
  const free = [], waiting = [];
  async function borrow() {
    if (!strong) { strong = workers('strong', Math.max(1, Math.ceil(size / 3))).then((l) => { for (const w of l) give(w); return l; }); strong.catch(() => { strong = null; }); }
    await strong;
    return free.pop() || new Promise((ok) => waiting.push(ok));
  }
  const give = (w) => { const next = waiting.shift(); if (next) next(w); else free.push(w); };
  async function pass(w, file, factor, psm) {
    if (w.psm !== psm) { await w.setParameters({ tessedit_pageseg_mode: psm }); w.psm = psm; }
    const { data } = await limit(w.recognize(scale(file, factor) || fs.readFileSync(file), {}, TEXT), 60000, 'took too long');
    return parseScreenshot(data.text);
  }
  async function read(w, job) {
    const quick = await pass(w, job.file, 1.5, '6').catch(() => null);
    if (quick && isComplete(quick) && known(job, quick)) return quick;
    const s = await borrow();
    try {
      let best = null;
      for (const [factor, psm] of [[1.5, '6'], [2.5, '4'], [2, '11']]) {
        const p = await pass(s, job.file, factor, psm);
        if (!best) best = p; else for (const k of Object.keys(p)) best[k] ||= p[k];
        if (isComplete(best)) break;
      }
      return best;
    } finally { give(s); }
  }
  async function run(next, onDone) {
    const list = await start();
    await Promise.all(list.map(async (w) => { for (let j; (j = next()); ) { let p; try { p = await read(w, j); } catch (e) { p = { error: String(e?.message || e) }; } onDone(j, p); } }));
  }
  /** Ends every reader, so memory is given back when the window closes. A reading in progress stops with an error. */
  async function close() {
    const lists = [pool, strong].filter(Boolean);
    pool = strong = null; free.length = 0; waiting.length = 0;
    for (const l of lists) { try { for (const w of await l) await w.terminate().catch(() => {}); } catch { /* never started */ } }
  }
  return { run, warm: () => start().catch(() => {}), close, size };
}
module.exports = { makeOcr };
