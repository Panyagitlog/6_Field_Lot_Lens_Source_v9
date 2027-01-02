"use strict";
// Master Sync Studio: notices new, changed, renamed and removed workbooks. Windows change notifications from a NAS are
// unreliable, so polling runs as well; a notification only makes the next look come sooner. A file is read only after
// its size and time stayed the same across two looks, so a file that is still being copied or saved is left alone.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const BOOKS = new Set([".xlsx", ".xls", ".xlsm", ".xlsb", ".csv"]), MB = 1024 * 1024;
const low = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const under = (root, p) => { const a = low(root), b = low(p); return a === b || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep); };
/** The destination, its backups folder and the reports are written by this module and must never be read back as sources. */
function ignorer(project, extra = []) {
  const d = project.destination ? path.resolve(project.destination) : "", skip = [...(d ? [d, backups(d)] : []), project.backups, project.reports, ...extra].filter(Boolean);
  return (p) => { const n = path.basename(p); return n.startsWith("~$") || n.startsWith(".") || /\.(tmp|part|bak)$/i.test(n) || skip.some((s) => s && under(s, p)); };
}
const backups = (dest, chosen) => chosen || path.join(path.dirname(dest), path.parse(dest).name + " Backups");
/** True when the folder answers within `ms`. A disconnected share can hang a call for a long time. */
async function reachable(root, ms = 4000) {
  let t; const ask = fsp.stat(root).then((s) => s.isDirectory(), () => false);
  const on = await Promise.race([ask, new Promise((ok) => (t = setTimeout(ok, ms, false)))]); clearTimeout(t); return on;
}
/** Every workbook below the root. Folders that cannot be listed are named, not silently skipped. */
async function list(root, recursive, skip, out = { files: [], folders: 0, errors: [] }, masterInput = false, documents = false) {
  let ents; try { ents = await fsp.readdir(root, { withFileTypes: true }); } catch (e) { out.errors.push({ path: root, code: e.code }); return out; }
  out.folders++;
  if (masterInput && recursive) {
    const key = (name) => name.toLowerCase().replace(/[ _-]+/g, "");
    const combined = (name) => ["excelcombined", "pdfcombined", "combinedexcel", "combinedpdf"].includes(key(name));
    const dirs = ents.filter((e) => e.isDirectory());
    const preferred = dirs.filter((e) => combined(e.name));
    if (!combined(path.basename(root))) {
      if (preferred.length) ents = preferred;
      else if (key(path.basename(root)) !== "output") {
        const output = dirs.find((e) => key(e.name) === "output");
        if (output) {
          const folder = path.join(root, output.name);
          return skip(folder) ? out : list(folder, true, skip, out, true, documents);
        }
      }
    }
  }
  for (const e of ents) { const p = path.join(root, e.name); if (skip(p)) continue; if (e.isDirectory()) { if (recursive) await list(p, true, skip, out, false, documents); } else if (e.isFile() && (BOOKS.has(path.extname(e.name).toLowerCase()) || (documents && /\.pdf$/i.test(e.name)))) out.files.push(p); }
  return out;
}
/** Size, time and a SHA-256 of the first and last megabyte plus the size: cheap, and it survives a rename. */
async function fingerprint(file) {
  const s = await fsp.stat(file), h = crypto.createHash("sha256"), fd = await fsp.open(file, "r");
  try { const a = Buffer.alloc(Math.min(MB, s.size)); await fd.read(a, 0, a.length, 0); h.update(a); if (s.size > MB) { const b = Buffer.alloc(Math.min(MB, s.size - MB)); await fd.read(b, 0, b.length, s.size - b.length); h.update(b); } } finally { await fd.close(); }
  h.update(String(s.size)); return { size: s.size, mtime: Math.round(s.mtimeMs), print: h.digest("hex") };
}
const stat = (f) => fsp.stat(f).then((s) => ({ size: s.size, mtime: Math.round(s.mtimeMs) }), (e) => ({ error: e.code }));
/**
 * Compares the folders with what is known. `known` maps path → { size, mtime, print, status, root }.
 * Returns what changed. Files on a root that does not answer are "offline", never removed.
 */
async function scan(project, known, { settle = 1000, extra = [], masterInput = false, documents = false } = {}) {
  const skip = ignorer(project, extra), out = { changed: [], renamed: [], removed: [], offline: [], back: [], waiting: [], unreadable: [], folders: 0, roots: [] };
  const seen = new Set();
  for (const src of project.sources || []) {
    const root = path.resolve(src.path), on = await reachable(root);
    out.roots.push({ path: root, online: on });
    if (!on) { for (const [p, k] of known) if (under(root, p) && k.status !== "offline" && k.status !== "missing") out.offline.push(p); for (const p of known.keys()) if (under(root, p)) seen.add(low(p)); continue; }
    const l = await list(root, src.recursive !== false, skip, undefined, masterInput, documents); out.folders += l.folders; out.unreadable.push(...l.errors);
    const first = new Map();
    for (const f of l.files) { if (seen.has(low(f))) continue; seen.add(low(f)); const s = await stat(f); if (s.error) continue; const k = known.get(f); if (k && k.size === s.size && k.mtime === s.mtime && k.status !== "missing") { if (k.status === "offline") out.back.push(f); continue; } first.set(f, { ...s, root }); }
    if (first.size && settle) await new Promise((r) => setTimeout(r, settle));
    for (const [f, a] of first) {
      const b = await stat(f); if (b.error) continue;
      if (b.size !== a.size || b.mtime !== a.mtime) { out.waiting.push(f); continue; } // Still being written.
      try { const fp = await fingerprint(f), k = known.get(f); if (k && k.print === fp.print && k.status !== "missing") { out.back.push(f); continue; } out.changed.push({ path: f, root, ...fp }); }
      catch (e) { if (["EBUSY", "EPERM", "EACCES"].includes(e.code)) out.waiting.push(f); }
    }
  }
  for (const [p, k] of known) if (!seen.has(low(p)) && k.status !== "missing") out.removed.push(p);
  // The same content under a new name is a rename, not a deletion and a new file.
  for (const p of [...out.removed]) { const k = known.get(p), i = out.changed.findIndex((c) => c.print === k.print && !known.has(c.path)); if (k.print && i >= 0) { out.renamed.push({ from: p, ...out.changed[i] }); out.changed.splice(i, 1); out.removed.splice(out.removed.indexOf(p), 1); } }
  return out;
}
/**
 * Keeps looking for one project: fs.watch where it works, polling always. Looks never overlap; a notification during a
 * look asks for one more. `look()` does the work and returns when it is finished.
 */
function createWatcher({ project, look, debounce = 800, onError = () => {} }) {
  let timer = null, soon = null, watchers = [], running = false, again = false, paused = false, stopped = false;
  async function tick() {
    if (paused || stopped) return; if (running) { again = true; return; }
    running = true; try { await look(); } catch (e) { onError(e); } finally { running = false; }
    if (again && !stopped) { again = false; nudge(); }
  }
  function nudge() { if (stopped || paused) return; clearTimeout(soon); soon = setTimeout(tick, debounce); soon.unref?.(); }
  function arm() {
    for (const src of project.sources || []) {
      try { const w = fs.watch(src.path, { recursive: src.recursive !== false, persistent: false }, (_e, name) => { if (name && /(^|[\\/])~\$/.test(String(name))) return; nudge(); }); w.on("error", () => {}); watchers.push(w); } catch { /* Polling still runs. */ } // A share that cannot be watched is still polled.
    }
    const ms = Math.max(5, Number(project.schedule?.poll) || 30) * 1000; timer = setInterval(tick, ms); timer.unref?.();
  }
  return {
    start() { stopped = false; arm(); nudge(); return this; },
    stop() { stopped = true; clearInterval(timer); clearTimeout(soon); for (const w of watchers) try { w.close(); } catch { /* Already closed. */ } watchers = []; },
    pause() { paused = true; }, resume() { paused = false; nudge(); },
    tick, nudge,
    get paused() { return paused; }, get running() { return running; },
  };
}
/** Waiting time before the next try of a locked file: 5 s, 10 s, 20 s … up to 10 minutes. */
const backoff = (tries) => Math.min(600000, 5000 * 2 ** Math.max(0, tries - 1));
module.exports = { scan, list, fingerprint, reachable, ignorer, backups, createWatcher, backoff, under, BOOKS };
