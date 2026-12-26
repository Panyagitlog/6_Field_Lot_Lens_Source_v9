"use strict";
// Local DataHub index. SQLite FTS5 lives on this computer, never on the share. NAS files are only read.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { inside, key } = require("./access.cjs");
const { sha256 } = require("./vault.cjs");
const C = require("./classify.cjs");
const { clean } = require("../modules/common.cjs");
const VERSION = 1;
const SKIP_DIR = /^(\$recycle\.bin|system volume information|node_modules|\.git|backups|transaction-journals)$/i;
const SKIP_FILE = /^(~\$|\.|thumbs\.db$|desktop\.ini$)/i;
const TEXTUAL = new Set(["pdf", "docx", "xlsx", "xlsm", "pptx", "odt", "ods", "odp", "csv", "txt", "md", "json", "xml", "html", "htm"]);
const SHEETS = new Set(["xlsx", "xlsm", "ods", "csv", "xls"]);
const LIMIT = 80 * 1048576;
const TYPES = {
  pdf: ["pdf"], word: ["doc", "docx", "odt", "rtf"], excel: ["xls", "xlsx", "xlsm", "ods", "csv"], slides: ["ppt", "pptx", "odp"],
  image: ["jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp", "gif", "avif"], archive: ["zip", "7z", "rar", "gz", "tar", "zst"], media: ["mp4", "mov", "mkv", "avi", "webm", "mp3", "wav", "m4a", "ogg", "flac"], text: ["txt", "md", "json", "xml", "html", "htm"],
};
const extOf = (f) => path.extname(f).slice(1).toLowerCase();
function simhash(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (words.length < 20) return null;
  const v = new Int32Array(64);
  for (let i = 0; i + 2 < words.length && i < 20000; i++) {
    const h = crypto.createHash("md5").update(words[i] + " " + words[i + 1] + " " + words[i + 2]).digest();
    for (let b = 0; b < 64; b++) v[b] += h[b >> 3] & (1 << (b & 7)) ? 1 : -1;
  }
  const out = Buffer.alloc(8);
  for (let b = 0; b < 64; b++) if (v[b] > 0) out[b >> 3] |= 1 << (b & 7);
  return out.toString("hex");
}
const bits = Array.from({ length: 256 }, (_, i) => i.toString(2).replace(/0/g, "").length);
const distance = (a, b) => {
  const x = Buffer.from(a, "hex"), y = Buffer.from(b, "hex");
  let n = 0;
  for (let i = 0; i < 8; i++) n += bits[x[i] ^ y[i]];
  return n;
};
/** Text for search. Office files are read as data: macros and active content are never executed. */
async function extract(file, ext, { ocr } = {}) {
  const E = require("./engines.cjs");
  if (ext === "pdf") {
    const bytes = await fsp.readFile(file),
      { pages, count } = await E.pdfText(bytes, { pages: 40 });
    let text = pages.join("\n");
    if (text.replace(/\s/g, "").length >= 20) return { text, pages: count, status: "text" };
    if (!ocr) return { text: "", pages: count, status: "scan" };
    const doc = await E.openPdf(bytes);
    try {
      const { canvas } = await E.renderPage(doc, 1, { scale: 200 / 72 }),
        w = await E.ocr("eng");
      text = (await w.recognize(canvas.toBuffer("image/png"), {}, { text: true })).data.text;
    } finally {
      await doc.destroy();
    }
    return { text, pages: count, status: "ocr" };
  }
  if (["docx", "xlsx", "xlsm", "pptx", "odt", "ods", "odp"].includes(ext)) {
    const b = await fsp.readFile(file);
    if (require("./compress.cjs").zipSize(b) > 300 * 1048576) throw Object.assign(Error("The unpacked content is too large."), { code: "TOO_LARGE" });
    const zip = await require("jszip").loadAsync(b),
      parts = Object.keys(zip.files).filter((n) => /^(word\/(document|header\d*|footer\d*)|xl\/(sharedStrings|worksheets\/sheet\d+)|ppt\/slides\/slide\d+|content)\.xml$/.test(n)).slice(0, 60);
    let text = "";
    for (const n of parts) {
      const xml = await zip.file(n).async("string");
      // Plain worksheet numbers are kept; shared-string indexes are not text.
      const cells = /worksheets/.test(n) ? [...xml.matchAll(/<c(?![^>]*t="s")[^>]*>.*?<\/c>/gs)].map((m) => m[0]).join(" ") : xml;
      text += cells.replace(/<\/(w:p|a:p|text:p|si|c|row|table:table-row)>/g, "\n").replace(/<(w:tab|w:br|text:tab)[^>]*>/g, " ").replace(/<[^>]+>/g, "").replace(/&(lt|gt|amp|quot|apos);/g, (_, k) => ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" })[k]) + "\n";
      if (text.length > 400000) break;
    }
    return { text, status: "text" };
  }
  const fd = await fsp.open(file);
  try {
    const { buffer, bytesRead } = await fd.read(Buffer.alloc(1 << 20), 0, 1 << 20, 0);
    let text = buffer.subarray(0, bytesRead).toString(bytesRead > 1 && buffer[0] === 0xff && buffer[1] === 0xfe ? "utf16le" : "utf8");
    if (/html?/.test(ext)) text = text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
    return { text, status: "text" };
  } finally {
    await fd.close();
  }
}
class Hub {
  constructor({ file, access }) {
    this.file = file;
    this.access = access;
    this.open();
  }
  open() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    try {
      this.prepare();
    } catch (e) {
      this.db.close(); // Windows cannot replace a damaged index while it is still open.
      throw e;
    }
  }
  prepare() {
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=8000; PRAGMA temp_store=MEMORY;");
    const have = this.db.prepare("PRAGMA user_version").get().user_version;
    if (have && have !== VERSION) this.db.exec("DROP TABLE IF EXISTS docs; DROP TABLE IF EXISTS ids; DROP TABLE IF EXISTS fts; DROP TABLE IF EXISTS scans;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY, pkey TEXT UNIQUE NOT NULL, path TEXT NOT NULL, dir TEXT NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL,
        size INTEGER NOT NULL, mtime INTEGER NOT NULL, hash TEXT, status TEXT NOT NULL DEFAULT 'pending', error TEXT, category TEXT NOT NULL DEFAULT 'unknown', confidence REAL NOT NULL DEFAULT 0,
        student TEXT, company TEXT, plant TEXT, program TEXT, date TEXT, pages INTEGER, sim TEXT, scan INTEGER NOT NULL DEFAULT 0, indexed_at INTEGER);
      CREATE INDEX IF NOT EXISTS d_size ON docs(size); CREATE INDEX IF NOT EXISTS d_status ON docs(status); CREATE INDEX IF NOT EXISTS d_cat ON docs(category); CREATE INDEX IF NOT EXISTS d_time ON docs(mtime); CREATE INDEX IF NOT EXISTS d_hash ON docs(hash);
      CREATE TABLE IF NOT EXISTS ids(doc INTEGER NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(doc, kind, value)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS i_value ON ids(value);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(name, folder, ids, meta, body, tokenize="unicode61 remove_diacritics 0 categories 'L* N* Co M*'");
      CREATE TABLE IF NOT EXISTS scans(id INTEGER PRIMARY KEY, root TEXT, started INTEGER, finished INTEGER, found INTEGER, indexed INTEGER, removed INTEGER, failed INTEGER, state TEXT);
      PRAGMA user_version=${VERSION};`);
    const q = (s) => this.db.prepare(s);
    this.q = {
      get: q("SELECT id,size,mtime FROM docs WHERE pkey=?"),
      seen: q("UPDATE docs SET scan=? WHERE id=?"),
      add: q("INSERT INTO docs(pkey,path,dir,name,ext,size,mtime,scan,status) VALUES(?,?,?,?,?,?,?,?,?)"),
      change: q("UPDATE docs SET path=?,size=?,mtime=?,scan=?,status=?,hash=NULL,error=NULL WHERE id=?"),
      fts: q("INSERT INTO fts(rowid,name,folder,ids,meta,body) VALUES(?,?,?,?,?,?)"),
      unfts: q("DELETE FROM fts WHERE rowid=?"),
      unids: q("DELETE FROM ids WHERE doc=?"),
      id: q("INSERT OR IGNORE INTO ids VALUES(?,?,?)"),
      del: q("DELETE FROM docs WHERE id=?"),
      ids: q("SELECT kind,value FROM ids WHERE doc=?"),
      byKey: q("SELECT * FROM docs WHERE pkey=?"),
    };
  }
  close() {
    this.db.close();
  }
  tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  drop(id) {
    this.q.unfts.run(id);
    this.q.unids.run(id);
    this.q.del.run(id);
  }
  /** A file that stopped the engine is retried once, then reported as failed instead of being read forever. */
  resume() {
    this.db.exec("UPDATE docs SET status='failed', error='The file stopped the reading engine.' WHERE status='reading' AND error='retry'; UPDATE docs SET status='pending', error='retry' WHERE status='reading';");
  }
  /** Rows for locations that are no longer authorised disappear from the local index. */
  enforce() {
    let n = 0;
    const roots = this.access.restricted();
    const rows = this.db.prepare("SELECT id,path FROM docs").all().filter((r) => roots.some((x) => inside(x, r.path)) || !this.access.roots().some((x) => inside(x, r.path)));
    this.tx(() => rows.forEach((r) => (this.drop(r.id), n++)));
    return n;
  }
  allowedDir(dir) {
    const real = fs.lstatSync(dir, { throwIfNoEntry: false });
    return real?.isDirectory() && !real.isSymbolicLink() && !this.access.isRestricted(dir);
  }
  /**
   * Incremental scan of one authorised folder. Unchanged files cost one stat. Index rows are removed only when
   * their own folder was listed successfully, so a dropped connection never empties the index.
   */
  async scan(root, { stopped = () => false, progress = () => {}, force = false } = {}) {
    root = this.access.assertRead(root);
    if (!fs.existsSync(root)) throw Object.assign(Error("The folder is offline or missing: " + root), { code: "NAS_OFFLINE" });
    const scan = Number(this.db.prepare("INSERT INTO scans(root,started,state) VALUES(?,?,'running')").run(root, Date.now()).lastInsertRowid);
    const stat = { root, found: 0, changed: 0, indexed: 0, removed: 0, failed: 0, folders: 0, skipped: 0 };
    const listed = [],
      queue = [root];
    let batch = [];
    const flush = () => {
      if (!batch.length) return;
      this.tx(() => {
        for (const [f, st] of batch) {
          const k = key(f),
            ext = extOf(f),
            old = this.q.get.get(k),
            m = Math.round(st.mtimeMs),
            state = TEXTUAL.has(ext) && st.size <= LIMIT && st.size > 0 ? "pending" : "name";
          if (old && old.size === st.size && old.mtime === m && !force) this.q.seen.run(scan, old.id);
          else if (old) {
            this.q.change.run(f, st.size, m, scan, state, old.id);
            stat.changed++;
          } else {
            const id = Number(this.q.add.run(k, f, key(path.dirname(f)), path.basename(f), ext, st.size, m, scan, state).lastInsertRowid);
            this.describe(id, f, "", {}); // Searchable by name at once. Content follows.
            stat.changed++;
          }
        }
      });
      batch = [];
    };
    const visit = async (dir) => {
      let list;
      try {
        if (!this.allowedDir(dir)) return void stat.skipped++;
        list = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        stat.skipped++;
        return;
      }
      stat.folders++;
      let whole = true;
      const files = [];
      for (const e of list) {
        const f = path.join(dir, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) {
          if (!SKIP_DIR.test(e.name) && !this.access.restricted().some((r) => inside(r, f))) queue.push(f);
        } else if (e.isFile() && !SKIP_FILE.test(e.name)) files.push(f);
      }
      for (let i = 0; i < files.length; i += 16)
        for (const [j, st] of (await Promise.all(files.slice(i, i + 16).map((f) => fsp.stat(f).catch((e) => (e.code === "ENOENT" ? null : ((whole = false), null)))))).entries())
          if (st) {
            batch.push([files[i + j], st]);
            stat.found++;
          }
      if (whole) listed.push(key(dir));
      if (batch.length >= 400) flush();
      progress({ ...stat, stage: "Listing files", file: dir });
    };
    while (queue.length && !stopped()) await Promise.all(queue.splice(-4).map(visit));
    flush();
    if (!stopped() && fs.existsSync(root)) {
      const has = new Set(listed),
        gone = this.db.prepare("SELECT id,dir,path FROM docs WHERE scan<>?").all(scan).filter((r) => inside(root, r.path) && (has.has(r.dir) || this.parentGone(r.dir, has, root)));
      this.tx(() => gone.forEach((r) => this.drop(r.id)));
      stat.removed = gone.length;
    }
    const todo = this.db.prepare("SELECT id,path,ext,name FROM docs WHERE status='pending' ORDER BY mtime DESC").all().filter((r) => inside(root, r.path));
    for (const [i, r] of todo.entries()) {
      if (stopped()) break;
      progress({ ...stat, stage: "Reading content", file: r.path, done: i, total: todo.length });
      this.db.prepare("UPDATE docs SET status='reading' WHERE id=?").run(r.id);
      try {
        const x = await extract(r.path, r.ext, { ocr: this.access.config.ocrIndexing });
        const info = await C.analyse(x.text.slice(0, 60000), r.name, { patterns: this.access.config.identifiers, spreadsheet: SHEETS.has(r.ext) });
        this.tx(() => {
          this.describe(r.id, r.path, x.text, info);
          this.db.prepare("UPDATE docs SET status=?,error=NULL,category=?,confidence=?,student=?,company=?,plant=?,program=?,date=?,pages=?,sim=?,indexed_at=? WHERE id=?").run(x.status, info.category, info.confidence, info.student || null, info.company || null, info.plant || null, info.program || null, info.date || null, x.pages ?? null, simhash(x.text), Date.now(), r.id);
        });
        stat.indexed++;
      } catch (e) {
        if (!fs.existsSync(root)) {
          this.db.prepare("UPDATE docs SET status='pending' WHERE id=?").run(r.id);
          this.finish(scan, stat, "offline");
          throw Object.assign(Error("The connection to " + root + " was lost. The index keeps what it had."), { code: "NAS_OFFLINE" });
        }
        stat.failed++;
        this.db.prepare("UPDATE docs SET status=?,error=? WHERE id=?").run(e.code === "PASSWORD" ? "locked" : "failed", String(e.message).slice(0, 200), r.id);
      }
    }
    this.finish(scan, stat, stopped() ? "stopped" : "completed");
    return { ...stat, state: stopped() ? "stopped" : "completed" };
  }
  finish(id, s, state) {
    this.db.prepare("UPDATE scans SET finished=?,found=?,indexed=?,removed=?,failed=?,state=? WHERE id=?").run(Date.now(), s.found, s.indexed, s.removed, s.failed, state, id);
  }
  // A removed folder is confirmed by its nearest listed ancestor no longer containing it.
  parentGone(dir, has, root) {
    let cur = dir;
    while (inside(root, cur)) {
      const up = path.dirname(cur);
      if (has.has(key(up))) return !fs.existsSync(cur);
      if (up === cur) break;
      cur = up;
    }
    return false;
  }
  describe(id, file, text, info) {
    const ids = info.ids || C.identifiers(path.basename(file).replace(/_/g, " "), this.access.config.identifiers);
    this.q.unfts.run(id);
    this.q.unids.run(id);
    for (const i of ids) this.q.id.run(id, i.kind, i.value);
    // The numeric tail lets employees type 90001 instead of DMCFSJU90001. Aadhaar numbers never enter the index.
    const words = ids.flatMap((i) => [i.value, i.value.replace(/^\D+/, "")]).join(" ");
    this.q.fts.run(id, C.maskText(path.basename(file)), path.dirname(file), words, C.maskText([info.student, info.company, info.plant, info.program, C.CATEGORIES[info.category]].filter(Boolean).join(" ")), C.maskText(text).slice(0, 300000));
  }
  static match(q) {
    const words = String(q || "").normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    return words.slice(0, 12).map((w) => '"' + w + '"*').join(" ");
  }
  shape(r, extra = {}) {
    return { path: r.path, name: r.name, dir: path.dirname(r.path), ext: r.ext, size: r.size, modified: r.mtime, category: r.category, categoryName: C.CATEGORIES[r.category], confidence: r.confidence, status: r.status, error: r.error || "", student: r.student || "", company: r.company || "", plant: r.plant || "", program: r.program || "", date: r.date || "", pages: r.pages || 0, hash: r.hash || "", ids: this.q.ids.all(r.id).map((x) => ({ ...x })), ...extra };
  }
  /** Ranked search. Every result is checked against the live path policy before it is returned. */
  search({ q = "", category = "", type = "", from = 0, to = 0, folder = "", sort = "relevance", limit = 60, offset = 0 } = {}) {
    const m = Hub.match(q),
      where = [],
      args = [];
    if (m) {
      where.push("fts MATCH ?");
      args.push(m);
    }
    if (category) where.push("d.category=?"), args.push(category);
    if (TYPES[type]) where.push("d.ext IN (" + TYPES[type].map(() => "?").join() + ")"), args.push(...TYPES[type]);
    if (from) where.push("d.mtime>=?"), args.push(from);
    if (to) where.push("d.mtime<?"), args.push(to);
    if (folder) where.push("(d.dir=? OR substr(d.dir,1,?)=?)"), args.push(key(folder), key(folder).length + 1, key(folder) + path.sep);
    const order = { relevance: m ? "instr(lower(d.name),?)>0 DESC, bm25(fts,10,2,14,6,1)" : "d.mtime DESC", newest: "d.mtime DESC", oldest: "d.mtime", name: "d.name COLLATE NOCASE", largest: "d.size DESC" }[sort] || "d.mtime DESC";
    if (order.includes("instr")) args.push(String(q).trim().toLowerCase()); // A file named after the query comes first.
    const sql = "SELECT d.*" + (m ? ", snippet(fts,4,'\u0001','\u0002','…',14) AS snip" : "") + " FROM docs d" + (m ? " JOIN fts ON fts.rowid=d.id" : "") + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY " + order + " LIMIT ? OFFSET ?";
    const st = this.db.prepare(sql),
      out = [];
    let at = offset,
      more = false;
    for (;;) {
      const rows = st.all(...args, limit + 1, at);
      for (const r of rows) {
        if (out.length === limit) {
          more = true;
          break;
        }
        at++;
        if (this.access.canRead(r.path)) out.push(this.shape(r, { snippet: r.snip || "" }));
      }
      if (more || rows.length <= limit) break;
    }
    return { items: out, next: more ? at : null };
  }
  info(file) {
    const r = this.q.byKey.get(key(file));
    return r ? this.shape(r) : null;
  }
  inFolder(dir) {
    return new Map(this.db.prepare("SELECT * FROM docs WHERE dir=?").all(key(dir)).map((r) => [r.pkey, this.shape(r)]));
  }
  /** Hash only files that share a size, then group equal hashes. Nothing is deleted or moved. */
  async duplicates({ stopped = () => false, progress = () => {} } = {}) {
    const rows = this.db.prepare("SELECT * FROM docs WHERE size>0 AND size IN (SELECT size FROM docs WHERE size>0 GROUP BY size HAVING COUNT(*)>1) ORDER BY size DESC").all().filter((r) => this.access.canRead(r.path));
    const todo = rows.filter((r) => !r.hash),
      put = this.db.prepare("UPDATE docs SET hash=? WHERE id=? AND mtime=?");
    let failed = 0;
    for (const [i, r] of todo.entries()) {
      if (stopped()) break;
      progress({ stage: "Comparing content", file: r.path, done: i, total: todo.length });
      try {
        r.hash = await sha256(r.path);
        put.run(r.hash, r.id, r.mtime);
      } catch {
        failed++;
      }
    }
    const by = new Map();
    for (const r of rows) if (r.hash) by.set(r.hash, [...(by.get(r.hash) || []), r]);
    const exact = [...by.values()].filter((g) => g.length > 1).map((g) => ({ kind: "exact", waste: g[0].size * (g.length - 1), items: g.sort((a, b) => a.mtime - b.mtime).map((r) => this.shape(r)) }));
    return { exact: exact.sort((a, b) => b.waste - a.waste), similar: this.similar(new Set(exact.flatMap((g) => g.items.map((i) => i.path)))), failed, stopped: stopped() };
  }
  // Template letters share most words, so two documents with different identifiers are never called similar.
  similar(skip = new Set()) {
    const rows = this.db.prepare("SELECT * FROM docs WHERE sim IS NOT NULL").all().filter((r) => !skip.has(r.path) && this.access.canRead(r.path)),
      ids = new Map(rows.map((r) => [r.id, this.q.ids.all(r.id).filter((x) => ["enrollment", "maxess", "registration"].includes(x.kind)).map((x) => x.value)])),
      bands = new Map(),
      used = new Set(),
      out = [];
    for (const r of rows) for (let b = 0; b < 4; b++) { const k = b + r.sim.slice(b * 4, b * 4 + 4); bands.set(k, [...(bands.get(k) || []), r]); }
    const clash = (a, b) => ids.get(a.id).length !== ids.get(b.id).length || ids.get(a.id).some((v) => !ids.get(b.id).includes(v)) || (a.student && b.student && a.student !== b.student);
    for (const r of rows) {
      if (used.has(r.id)) continue;
      const group = new Map([[r.id, r]]);
      for (let b = 0; b < 4; b++) for (const o of (bands.get(b + r.sim.slice(b * 4, b * 4 + 4)) || []).slice(0, 2000)) if (!used.has(o.id) && o.id !== r.id && distance(r.sim, o.sim) <= 3 && !clash(r, o)) group.set(o.id, o);
      if (group.size < 2) continue;
      for (const id of group.keys()) used.add(id);
      out.push({ kind: "similar", waste: 0, items: [...group.values()].map((x) => this.shape(x)) });
      if (out.length >= 500) break;
    }
    return out;
  }
  analytics() {
    const all = (s, ...a) => this.db.prepare(s).all(...a).map((r) => ({ ...r })),
      one = (s) => ({ ...this.db.prepare(s).get() });
    const roots = this.access.roots();
    const folders = new Map();
    for (const r of all("SELECT dir, COUNT(*) n, SUM(size) bytes FROM docs GROUP BY dir")) {
      const root = roots.filter((x) => inside(x, r.dir)).sort((a, b) => b.length - a.length)[0];
      const label = root ? path.relative(root, r.dir).split(path.sep)[0] || path.basename(root) || root : r.dir;
      const f = folders.get(label) || { folder: label, n: 0, bytes: 0 };
      f.n += r.n;
      f.bytes += r.bytes;
      folders.set(label, f);
    }
    const ext = all("SELECT ext, COUNT(*) n, SUM(size) bytes FROM docs GROUP BY ext");
    return {
      total: one("SELECT COUNT(*) n, COALESCE(SUM(size),0) bytes, COALESCE(MAX(indexed_at),0) last FROM docs"),
      categories: all("SELECT category, COUNT(*) n, SUM(size) bytes FROM docs GROUP BY category ORDER BY n DESC").map((r) => ({ ...r, name: C.CATEGORIES[r.category] })),
      types: Object.entries(TYPES).map(([type, list]) => ({ type, ...ext.filter((e) => list.includes(e.ext)).reduce((s, e) => ({ n: s.n + e.n, bytes: s.bytes + e.bytes }), { n: 0, bytes: 0 }) })).filter((t) => t.n),
      months: all("SELECT strftime('%Y-%m', mtime/1000, 'unixepoch') month, COUNT(*) n FROM docs GROUP BY month ORDER BY month DESC LIMIT 12").reverse(),
      folders: [...folders.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 12),
      status: all("SELECT status, COUNT(*) n FROM docs GROUP BY status"),
      largest: this.search({ sort: "largest", limit: 10 }).items,
      attention: this.db.prepare("SELECT * FROM docs WHERE status IN ('failed','locked') ORDER BY mtime DESC LIMIT 100").all().filter((r) => this.access.canRead(r.path)).map((r) => this.shape(r)),
      sameSize: one("SELECT COUNT(*) n FROM (SELECT size FROM docs WHERE size>0 GROUP BY size HAVING COUNT(*)>1)").n,
      scans: all("SELECT * FROM scans ORDER BY id DESC LIMIT 10"),
      indexBytes: fs.statSync(this.file).size,
    };
  }
  /** Proposed destinations under Organized. A person reviews and starts the copy. */
  suggest(files) {
    return files.map((f) => {
      const d = this.info(f);
      if (!d) return { path: f, name: path.basename(f), reason: "Not indexed yet", dest: "" };
      if (d.category === "unknown") return { ...d, reason: "The document type is not certain", dest: "" };
      const id = d.ids.find((i) => ["enrollment", "registration", "maxess"].includes(i.kind))?.value || "",
        year = (d.date || new Date(d.modified).toISOString()).slice(0, 4);
      if (!id && !["company", "master"].includes(d.category)) return { ...d, reason: "No identifier found in the document", dest: "" };
      return { ...d, reason: "", dest: path.join("Organized", clean(d.categoryName), ...(d.company ? [clean(d.company, 80)] : []), year, clean([id, d.student].filter(Boolean).join("_") || path.parse(d.name).name, 140) + path.extname(d.name)) };
    });
  }
  check() {
    const r = this.db.prepare("PRAGMA integrity_check").all().map((x) => x.integrity_check);
    let fts = true;
    try {
      this.db.exec("INSERT INTO fts(fts) VALUES('integrity-check')");
    } catch {
      fts = false;
    }
    return { ok: r[0] === "ok" && fts, details: r.slice(0, 5) };
  }
  static rebuild(file) {
    for (const s of ["", "-wal", "-shm"]) fs.rmSync(file + s, { force: true });
  }
}
module.exports = { Hub, TYPES, extract, simhash, distance, SKIP_DIR };
