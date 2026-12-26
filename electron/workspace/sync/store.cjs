"use strict";
// Master Sync Studio: one DuckDB file per project. Every change goes through one serial queue, and each change is one
// transaction, so a crash in the middle of an import leaves the last committed state. Reads use a second connection and
// therefore never see a half-written import.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const DB = () => require("@duckdb/node-api");
const fail = (m, code = "STORE") => Object.assign(Error(m), { code });
const VERSION = 1;
// Columns are plain types without constraints: DuckDB indexes make delete-then-insert of one key in a transaction fragile.
const SCHEMA = [
  `create table if not exists meta (k varchar, v varchar)`,
  `create table if not exists files (path varchar, root varchar, name varchar, size bigint, mtime double, print varchar, status varchar, error varchar, seen double, imported double, tries integer default 0)`,
  `create table if not exists sheets (file varchar, sheet varchar, kind varchar, confidence double, header integer, decided boolean, reasons varchar, rows integer, mapping varchar, hidden boolean)`,
  `create table if not exists raw (file varchar, sheet varchar, row integer, dest varchar, key varchar, vals varchar, hash varchar, ok boolean, approved boolean, ts double)`,
  `create table if not exists master (dest varchar, key varchar, vals varchar, hash varchar, status varchar, file varchar, sheet varchar, row integer, updated double)`,
  `create table if not exists issues (id varchar, dest varchar, key varchar, file varchar, sheet varchar, row integer, col varchar, rule varchar, message varchar, severity varchar, decision varchar, ts double)`,
  `create table if not exists duplicates (id varchar, dest varchar, key varchar, rows varchar, decision varchar, ts double)`,
  `create table if not exists conflicts (id varchar, dest varchar, key varchar, diffs varchar, decision varchar, ts double)`,
  `create table if not exists deletions (id varchar, path varchar, keys varchar, decision varchar, ts double)`,
  `create table if not exists jobs (id varchar, kind varchar, args varchar, status varchar, ts double, error varchar)`,
  `create table if not exists versions (version integer, ts double, file varchar, backup varchar, hash varchar, size bigint, counts varchar)`,
  `create table if not exists audit (ts double, who varchar, action varchar, detail varchar)`,
  `create table if not exists decisions (kind varchar, ref varchar, value varchar, who varchar, ts double)`,
  `create table if not exists review (id varchar, file varchar, sheet varchar, dest varchar, source varchar, what varchar, detail varchar, ts double)`,
];
const MIGRATIONS = { 1: SCHEMA };
// BigInt and DuckDB value objects become plain JSON-friendly values.
const plain = (v) => (typeof v === "bigint" ? Number(v) : v && typeof v === "object" && "micros" in v ? Number(v.micros) / 1000 : v);
// Whole-file encryption in DuckDB needs its 52 MB httpfs extension for secure writes, so sensitive values are encrypted field by field instead (secret.cjs).
async function openStore(file, { memory = 512, threads = 2 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { DuckDBInstance } = DB();
  let inst;
  try { inst = await DuckDBInstance.create(file, { threads: String(threads), memory_limit: memory + "MB", autoinstall_known_extensions: "false", autoload_known_extensions: "false", allow_community_extensions: "false", temp_directory: path.join(path.dirname(file), "tmp") }); }
  catch (e) { throw fail("The project database could not be opened. " + String(e.message).split("\n")[0].slice(0, 160), "STORE_OPEN"); }
  const w = await inst.connect(), r = await inst.connect();
  const rows = async (c, sql, p) => (await c.runAndReadAll(sql, p)).getRowObjects().map((o) => { for (const k in o) o[k] = plain(o[k]); return o; });
  let chain = Promise.resolve(), closed = false, writing = false;
  /** The single writer. `fn` gets the write connection; everything it does commits together or not at all. */
  function write(fn) {
    const go = async () => {
      if (closed) throw fail("The project database is closed.", "CLOSED");
      writing = true; await w.run("begin transaction");
      try { const out = await fn(tx); await w.run("commit"); return out; } catch (e) { await w.run("rollback").catch(() => {}); throw e; } finally { writing = false; }
    };
    const p = chain.then(go, go); chain = p.catch(() => {}); return p;
  }
  const tx = {
    run: (sql, p) => w.run(sql, p),
    all: (sql, p) => rows(w, sql, p),
    /** Many rows at once through the appender; `cols` gives the order and type of each value. */
    async append(table, cols, list) {
      if (!list.length) return; const a = await w.createAppender(table);
      try { for (const o of list) { for (const [k, t] of cols) { const v = o[k]; if (v === null || v === undefined) a.appendNull(); else if (t === "i") a.appendInteger(v | 0); else if (t === "b") a.appendBigInt(BigInt(Math.round(v))); else if (t === "d") a.appendDouble(+v); else if (t === "o") a.appendBoolean(!!v); else a.appendVarchar(String(v)); } a.endRow(); } } finally { a.closeSync(); }
    },
  };
  // Schema migrations run in the queue like any change.
  await write(async (t) => {
    await t.run(SCHEMA[0]); const [m] = await t.all("select v from meta where k = 'version'"), have = m ? Number(m.v) : 0;
    if (have > VERSION) throw fail("This project was saved by a newer version of the application.", "STORE_NEWER");
    for (let v = have + 1; v <= VERSION; v++) for (const s of MIGRATIONS[v]) await t.run(s);
    await t.run("delete from meta where k = 'version'"); await t.run("insert into meta values ('version', $1)", [String(VERSION)]);
  });
  return {
    file, write, tx,
    all: (sql, p) => rows(r, sql, p),
    async one(sql, p) { return (await rows(r, sql, p))[0] || null; },
    get busy() { return writing; },
    /** Waits for queued writes, then closes. */
    async close() { if (closed) return; await chain; closed = true; try { w.closeSync(); r.closeSync(); inst.closeSync?.(); } catch { /* Already closed. */ } },
  };
}
const COLS = {
  raw: [["file"], ["sheet"], ["row", "i"], ["dest"], ["key"], ["vals"], ["hash"], ["ok", "o"], ["approved", "o"], ["at", "d"]],
  master: [["dest"], ["key"], ["vals"], ["hash"], ["status"], ["file"], ["sheet"], ["row", "i"], ["updated", "d"]],
  issues: [["id"], ["dest"], ["key"], ["file"], ["sheet"], ["row", "i"], ["col"], ["rule"], ["message"], ["severity"], ["decision"], ["at", "d"]],
  sheets: [["file"], ["sheet"], ["kind"], ["confidence", "d"], ["header", "i"], ["decided", "o"], ["reasons"], ["rows", "i"], ["mapping"], ["hidden", "o"]],
  duplicates: [["id"], ["dest"], ["key"], ["rows"], ["decision"], ["at", "d"]],
  conflicts: [["id"], ["dest"], ["key"], ["diffs"], ["decision"], ["at", "d"]],
  review: [["id"], ["file"], ["sheet"], ["dest"], ["source"], ["what"], ["detail"], ["at", "d"]],
};
/** A SQL list of quoted text values, for `in (...)` with many keys. Values are escaped, never trusted. */
const list = (a) => (a.length ? a.map((s) => "'" + String(s).replaceAll("'", "''") + "'").join(",") : "''");
const home = (dir, uid, id) => path.join(dir, "sync", uid, id);
module.exports = { openStore, COLS, list, home, VERSION, memory: () => Math.round(Math.min(2048, Math.max(256, (os.totalmem() / 2 ** 30) * 64))) };
