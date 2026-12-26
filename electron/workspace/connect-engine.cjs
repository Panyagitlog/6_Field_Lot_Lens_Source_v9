"use strict";
// DataHub Connect engine. Messages, tasks and announcements travel as immutable event files on the NAS.
//
// Rules that keep the shared data safe without a server:
//  - One writer per log. Each employee on each computer has its own stream; nobody appends to another stream.
//  - Events are numbered without gaps and carry the hash of the event before them, so loss and edits are detected.
//  - An event is written to a staging name, flushed, then published by a link that fails if the name exists.
//  - Edits, reactions and removals are new events. Published files are never rewritten.
//  - Each computer keeps its own local store with a checkpoint per stream. No database is opened over the network.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const POLL = 2000,
  BEAT = 30000,
  ONLINE = 95000,
  BLOCK = 1000,
  MAX_EVENT = 64 * 1024,
  TRIES = 6;
const TEAM = "team",
  NEWS = "announcements";
const REACTIONS = ["👍", "❤️", "😂", "🎉", "🙏", "✅", "👀"];
const STATUSES = ["pending", "progress", "review", "done", "reopened", "cancelled"];
const STATES = ["available", "busy", "away", "dnd"];
const BLOCKED = new Set("exe msi msix appx bat cmd com scr pif ps1 psm1 vbs vbe js jse wsf wsh hta jar reg lnk url dll sys cpl msc inf scf gadget iso img vhd vhdx chm application appref-ms".split(" "));
const fail = (message, code) => Object.assign(Error(message), { code });
const sha = (...x) => { const h = crypto.createHash("sha256"); for (const y of x) h.update(y); return h.digest("hex"); };
const ID = /^[0-9a-f-]{36}$/,
  CONV = /^(team|announcements|[0-9a-f-]{36})$/,
  STREAM = /^[0-9a-f]{16}$/,
  HASH = /^[0-9a-f]{64}$/;
const ext = (f) => path.extname(f).slice(1).toLowerCase();
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const text = (v, max) => (typeof v === "string" && v.length <= max ? v : null);

/** Replace a file this client owns. Windows refuses the rename while a reader has the old file open, so retry. */
async function swap(file, data) {
  const tmp = file + "." + crypto.randomUUID() + ".tmp",
    fd = await fsp.open(tmp, "wx");
  try {
    await fd.writeFile(data);
    await fd.sync();
  } finally {
    await fd.close();
  }
  for (let i = 0; ; i++)
    try {
      return await fsp.rename(tmp, file);
    } catch (e) {
      if (i >= 6 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await wait(30 * 2 ** i);
    }
}
/** Publish without overwriting. The name either appears complete or not at all. */
async function publish(tmp, dest) {
  try {
    await fsp.link(tmp, dest);
  } catch (e) {
    if (e.code === "EEXIST" || e.code === "ENOENT") throw e;
    // Shares without hard links: a rename that refuses to replace is not available, so check, then copy exclusively.
    await fsp.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL);
  }
  await fsp.rm(tmp, { force: true }).catch(() => {});
}
async function hashFile(file, { tick, signal } = {}) {
  const h = crypto.createHash("sha256");
  for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20, signal })) h.update(c), tick?.(c.length);
  return h.digest("hex");
}

// Shape checks for events written by other computers. Anything else is ignored.
const list = (v, max, ok) => Array.isArray(v) && v.length <= max && v.every(ok);
const isFile = (f) => f && ID.test(f.id) && text(f.name, 255) && !/[\\/]/.test(f.name) && Number.isFinite(f.size) && f.size >= 0 && HASH.test(f.sha) && (f.mode === "copy" || (f.mode === "ref" && !!text(f.path, 2000))) && (f.versionOf == null || ID.test(f.versionOf));
const person = (p) => p && !!text(p.id, 100) && text(p.name, 200) !== null;
const SHAPES = {
  create: (b) => text(b.name, 80) && ["channel", "group", "announce"].includes(b.kind) && text(b.desc ?? "", 500) !== null && list(b.members || [], 500, person),
  update: (b) => (b.name == null || text(b.name, 80)) && (b.desc == null || text(b.desc, 500) !== null) && (b.posting == null || ["all", "admins"].includes(b.posting)) && (b.closed == null || typeof b.closed === "boolean"),
  member: (b) => list(b.add || [], 500, person) && list(b.remove || [], 500, (x) => text(x, 100)) && list(b.admins || [], 500, (x) => text(x, 100)) && list(b.demote || [], 500, (x) => text(x, 100)),
  msg: (b) => text(b.text, 8000) !== null && list(b.files || [], 50, isFile) && list(b.mentions || [], 100, (x) => text(x, 100)) && (b.text.trim() || b.files?.length) && (b.reply == null || ID.test(b.reply)),
  edit: (b) => !!text(b.text, 8000),
  remove: () => true,
  react: (b) => REACTIONS.includes(b.emoji) && typeof b.on === "boolean",
  pin: (b) => typeof b.on === "boolean",
  ack: () => true,
  comment: (b) => !!text(b.text, 2000) && (b.file === undefined || ID.test(b.file)),
  task: (b) => text(b.title, 200) && ["task", "review"].includes(b.kind) && text(b.desc ?? "", 4000) !== null && person(b.assignee) && ["low", "normal", "high", "urgent"].includes(b.priority) && (!b.file || isFile(b.file)),
  "task.set": (b) => (b.status == null || STATUSES.includes(b.status)) && (b.assignee == null || person(b.assignee)) && (b.due == null || text(b.due, 10) !== null) && (b.priority == null || ["low", "normal", "high", "urgent"].includes(b.priority)),
  "review": (b) => ["approved", "rejected", "correction"].includes(b.decision) && text(b.text ?? "", 2000) !== null,
};
const ACCESS = ["create", "update", "member"],
  ITEMS = ["msg", "task"];

class Connect {
  /**
   * @param {object} o root: Connect folder on the NAS. db: local file or ":memory:". key: 32 bytes for the local store.
   *   me: { id, name, role, department, designation, device, ip, version }. deviceKey: random id of this Windows account.
   */
  constructor({ root, db = ":memory:", key, me, deviceKey, cache, emit = () => {}, clock = Date.now, limits = {} }) {
    Object.assign(this, { root, me, cache, emit, clock });
    this.limits = { fileBytes: 2048 * 1048576, cacheBytes: 2048 * 1048576, ...limits };
    this.key = key || crypto.randomBytes(32);
    this.protected = !!key;
    this.stream = sha(deviceKey, "|", me.id).slice(0, 16);
    this.offset = 0;
    this.online = false;
    this.error = "";
    this.peers = new Map(); // stream -> presence record
    this.signals = new Map(); // stream -> counter last read
    this.heads = {}; // own published heads: "conv/log" -> seq
    this.behind = new Set(); // "conv/log/stream" to read again on the next pass
    this.access = new Map();
    this.receipts = new Map(); // conv -> Map(stream -> { n, user, d, r })
    this.transfers = new Map();
    this.waiting = []; // transfer slots
    this.moving = 0;
    this.status = "available";
    this.caughtUp = false;
    if (db !== ":memory:") fs.mkdirSync(path.dirname(db), { recursive: true });
    this.db = new DatabaseSync(key ? db : ":memory:"); // Without a protected key nothing is kept on disk.
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS ev(id TEXT PRIMARY KEY, conv TEXT, log TEXT, stream TEXT, seq INT, lam INT, user TEXT, at INT, type TEXT, target TEXT, files INT, seen INT, me INT, ok INT, raw BLOB);
      CREATE INDEX IF NOT EXISTS ev_conv ON ev(conv, type, lam);
      CREATE INDEX IF NOT EXISTS ev_target ON ev(target) WHERE target IS NOT NULL;
      CREATE INDEX IF NOT EXISTS ev_new ON ev(conv) WHERE seen=0;
      CREATE INDEX IF NOT EXISTS ev_stream ON ev(conv, log, stream, seq);
      CREATE TABLE IF NOT EXISTS mark(conv TEXT, log TEXT, stream TEXT, seq INT, hash TEXT, PRIMARY KEY(conv, log, stream));
      CREATE TABLE IF NOT EXISTS outbox(n INTEGER PRIMARY KEY, id TEXT UNIQUE, conv TEXT, log TEXT, state TEXT, error TEXT, tries INT, raw BLOB);
      CREATE TABLE IF NOT EXISTS gap(conv TEXT, log TEXT, stream TEXT, seq INT, reason TEXT, tries INT, at INT, PRIMARY KEY(conv, log, stream, seq));
      CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v BLOB);`);
    this.sql = new Map();
    this.prefs = this.kv("prefs") || { mute: {}, archive: {}, saved: {}, drafts: {}, status: "available" };
    this.prefs.notify = { desktop: true, preview: false, sound: true, ...this.prefs.notify };
    this.status = STATES.includes(this.prefs.status) ? this.prefs.status : "available";
    if (!this.kv("since")) this.kv("since", this.clock());
    this.since = this.kv("since");
    // Anything that was being published when the application closed goes back in the queue.
    this.run("UPDATE outbox SET state='queued' WHERE state='publishing'");
  }
  // --- local store -------------------------------------------------------------------------------------------------
  q(sql) {
    if (!this.sql.has(sql)) this.sql.set(sql, this.db.prepare(sql));
    return this.sql.get(sql);
  }
  all(sql, ...a) { return this.q(sql).all(...a); }
  one(sql, ...a) { return this.q(sql).get(...a); }
  run(sql, ...a) { return this.q(sql).run(...a); }
  seal(s) {
    const iv = crypto.randomBytes(12),
      c = crypto.createCipheriv("aes-256-gcm", this.key, iv);
    return Buffer.concat([iv, c.update(s, "utf8"), c.final(), c.getAuthTag()]);
  }
  open(b) {
    b = Buffer.from(b);
    const d = crypto.createDecipheriv("aes-256-gcm", this.key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8");
  }
  kv(k, v) {
    if (v !== undefined) return void this.run("INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, this.seal(JSON.stringify(v)));
    const r = this.one("SELECT v FROM kv WHERE k=?", k);
    return r && JSON.parse(this.open(r.v));
  }
  parse(row) { return JSON.parse(this.open(row.raw)); }
  now() { return Math.round(this.clock() + this.offset); }
  // --- places on the NAS -------------------------------------------------------------------------------------------
  at(...p) { return path.join(this.root, ...p); }
  slot(conv, log, stream, seq) {
    if (!CONV.test(conv) || !STREAM.test(stream) || !["access", "events"].includes(log)) throw fail("Invalid event address.", "PATH_INVALID");
    return this.at("Conversations", conv, log, stream, String(Math.floor(seq / BLOCK)).padStart(6, "0"), String(seq).padStart(9, "0") + ".json");
  }
  // --- access ------------------------------------------------------------------------------------------------------
  /** Conversation state, folded from its access log in one order on every computer. */
  conv(id) {
    if (this.access.has(id)) return this.access.get(id);
    let c = null;
    if (id === TEAM) c = { id, kind: "channel", name: "Team", desc: "Open to every employee who uses DataHub Connect.", posting: "all", people: new Map(), admins: new Set(), closed: false, at: 0, log: [] };
    if (id === NEWS) c = { id, kind: "announce", name: "Announcements", desc: "Official announcements. Only a Super Admin can publish.", posting: "admins", people: new Map(), admins: new Set(), closed: false, at: 0, log: [] };
    for (const row of this.all("SELECT * FROM ev WHERE conv=? AND log='access' ORDER BY lam, id", id)) {
      const e = this.parse(row),
        b = e.body,
        top = e.role === "SUPER_ADMIN";
      if (e.type === "create") {
        if (c || (b.kind === "announce" && !top)) continue;
        c = { id, kind: b.kind, name: b.name, desc: b.desc || "", posting: b.kind === "announce" ? "admins" : "all", people: new Map(), admins: new Set([e.user]), closed: false, at: e.at, by: e.name, log: [] };
        for (const p of [{ id: e.user, name: e.name }, ...(b.members || [])]) c.people.set(p.id, { name: p.name, spans: [[e.lam, Infinity]] });
      } else if (!c) continue;
      else if (e.type === "update") {
        if (!top && !c.admins.has(e.user)) continue;
        for (const k of ["name", "desc", "posting", "closed"]) if (b[k] != null && !(k === "posting" && c.kind === "announce")) c[k] = b[k];
      } else {
        const self = b.remove?.length === 1 && b.remove[0] === e.user && !b.add?.length && !b.admins?.length && !b.demote?.length;
        if (!top && !c.admins.has(e.user) && !self) continue;
        for (const p of b.add || []) {
          const old = c.people.get(p.id);
          if (!old) c.people.set(p.id, { name: p.name, spans: [[e.lam, Infinity]] });
          else if (old.spans.at(-1)[1] !== Infinity) old.spans.push([e.lam, Infinity]);
        }
        for (const u of b.remove || []) {
          const old = c.people.get(u);
          if (old?.spans.at(-1)[1] === Infinity) old.spans.at(-1)[1] = e.lam;
          c.admins.delete(u);
        }
        for (const u of b.admins || []) if (c.people.get(u)?.spans.at(-1)[1] === Infinity) c.admins.add(u);
        for (const u of b.demote || []) if (c.admins.size > 1) c.admins.delete(u);
      }
      c.log.push({ at: e.at, name: e.name, type: e.type, body: b });
    }
    this.access.set(id, c);
    return c;
  }
  member(c, user = this.me.id, lam) {
    if (!c) return false;
    if (c.kind !== "group") return true;
    const s = c.people.get(user)?.spans;
    return !!s && (lam == null ? s.at(-1)[1] === Infinity : s.some(([a, b]) => lam >= a && lam <= b));
  }
  leads(c, user = this.me.id, role = this.me.role) { return role === "SUPER_ADMIN" ? this.member(c, user) || c.kind !== "group" : c.admins.has(user) && this.member(c, user); }
  manages(c) { return !!c && (this.me.role === "SUPER_ADMIN" || c.admins.has(this.me.id)); }
  posts(c, user = this.me.id, role = this.me.role) { return this.member(c, user) && !c.closed && (c.posting === "all" || this.leads(c, user, role)); }
  mine(id) {
    const c = CONV.test(id) ? this.conv(id) : null;
    if (!c || !this.member(c)) throw fail("You are not a member of this conversation.", "NOT_AUTHORISED");
    return c;
  }
  /** An event counts only if its author was allowed to write it at that point. */
  valid(e) {
    const c = this.conv(e.conv);
    if (!c || !this.member(c, e.user, e.lam)) return false;
    if (e.type === "msg") return c.posting === "all" || e.role === "SUPER_ADMIN" || c.admins.has(e.user);
    return true;
  }
  ids() {
    return [TEAM, NEWS, ...this.all("SELECT DISTINCT conv FROM ev WHERE log='access'").map((r) => r.conv)].filter((x, i, a) => a.indexOf(x) === i);
  }
  regrade(conv) {
    this.access.delete(conv);
    const c = this.conv(conv);
    if (!this.member(c)) {
      // Removed from the group: this computer forgets the conversation.
      if (this.one("SELECT 1 x FROM ev WHERE conv=? AND log='events' LIMIT 1", conv)) {
        this.run("DELETE FROM ev WHERE conv=? AND log='events'", conv);
        this.run("DELETE FROM mark WHERE conv=? AND log='events'", conv);
        this.run("DELETE FROM outbox WHERE conv=? AND log='events'", conv);
      }
      return;
    }
    for (const row of this.all("SELECT * FROM ev WHERE conv=? AND log='events'", conv)) {
      const ok = this.valid(this.parse(row)) ? 1 : 0;
      if (ok !== row.ok) this.run("UPDATE ev SET ok=? WHERE id=?", ok, row.id);
    }
    // Newly added: read what every known computer has published here.
    for (const [s, p] of this.peers) if (p.heads[conv + "/events"]) this.behind.add(conv + "/events/" + s);
  }
  // --- reading -----------------------------------------------------------------------------------------------------
  mark(conv, log, stream) { return this.one("SELECT seq, hash FROM mark WHERE conv=? AND log=? AND stream=?", conv, log, stream) || { seq: 0, hash: "" }; }
  async load(conv, log, stream, seq) {
    const f = this.slot(conv, log, stream, seq),
      st = await fsp.stat(f);
    if (st.size > MAX_EVENT) throw fail("Too large", "DAMAGED");
    const line = await fsp.readFile(f, "utf8");
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      throw fail("Not readable", "DAMAGED");
    }
    const { hash, ...rest } = e;
    if (sha(JSON.stringify(rest)) !== hash) throw fail("Changed after it was published", "DAMAGED");
    if (e.conv !== conv || e.log !== log || e.stream !== stream || e.seq !== seq || !ID.test(e.id) || !Number.isSafeInteger(e.lam) || e.lam < 1 || !Number.isFinite(e.at) || !text(e.user, 100)) throw fail("Wrong address", "DAMAGED");
    return { e, line };
  }
  /** Read one stream in order up to its head. A missing or damaged event is retried, then recorded and passed. */
  async pull(conv, log, stream, head) {
    const start = this.mark(conv, log, stream);
    let { seq, hash } = start,
      got = 0;
    const lane = conv + "/" + log + "/" + stream;
    while (seq < head) {
      const batch = Array.from({ length: Math.min(16, head - seq) }, (_, i) => seq + 1 + i);
      const read = await Promise.all(batch.map((n) => this.load(conv, log, stream, n).catch((error) => ({ error, n }))));
      let stop = false;
      this.db.exec("BEGIN");
      try {
        for (const r of read) {
          const n = seq + 1;
          if (r.error) {
            if (!["ENOENT", "DAMAGED"].includes(r.error.code)) { stop = r.error; break; } // The connection failed: nothing is known about the event.
            const g = this.one("SELECT tries FROM gap WHERE conv=? AND log=? AND stream=? AND seq=?", conv, log, stream, n),
              tries = (g?.tries || 0) + 1;
            this.run("INSERT INTO gap VALUES(?,?,?,?,?,?,?) ON CONFLICT(conv,log,stream,seq) DO UPDATE SET reason=excluded.reason, tries=excluded.tries, at=excluded.at", conv, log, stream, n, r.error.code === "ENOENT" ? "missing" : "damaged", tries, this.now());
            if (tries < TRIES) { stop = true; break; }
            seq = n;
            hash = ""; // The next event starts a new chain.
          } else {
            this.run("DELETE FROM gap WHERE conv=? AND log=? AND stream=? AND seq=?", conv, log, stream, n);
            if (hash && r.e.prev !== hash) this.run("INSERT OR REPLACE INTO gap VALUES(?,?,?,?,?,?,?)", conv, log, stream, n, "chain", TRIES, this.now());
            if (this.ingest(r.e, r.line)) got++;
            seq = n;
            hash = r.e.hash;
          }
        }
        this.run("INSERT INTO mark VALUES(?,?,?,?,?) ON CONFLICT(conv,log,stream) DO UPDATE SET seq=excluded.seq, hash=excluded.hash", conv, log, stream, seq, hash);
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
      if (stop) {
        this.behind.add(lane);
        if (stop !== true) throw stop;
        return got;
      }
    }
    this.behind.delete(lane);
    return got;
  }
  /** Store one event. Returns true when it is new and valid. Runs inside a transaction. */
  ingest(e, line) {
    const peer = this.peers.get(e.stream);
    if (peer && peer.user !== e.user) return false; // A stream belongs to one employee.
    if (!SHAPES[e.type] || !e.body || !SHAPES[e.type](e.body)) return false;
    if ((e.log === "access") !== ACCESS.includes(e.type)) return false;
    const target = e.target && ID.test(e.target) ? e.target : null;
    if (e.log === "events" && !ITEMS.includes(e.type) && !target) return false;
    const own = e.user === this.me.id,
      ok = e.log === "access" || this.valid(e) ? 1 : 0;
    const forMe = !own && e.type === "msg" && (e.body.mentions || []).some((m) => m === this.me.id || m === "all");
    const seen = own || e.type !== "msg" || e.at < this.since ? 1 : 0;
    const r = this.run("INSERT OR IGNORE INTO ev VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", e.id, e.conv, e.log, e.stream, e.seq, e.lam, e.user, Math.round(e.at), e.type, target, e.body.files?.length || (e.type === "task" && e.body.file) ? 1 : 0, seen, forMe ? 1 : 0, ok, this.seal(line));
    if (!r.changes) return false; // Same event id twice.
    if (e.log === "access") this.touched.add(e.conv);
    else {
      this.changed.add(e.conv);
      if (!own) this.receiptsDue = true; // The sender learns that it arrived, before anyone reads it.
      if (ok && !own && this.caughtUp) this.fresh.push(e);
    }
    return !!ok;
  }
  touched = new Set();
  changed = new Set();
  fresh = [];
  // --- synchronisation ---------------------------------------------------------------------------------------------
  async connect() {
    const up = await fsp.stat(path.dirname(this.root)).catch(() => null);
    if (!up?.isDirectory()) throw fail("The DataHub workspace is not connected.", "NAS_OFFLINE"); // Never recreate an unplugged share as a local folder.
    for (const d of ["Conversations", "Presence", "Signals", "Attachments", "Staging"]) await fsp.mkdir(this.at(d), { recursive: true });
    // Own heads survive a lost local store because the NAS keeps them.
    const own = await this.presence(this.stream).catch(() => null);
    for (const [k, n] of Object.entries(own?.heads || {})) this.heads[k] = Math.max(this.heads[k] || 0, n);
    for (const r of this.all("SELECT conv, log, seq FROM mark WHERE stream=?", this.stream)) this.heads[r.conv + "/" + r.log] = Math.max(this.heads[r.conv + "/" + r.log] || 0, r.seq);
    const names = (await fsp.readdir(this.at("Signals"))).filter((n) => n.startsWith(this.stream + "~"));
    this.signal = Math.max(0, ...names.map((n) => Number(n.split("~")[1]) || 0));
    for (const n of names) if (n !== this.stream + "~" + this.signal) await fsp.rm(this.at("Signals", n), { force: true }).catch(() => {});
    this.online = true;
    await this.beat();
    await this.ring(); // Colleagues see this computer at once.
  }
  async presence(stream) {
    const p = JSON.parse(await fsp.readFile(this.at("Presence", stream + ".json"), "utf8"));
    if (p.stream !== stream || !text(p.user, 100) || text(p.name, 200) === null || typeof p.heads !== "object") throw fail("Invalid presence", "DAMAGED");
    for (const k of Object.keys(p.heads)) if (!CONV.test(k.split("/")[0]) || !["access", "events"].includes(k.split("/")[1]) || !Number.isSafeInteger(p.heads[k])) delete p.heads[k];
    return p;
  }
  /** Tell others this client is running, and measure the NAS clock from the time it gives the file. */
  async beat(status = this.status) {
    const { id, name, role, code = "", department = "", designation = "", device, ip = "", version = "" } = this.me,
      file = this.at("Presence", this.stream + ".json"),
      before = this.clock();
    await swap(file, JSON.stringify({ v: 1, stream: this.stream, user: id, name, role, code, department, designation, device, ip, version, status, at: this.now(), heads: this.heads }));
    const after = this.clock(),
      st = await fsp.stat(file);
    const drift = st.mtimeMs - (before + after) / 2;
    this.offset = Math.abs(drift) < 1500 ? 0 : Math.round(drift);
    this.latency = this.clock() - before;
    this.lastBeat = this.clock();
    this.headsDirty = false;
  }
  /** Announce new events. Others list one small folder to learn who has something new. */
  async ring() {
    const next = this.signal + 1,
      from = this.at("Signals", this.stream + "~" + this.signal),
      to = this.at("Signals", this.stream + "~" + next);
    await fsp.rename(from, to).catch(async (e) => {
      if (e.code !== "ENOENT") throw e;
      await fsp.writeFile(to, "");
    });
    this.signal = next;
  }
  async sync({ full = false } = {}) {
    if (this.busy) return this.busy;
    this.busy = this.pass(full).finally(() => (this.busy = null));
    return this.busy;
  }
  async pass(full) {
    const was = this.online;
    try {
      if (!this.online) await this.connect();
      else if (this.clock() - this.lastBeat > BEAT) { await this.beat(); full = true; }
      const names = await fsp.readdir(this.at("Signals")),
        look = new Set(full || !this.caughtUp ? (await fsp.readdir(this.at("Presence"))).filter((n) => /^[0-9a-f]{16}\.json$/.test(n)).map((n) => n.slice(0, 16)) : []);
      for (const n of names) {
        const [s, k] = n.split("~");
        if (STREAM.test(s) && Number(k) > (this.signals.get(s) ?? -1)) look.add(s), this.signals.set(s, Number(k));
      }
      for (const s of look) {
        if (s === this.stream && this.caughtUp) continue;
        try {
          const p = await this.presence(s),
            old = this.peers.get(s);
          if (old && old.user !== p.user) continue; // A stream cannot change its owner.
          this.peers.set(s, p);
          for (const [k, n] of Object.entries(p.heads)) if (n > (old?.heads[k] || 0) || !old) this.behind.add(k + "/" + s);
        } catch (e) {
          if (e.code !== "ENOENT") this.signals.delete(s); // Read it again on the next pass.
        }
      }
      const lanes = [...this.behind].map((x) => x.split("/"));
      for (const [c, log, s] of lanes.filter((x) => x[1] === "access")) await this.pull(c, log, s, this.head(c, log, s));
      this.settle();
      for (const x of [...this.behind]) {
        const [c, log, s] = x.split("/");
        if (log !== "events") continue;
        const conv = this.conv(c);
        // Non-members never read the event log of a group.
        if (!conv || !this.member(conv)) this.behind.delete(x);
        else await this.pull(c, log, s, this.head(c, log, s));
      }
      await this.flush();
      if (this.headsDirty) { await this.beat(); await this.ring(); }
      if (this.receiptsDue) await this.sendReceipts();
      // Receipts of the open conversation: one directory listing every few seconds.
      if (this.viewing && this.clock() - (this.lastLook || 0) > 3000) {
        this.lastLook = this.clock();
        if (await this.readReceipts(this.viewing)) this.changed.add(this.viewing);
      }
      this.error = "";
      const first = !this.caughtUp;
      this.caughtUp = true;
      this.lastSync = this.clock();
      this.report(first || !was);
    } catch (e) {
      this.online = false;
      this.error = e.code || e.message;
      this.report(was);
      if (!["NAS_OFFLINE", "ENOENT", "EIO", "ENETUNREACH", "EHOSTDOWN", "ETIMEDOUT", "EACCES", "EPERM", "EBUSY", "ENOSPC", "ENOTDIR", "UNKNOWN", "ENOTCONN", "ECONNRESET", "ESTALE", "EROFS"].includes(e.code)) throw e;
    }
  }
  head(c, log, s) { return (s === this.stream ? this.heads[c + "/" + log] : this.peers.get(s)?.heads[c + "/" + log]) || 0; }
  settle() {
    for (const c of this.touched) this.regrade(c), this.changed.add(c);
    this.touched.clear();
  }
  report(force) {
    if (this.changed.size || force) this.emit("changed", { conversations: [...this.changed] });
    this.changed.clear();
    const fresh = this.fresh.splice(0);
    for (const e of fresh) {
      const n = this.notice(e);
      if (n) this.emit("notice", { ...n, ...this.prefs.notify });
    }
  }
  /** What an arriving event means for this employee, or nothing. */
  notice(e) {
    const c = this.conv(e.conv),
      quiet = this.prefs.mute[e.conv] || this.status === "dnd",
      base = { conv: e.conv, id: e.id, from: e.name, name: c.name, quiet, at: e.at };
    if (e.type === "msg") {
      const me = (e.body.mentions || []).some((m) => m === this.me.id || m === "all"),
        kind = c.kind === "announce" ? "announcement" : me ? "mention" : e.body.files?.length ? "file" : "message";
      return { ...base, kind, quiet: quiet && !(me && this.status !== "dnd"), text: (e.body.title ? e.body.title + ": " : "") + (e.body.text || e.body.files.map((f) => f.name).join(", ")).slice(0, 200) };
    }
    if (e.type === "task" && e.body.assignee.id === this.me.id) return { ...base, kind: e.body.kind === "review" ? "review" : "task", text: e.body.title };
    if (["review", "task.set"].includes(e.type)) {
      const t = this.task(e.target);
      if (!t) return null;
      if (e.type === "review" && t.user === this.me.id && t.assignee.id === e.user) return { ...base, id: t.id, kind: "decision", text: t.title + ": " + { approved: "Approved", rejected: "Rejected", correction: "Correction requested" }[e.body.decision] };
      if (e.type === "task.set" && e.body.assignee?.id === this.me.id) return { ...base, id: t.id, kind: "task", text: t.title };
      if (e.type === "task.set" && e.body.status === "done" && t.user === this.me.id) return { ...base, id: t.id, kind: "task", text: t.title + ": Completed" };
    }
    return null;
  }
  start() {
    let live = true;
    const loop = async () => {
      while (live) {
        await this.sync().catch((e) => this.emit("fault", { message: e.message, code: e.code }));
        if (this.clock() - (this.lastRemind || 0) > 15 * 60000) { this.lastRemind = this.clock(); this.remind(); }
        if (!live) break;
        await new Promise((ok) => { this.wake = ok; this.timer = setTimeout(ok, this.online ? POLL : 8000); });
      }
    };
    this.stopLoop = () => { live = false; clearTimeout(this.timer); this.wake?.(); };
    this.loop = loop();
  }
  async stop() {
    this.stopLoop?.();
    for (const t of this.transfers.values()) t.abort?.abort();
    await this.loop;
    await this.busy?.catch(() => {});
    if (this.online) await this.beat("offline").catch(() => {});
    this.db.close();
  }
  nudge() { clearTimeout(this.timer); this.wake?.(); }
  // --- publishing --------------------------------------------------------------------------------------------------
  /** Accept an event into the local queue. It is saved on this computer before anything is sent. */
  queue(conv, type, body, target, id = crypto.randomUUID()) {
    const log = ACCESS.includes(type) ? "access" : "events";
    if (!SHAPES[type](body)) throw fail("This text or selection is not valid, or it is too long.", "INVALID_REQUEST");
    if (JSON.stringify(body).length > MAX_EVENT / 2) throw fail("This message is too large.", "INVALID_REQUEST");
    this.run("INSERT INTO outbox(id,conv,log,state,error,tries,raw) VALUES(?,?,?,'queued','',0,?)", id, conv, log, this.seal(JSON.stringify({ id, type, target, body, at: this.now() })));
    this.emit("changed", { conversations: [conv] }); // Shown as waiting at once, also without the NAS.
    this.nudge();
    return id;
  }
  async flush() {
    for (const row of this.all("SELECT * FROM outbox WHERE state='queued' ORDER BY n")) {
      const o = this.parse(row),
        c = this.conv(row.conv);
      if (row.log === "events" && (!this.member(c) || (o.type === "msg" && !this.posts(c)))) {
        this.run("UPDATE outbox SET state='failed', error='You can no longer post here.' WHERE n=?", row.n);
        this.changed.add(row.conv);
        continue;
      }
      this.run("UPDATE outbox SET state='publishing', tries=tries+1 WHERE n=?", row.n);
      try {
        const { e, line } = await this.write(row.conv, row.log, o);
        this.db.exec("BEGIN");
        this.ingest(e, line);
        this.run("INSERT INTO mark VALUES(?,?,?,?,?) ON CONFLICT(conv,log,stream) DO UPDATE SET seq=excluded.seq, hash=excluded.hash", row.conv, row.log, this.stream, e.seq, e.hash);
        this.run("DELETE FROM outbox WHERE n=?", row.n);
        this.db.exec("COMMIT");
        this.heads[row.conv + "/" + row.log] = e.seq;
        this.headsDirty = true;
        this.changed.add(row.conv);
        this.settle();
      } catch (e) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
        this.run("UPDATE outbox SET state='queued', error=? WHERE n=?", e.code || "ERROR", row.n); // It stays in the queue and is tried again.
        this.changed.add(row.conv);
        throw e;
      }
    }
  }
  async write(conv, log, o) {
    for (let i = 0; i < 50; i++) {
      // A stream restored from the NAS may be ahead of this computer.
      if (this.head(conv, log, this.stream) > this.mark(conv, log, this.stream).seq) await this.pull(conv, log, this.stream, this.head(conv, log, this.stream));
      const { seq, hash } = this.mark(conv, log, this.stream),
        lam = (this.one("SELECT MAX(lam) m FROM ev WHERE conv=?", conv).m || 0) + 1;
      const rest = { v: 1, id: o.id, conv, log, stream: this.stream, seq: seq + 1, lam, type: o.type, ...(o.target ? { target: o.target } : {}), user: this.me.id, name: this.me.name, role: this.me.role, device: this.me.device, at: o.at, prev: hash, body: o.body };
      const e = { ...rest, hash: sha(JSON.stringify(rest)) },
        line = JSON.stringify(e),
        dest = this.slot(conv, log, this.stream, e.seq),
        tmp = this.at("Staging", crypto.randomUUID() + ".tmp");
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      const fd = await fsp.open(tmp, "wx");
      try {
        await fd.writeFile(line);
        await fd.sync();
      } finally {
        await fd.close();
      }
      this.crash?.("staged");
      try {
        await publish(tmp, dest);
      } catch (x) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        if (x.code !== "EEXIST") throw x;
        // The number is taken: either this very event was published just before a crash, or this store is behind.
        const there = await this.load(conv, log, this.stream, e.seq);
        if (there.e.id === o.id) return there;
        this.heads[conv + "/" + log] = Math.max(this.heads[conv + "/" + log] || 0, e.seq);
        continue;
      }
      this.crash?.("published");
      return { e, line };
    }
    throw fail("The conversation could not be updated.", "CONFLICT");
  }
  retry(id) { this.run("UPDATE outbox SET state='queued', error='' WHERE id=?", id); this.nudge(); }
  discard(id) {
    const r = this.one("SELECT conv, state FROM outbox WHERE id=?", id);
    if (r?.state === "publishing") throw fail("This message is being published.", "BUSY");
    this.run("DELETE FROM outbox WHERE id=?", id);
  }
  // --- receipts ----------------------------------------------------------------------------------------------------
  /** Highest event without a gap that this client holds (d) and that the employee has seen (r), for each stream. */
  vector(conv) {
    const d = {}, r = {};
    for (const m of this.all("SELECT stream, seq FROM mark WHERE conv=? AND log='events'", conv)) if (m.stream !== this.stream) d[m.stream] = r[m.stream] = m.seq;
    for (const u of this.all("SELECT stream, MIN(seq) s FROM ev WHERE conv=? AND seen=0 AND ok=1 GROUP BY stream", conv)) if (u.stream in r) r[u.stream] = u.s - 1;
    return { d, r };
  }
  async sendReceipts() {
    this.receiptsDue = false;
    for (const id of this.ids()) {
      const c = this.conv(id);
      if (!this.member(c)) continue;
      const v = this.vector(id),
        body = JSON.stringify(v);
      if (body === '{"d":{},"r":{}}' || (this.sent ??= {})[id] === body) continue;
      const dir = this.at("Conversations", id, "receipts");
      await fsp.mkdir(dir, { recursive: true });
      const old = (await fsp.readdir(dir)).filter((n) => n.startsWith(this.stream + "~")),
        n = Math.max(0, ...old.map((x) => parseInt(x.split("~")[1], 10) || 0)) + 1;
      await swap(path.join(dir, this.stream + "~" + n), JSON.stringify({ user: this.me.id, at: this.now(), ...v }));
      for (const x of old) await fsp.rm(path.join(dir, x), { force: true }).catch(() => {});
      this.sent[id] = body;
    }
  }
  async readReceipts(conv) {
    const have = this.receipts.get(conv) || new Map(),
      dir = this.at("Conversations", conv, "receipts");
    let news = false;
    for (const f of await fsp.readdir(dir).catch(() => [])) {
      const [s, k] = f.split("~");
      if (!STREAM.test(s) || !/^\d+$/.test(k || "") || s === this.stream || Number(k) <= (have.get(s)?.n || 0)) continue;
      try {
        const v = JSON.parse(await fsp.readFile(path.join(dir, f), "utf8"));
        if (this.peers.get(s) && this.peers.get(s).user !== v.user) continue;
        have.set(s, { n: Number(k), user: v.user, d: v.d || {}, r: v.r || {}, at: v.at });
        news = true;
      } catch { /* Replaced while reading. The next pass gets the new one. */ }
    }
    this.receipts.set(conv, have);
    return news;
  }
  reach(conv, stream, seq) {
    const got = new Set(), read = new Set();
    for (const v of this.receipts.get(conv)?.values() || []) {
      if (v.user === this.me.id) continue;
      if ((v.d[stream] || 0) >= seq) got.add(v.user);
      if ((v.r[stream] || 0) >= seq) read.add(v.user);
    }
    return { got, read };
  }
  // --- people ------------------------------------------------------------------------------------------------------
  people() {
    const by = new Map();
    for (const p of [...this.peers.values()].filter((p) => p.stream !== this.stream).concat({ ...this.me, user: this.me.id, stream: this.stream, status: this.status, at: this.now() })) {
      const live = p.status !== "offline" && this.now() - p.at < ONLINE,
        cur = by.get(p.user) || { id: p.user, devices: [], at: 0, state: "offline" };
      cur.devices.push({ device: p.device, ip: p.ip, version: p.version, at: p.at, online: live });
      if (p.at >= cur.at || !cur.name) Object.assign(cur, { at: p.at, name: p.name, role: p.role, code: p.code || "", department: p.department || "", designation: p.designation || "" });
      if (live) cur.state = p.status;
      by.set(p.user, cur);
    }
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  audience(c) { return c.kind === "group" ? [...c.people].filter(([u]) => this.member(c, u)).map(([id, p]) => ({ id, name: this.people().find((x) => x.id === id)?.name || p.name })) : this.people().map((p) => ({ id: p.id, name: p.name })); }
  // --- views -------------------------------------------------------------------------------------------------------
  state() {
    const unread = Object.fromEntries(this.all("SELECT conv, COUNT(*) n, SUM(me) m FROM ev WHERE seen=0 AND ok=1 GROUP BY conv").map((r) => [r.conv, r]));
    const conversations = this.ids().map((id) => {
      const c = this.conv(id);
      if (!c || !this.member(c)) return null;
      const last = this.one("SELECT * FROM ev WHERE conv=? AND type='msg' AND ok=1 ORDER BY lam DESC, id DESC LIMIT 1", id),
        m = last && this.view([last])[0];
      return { id, kind: c.kind, name: c.name, desc: c.desc, posting: c.posting, closed: c.closed, by: c.by, at: m?.at || c.at, members: c.kind === "group" ? this.audience(c).length : null, admin: this.manages(c), canPost: this.posts(c), unread: unread[id]?.n || 0, mentions: unread[id]?.m || 0, muted: !!this.prefs.mute[id], archived: !!this.prefs.archive[id], draft: this.prefs.drafts[id] || "", last: m && { name: m.name, own: m.user === this.me.id, text: m.removed ? "Message removed" : m.title || m.text.replace(/\*\*|~~|`/g, "").replace(/\s+/g, " ").slice(0, 160) || m.files.map((f) => f.name).join(", "), at: m.at } };
    }).filter(Boolean).sort((a, b) => b.at - a.at);
    const waiting = this.all("SELECT state FROM outbox");
    return { me: { ...this.me, status: this.status, stream: this.stream }, online: this.online, ready: this.caughtUp, error: this.error, lastSync: this.lastSync || 0, offset: this.offset, latency: this.latency || 0, conversations, people: this.people(), waiting: waiting.filter((x) => x.state !== "failed").length, failed: waiting.filter((x) => x.state === "failed").length, gaps: this.one("SELECT COUNT(*) n FROM gap WHERE tries>=?", TRIES).n, transfers: this.moves(), protected: this.protected, notify: this.prefs.notify, reactions: REACTIONS };
  }
  ops(targets) {
    const by = new Map(targets.map((t) => [t, []]));
    for (let i = 0; i < targets.length; i += 400) {
      const part = targets.slice(i, i + 400);
      for (const r of this.db.prepare("SELECT * FROM ev WHERE ok=1 AND target IN (" + part.map(() => "?").join(",") + ") ORDER BY lam, id").all(...part)) by.get(r.target).push(this.parse(r));
    }
    return by;
  }
  /** Messages with their later edits, reactions, pins and removals applied. */
  view(rows) {
    const ops = this.ops(rows.map((r) => r.id));
    return rows.map((r) => {
      const e = this.parse(r),
        c = this.conv(e.conv),
        m = { id: e.id, conv: e.conv, user: e.user, name: e.name, device: e.device, at: e.at, lam: e.lam, text: e.body.text, title: e.body.title || "", important: !!e.body.important, expires: e.body.expires || "", reply: e.body.reply || null, forwarded: e.body.forwarded || "", voice: !!e.body.voice, files: e.body.files || [], mentions: e.body.mentions || [], edited: 0, removed: false, pinned: false, reactions: {}, acks: [], comments: [], saved: !!this.prefs.saved[e.id], unread: !r.seen, state: "published" };
      for (const o of ops.get(e.id)) {
        if (o.conv !== e.conv) continue;
        const lead = o.role === "SUPER_ADMIN" || c?.admins.has(o.user);
        if (o.type === "edit" && o.user === e.user && !m.removed) Object.assign(m, { text: o.body.text, edited: o.at });
        else if (o.type === "remove" && (o.user === e.user || lead)) Object.assign(m, { removed: true, removedBy: o.name, removedAt: o.at, text: "", title: "", files: [], pinned: false });
        else if (o.type === "react") { const s = new Set(m.reactions[o.body.emoji]); o.body.on ? s.add(o.user) : s.delete(o.user); s.size ? (m.reactions[o.body.emoji] = [...s]) : delete m.reactions[o.body.emoji]; }
        else if (o.type === "pin") m.pinned = o.body.on;
        else if (o.type === "ack" && !m.acks.some((a) => a.user === o.user)) m.acks.push({ user: o.user, name: o.name, at: o.at });
        else if (o.type === "comment") m.comments.push({ id: o.id, name: o.name, ...(o.body.file ? { file: o.body.file } : {}), text: o.body.text, at: o.at });
      }
      if (e.user === this.me.id && e.stream) {
        const { got, read } = this.reach(e.conv, e.stream, e.seq);
        Object.assign(m, { received: got.size, readBy: read.size });
        if (read.size) m.state = "read";
        else if (got.size) m.state = "received";
      }
      return m;
    });
  }
  async messages({ conv, before, around, limit = 60 }) {
    const c = this.mine(conv);
    this.viewing = conv;
    if (this.online) await this.readReceipts(conv).catch(() => {});
    let rows;
    if (around) {
      const t = this.one("SELECT * FROM ev WHERE id=? AND conv=? AND type='msg'", around, conv);
      if (!t) throw fail("This message is not available.", "NOT_FOUND");
      rows = this.all("SELECT * FROM ev WHERE conv=? AND type='msg' AND ok=1 AND lam<=? ORDER BY lam DESC, id DESC LIMIT ?", conv, t.lam, 30).reverse().concat(this.all("SELECT * FROM ev WHERE conv=? AND type='msg' AND ok=1 AND lam>? ORDER BY lam, id LIMIT ?", conv, t.lam, 500));
    } else rows = this.all("SELECT * FROM ev WHERE conv=? AND type='msg' AND ok=1 AND (lam<? OR (lam=? AND id<?)) ORDER BY lam DESC, id DESC LIMIT ?", conv, before?.lam ?? 2 ** 52, before?.lam ?? 0, before?.id ?? "", limit).reverse();
    const messages = this.view(rows);
    // Quoted messages are shown with their current text.
    const quoted = [...new Set(messages.map((m) => m.reply).filter(Boolean))].map((id) => this.one("SELECT * FROM ev WHERE id=? AND conv=? AND ok=1", id, conv)).filter(Boolean),
      quotes = Object.fromEntries(this.view(quoted).map((m) => [m.id, { id: m.id, name: m.name, text: m.removed ? "Message removed" : m.text || m.files.map((f) => f.name).join(", ") }]));
    const waiting = before ? [] : this.all("SELECT * FROM outbox WHERE conv=? AND log='events' ORDER BY n", conv).map((r) => ({ r, o: this.parse(r) })).filter(({ o }) => o.type === "msg").map(({ r, o }) => ({ id: o.id, conv, user: this.me.id, name: this.me.name, at: o.at, lam: 2 ** 52, text: o.body.text, title: o.body.title || "", reply: o.body.reply || null, files: o.body.files || [], mentions: o.body.mentions || [], reactions: {}, acks: [], comments: [], voice: !!o.body.voice, state: r.state === "queued" && r.tries ? "retry" : r.state, error: r.error }));
    return { conv, name: c.name, messages: [...messages, ...waiting], quotes, more: rows.length > 0 && !!this.one("SELECT 1 x FROM ev WHERE conv=? AND type='msg' AND ok=1 AND lam<? LIMIT 1", conv, rows[0].lam) };
  }
  pinned(conv) {
    this.mine(conv);
    const ids = this.all("SELECT DISTINCT target FROM ev WHERE conv=? AND type='pin' AND ok=1", conv).map((r) => r.target);
    return this.view(ids.map((id) => this.one("SELECT * FROM ev WHERE id=? AND ok=1", id)).filter(Boolean)).filter((m) => m.pinned && !m.removed);
  }
  details(conv) {
    const c = this.mine(conv);
    return { id: conv, kind: c.kind, name: c.name, desc: c.desc, posting: c.posting, closed: c.closed, by: c.by || "", at: c.at, admin: this.manages(c), members: this.audience(c).map((p) => ({ ...p, admin: c.admins.has(p.id) })), pinned: this.pinned(conv), files: this.files({ conv }).slice(0, 60), history: c.log.slice(-50).reverse().map((h) => ({ at: h.at, name: h.name, text: h.type === "create" ? "created this conversation" : h.type === "update" ? "changed " + Object.keys(h.body).map((k) => ({ name: "the name", desc: "the description", posting: "who can post", closed: "whether it is closed" })[k] || k).join(", ") : [h.body.add?.length && "added " + h.body.add.map((p) => p.name).join(", "), h.body.remove?.length && "removed " + h.body.remove.map((u) => c.people.get(u)?.name || "a member").join(", "), h.body.admins?.length && "made " + h.body.admins.map((u) => c.people.get(u)?.name || "a member").join(", ") + " an admin", h.body.demote?.length && "removed an admin"].filter(Boolean).join("; ") })) };
  }
  info(id) {
    const row = this.one("SELECT * FROM ev WHERE id=? AND type='msg' AND ok=1", id);
    if (!row) throw fail("This message is not available.", "NOT_FOUND");
    const c = this.mine(row.conv),
      m = this.view([row])[0],
      { got, read } = this.reach(row.conv, row.stream, row.seq);
    return { ...m, people: this.audience(c).filter((p) => p.id !== m.user).map((p) => ({ ...p, received: got.has(p.id) || read.has(p.id), read: read.has(p.id), ack: m.acks.find((a) => a.user === p.id)?.at || 0 })), seq: row.seq, hash: this.parse(row).hash };
  }
  // --- actions -----------------------------------------------------------------------------------------------------
  send({ conv, text: t, reply, mentions = [], files = [], title, important, expires, forwarded, voice }) {
    const c = this.mine(conv);
    if (!this.posts(c)) throw fail(c.closed ? "This conversation is closed." : "Only administrators can post here.", "PERMISSION_REQUIRED");
    const body = { text: String(t || ""), files, mentions };
    if (reply) body.reply = reply;
    if (title) body.title = String(title).slice(0, 200);
    if (important) body.important = true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(expires || "")) body.expires = expires;
    if (forwarded) body.forwarded = String(forwarded).slice(0, 200);
    if (voice) body.voice = true;
    if (!body.text.trim() && !files.length) throw fail("Write a message or attach a file.", "INPUT");
    const id = this.queue(conv, "msg", body);
    this.draft(conv, "");
    return id;
  }
  /** Change, react to, pin, acknowledge or remove an existing message. */
  act({ id, type, ...b }) {
    const row = this.one("SELECT * FROM ev WHERE id=? AND type='msg' AND ok=1", id);
    if (!row || !["edit", "remove", "react", "pin", "ack", "comment"].includes(type)) throw fail("This message is not available.", "NOT_FOUND");
    const c = this.mine(row.conv),
      m = this.view([row])[0],
      own = m.user === this.me.id;
    if (m.removed) throw fail("This message was removed.", "NOT_FOUND");
    if (type === "edit" && !own) throw fail("You can edit only your own messages.", "PERMISSION_REQUIRED");
    if (type === "remove" && !own && !this.manages(c)) throw fail("You can remove only your own messages.", "PERMISSION_REQUIRED");
    if (type === "pin" && c.kind === "announce" && !this.manages(c)) throw fail("Only administrators can pin announcements.", "PERMISSION_REQUIRED");
    if (type === "ack" && m.acks.some((a) => a.user === this.me.id)) return null;
    if (b.file && !m.files.some((f) => f.id === b.file)) throw fail("This file is not part of the message.", "INPUT");
    const body = type === "comment" ? { text: String(b.text || "").trim(), ...(b.file ? { file: b.file } : {}) } : type === "edit" ? { text: String(b.text || "").trim() } : type === "react" ? { emoji: b.emoji, on: b.on === true } : type === "pin" ? { on: b.on === true } : {};
    return this.queue(row.conv, type, body, id);
  }
  create({ name, desc = "", kind = "group", members = [] }) {
    name = String(name || "").trim();
    if (!name) throw fail("Enter a name.", "INPUT");
    if (kind !== "group" && this.me.role !== "SUPER_ADMIN") throw fail("Only a Super Admin can create channels for every employee.", "PERMISSION_REQUIRED");
    if (this.ids().some((i) => this.member(this.conv(i)) && this.conv(i)?.name.toLowerCase() === name.toLowerCase())) throw fail("A conversation with this name already exists.", "NAME_EXISTS");
    const known = this.people(),
      id = crypto.randomUUID();
    this.queue(id, "create", { name, desc: String(desc).trim(), kind, members: kind === "group" ? members.filter((m) => m !== this.me.id).map((m) => known.find((p) => p.id === m)).filter(Boolean).map((p) => ({ id: p.id, name: p.name })) : [] });
    return id;
  }
  change({ conv, add, remove, admins, demote, ...patch }) {
    const c = this.mine(conv),
      leaving = remove?.length === 1 && remove[0] === this.me.id && !add?.length;
    if (!this.manages(c) && !leaving) throw fail("Only a group administrator can do this.", "PERMISSION_REQUIRED");
    if ([TEAM, NEWS].includes(conv)) throw fail("This built-in channel cannot be changed.", "PERMISSION_REQUIRED");
    const keep = {};
    for (const k of ["name", "desc", "posting", "closed"]) if (patch[k] !== undefined) keep[k] = typeof patch[k] === "string" ? patch[k].trim() : patch[k];
    if (Object.keys(keep).length) return this.queue(conv, "update", keep);
    if (c.kind !== "group") throw fail("Every employee belongs to this channel.", "INPUT");
    const gone = [...(remove || []), ...(demote || [])];
    if (gone.length && ![...c.admins].some((a) => !gone.includes(a)) && this.audience(c).length > (remove?.length || 0)) throw fail("Choose another administrator first.", "LAST_ADMIN");
    const known = this.people();
    return this.queue(conv, "member", { add: (add || []).map((m) => known.find((p) => p.id === m)).filter(Boolean).map((p) => ({ id: p.id, name: p.name })), remove: remove || [], admins: admins || [], demote: demote || [] });
  }
  seen({ conv, from }) {
    this.mine(conv);
    if (from) {
      const r = this.one("SELECT lam FROM ev WHERE id=? AND conv=?", from, conv);
      if (r) this.run("UPDATE ev SET seen=0 WHERE conv=? AND type='msg' AND user<>? AND lam>=?", conv, this.me.id, r.lam);
    } else if (!this.run("UPDATE ev SET seen=1 WHERE conv=? AND seen=0", conv).changes) return false;
    this.receiptsDue = true;
    this.emit("changed", { conversations: [conv] });
    return true;
  }
  setNotify(v) { for (const k of ["desktop", "preview", "sound"]) if (typeof v[k] === "boolean") this.prefs.notify[k] = v[k]; this.savePrefs(); return this.prefs.notify; }
  savePrefs() { this.kv("prefs", this.prefs); }
  pref({ conv, mute, archive }) {
    this.mine(conv);
    for (const [k, v] of [["mute", mute], ["archive", archive]]) if (typeof v === "boolean") v ? (this.prefs[k][conv] = true) : delete this.prefs[k][conv];
    this.savePrefs();
    this.emit("changed", { conversations: [conv] });
  }
  save({ id, on }) { on ? (this.prefs.saved[id] = this.now()) : delete this.prefs.saved[id]; this.savePrefs(); }
  savedMessages() { return this.view(Object.keys(this.prefs.saved).map((id) => this.one("SELECT * FROM ev WHERE id=? AND ok=1 AND type='msg'", id)).filter((r) => r && this.member(this.conv(r.conv)))).filter((m) => !m.removed).map((m) => ({ ...m, place: this.conv(m.conv).name })).sort((a, b) => b.at - a.at); }
  draft(conv, t) {
    if ((this.prefs.drafts[conv] || "") === t) return;
    t ? (this.prefs.drafts[conv] = String(t).slice(0, 8000)) : delete this.prefs.drafts[conv];
    this.savePrefs();
  }
  async setStatus(s) {
    if (!STATES.includes(s)) throw fail("Unknown status.", "INVALID_REQUEST");
    this.status = this.prefs.status = s;
    this.savePrefs();
    if (this.online) await this.beat();
    this.emit("changed", { conversations: [] });
  }
  // --- tasks and reviews -------------------------------------------------------------------------------------------
  tasks({ conv } = {}) {
    const rows = this.all("SELECT * FROM ev WHERE type='task' AND ok=1 ORDER BY lam").filter((r) => (!conv || r.conv === conv) && this.member(this.conv(r.conv))),
      ops = this.ops(rows.map((r) => r.id));
    return rows.map((r) => {
      const e = this.parse(r),
        c = this.conv(e.conv),
        t = { id: e.id, conv: e.conv, place: c.name, user: e.user, by: e.name, at: e.at, kind: e.body.kind, title: e.body.title, desc: e.body.desc || "", assignee: e.body.assignee, priority: e.body.priority, start: e.body.start || "", due: e.body.due || "", source: e.body.source || null, file: e.body.file || null, status: "pending", done: 0, notes: [], decisions: [] };
      for (const o of ops.get(e.id)) {
        if (o.conv !== e.conv) continue;
        const may = o.user === t.user || o.user === t.assignee.id || o.role === "SUPER_ADMIN" || c.admins.has(o.user);
        if (o.type === "task.set" && may) {
          for (const k of ["status", "assignee", "due", "priority"]) if (o.body[k] != null) t[k] = o.body[k];
          if (o.body.status) { t.done = o.body.status === "done" ? o.at : 0; t.notes.push({ name: o.name, at: o.at, change: o.body.status }); }
          if (o.body.assignee) t.notes.push({ name: o.name, at: o.at, text: "assigned this to " + o.body.assignee.name });
        } else if (o.type === "comment") t.notes.push({ name: o.name, at: o.at, text: o.body.text });
        else if (o.type === "review" && t.kind === "review" && o.user === t.assignee.id) {
          t.decisions.push({ name: o.name, user: o.user, at: o.at, decision: o.body.decision, text: o.body.text || "", sha: t.file?.sha });
          t.status = o.body.decision === "correction" ? "reopened" : "done";
          t.done = t.status === "done" ? o.at : 0;
        }
      }
      return t;
    });
  }
  task(id) { return this.tasks().find((t) => t.id === id); }
  addTask({ conv, title, desc, assignee, priority = "normal", start, due, kind = "task", source, file }) {
    const c = this.mine(conv),
      who = this.audience(c).find((p) => p.id === assignee);
    if (!who) throw fail("Choose a member of this conversation.", "INPUT");
    if (kind === "review" && !file) throw fail("Choose the document to review.", "INPUT");
    const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d : "");
    if (day(start) && day(due) && start > due) throw fail("The due date is before the start date.", "INPUT");
    return this.queue(conv, "task", { title: String(title || "").trim(), desc: String(desc || "").trim(), assignee: who, priority, start: day(start), due: day(due), kind, ...(source ? { source } : {}), ...(file ? { file } : {}) });
  }
  setTask({ id, status, assignee, due, priority, text: note, decision }) {
    const t = this.task(id);
    if (!t) throw fail("This task is not available.", "NOT_FOUND");
    if (decision) {
      if (t.kind !== "review" || t.assignee.id !== this.me.id) throw fail("Only the assigned reviewer can decide.", "PERMISSION_REQUIRED");
      if (decision !== "approved" && !String(note || "").trim()) throw fail("Explain what should change.", "INPUT");
      return this.queue(t.conv, "review", { decision, text: String(note || "").trim() }, id);
    }
    if (note) return this.queue(t.conv, "comment", { text: String(note).trim() }, id);
    if (t.user !== this.me.id && t.assignee.id !== this.me.id && !this.manages(this.conv(t.conv))) throw fail("Only the creator, the assigned employee or an administrator can change this task.", "PERMISSION_REQUIRED");
    if (t.kind === "review" && status === "done") throw fail("The reviewer closes a review by deciding.", "INPUT");
    const who = assignee && this.audience(this.conv(t.conv)).find((p) => p.id === assignee);
    if (assignee && !who) throw fail("Choose a member of this conversation.", "INPUT");
    return this.queue(t.conv, "task.set", { ...(status ? { status } : {}), ...(who ? { assignee: who } : {}), ...(due != null ? { due } : {}), ...(priority ? { priority } : {}) }, id);
  }
  /** One reminder a day for each open task that is due within a day or late. */
  remind() {
    const d = new Date(this.now()),
      day = (x) => x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"),
      today = day(d),
      next = day(new Date(d.getTime() + 86400000)),
      told = this.kv("reminded") || {};
    for (const t of this.tasks()) {
      if (t.assignee.id !== this.me.id || !t.due || t.due > next || ["done", "cancelled"].includes(t.status) || told[t.id] === today) continue;
      told[t.id] = today;
      this.emit("notice", { conv: t.conv, id: t.id, kind: "due", name: t.place, from: t.by, text: t.title + (t.due < today ? " is overdue" : t.due === today ? " is due today" : " is due tomorrow"), at: this.now(), quiet: this.status === "dnd", ...this.prefs.notify });
    }
    this.kv("reminded", told);
  }
  // --- files -------------------------------------------------------------------------------------------------------
  /** Every file in the employee's conversations, newest first, with the versions shared for it. */
  files({ conv } = {}) {
    const rows = this.all("SELECT * FROM ev WHERE files=1 AND ok=1 ORDER BY lam DESC").filter((r) => (!conv || r.conv === conv) && this.member(this.conv(r.conv))),
      out = [];
    for (const m of this.view(rows.filter((r) => r.type === "msg"))) for (const f of m.files) out.push({ ...f, message: m.id, conv: m.conv, place: this.conv(m.conv).name, by: m.name, user: m.user, at: m.at, voice: m.voice, note: m.text, comments: m.comments.filter((x) => !x.file || x.file === f.id), saved: m.saved });
    out.sort((a, b) => b.at - a.at);
    for (const f of out) f.versions = out.filter((x) => (x.versionOf || x.id) === (f.versionOf || f.id)).length;
    return out;
  }
  find({ message, file }) {
    const row = this.one("SELECT * FROM ev WHERE id=? AND ok=1", message);
    if (!row) throw fail("This file is not available.", "NOT_FOUND");
    this.mine(row.conv);
    const f = row.type === "task" ? this.parse(row).body.file : this.view([row])[0].files.find((x) => x.id === file);
    if (!f || f.id !== file) throw fail("This file is not available.", "NOT_FOUND");
    return f;
  }
  vaultPath(f) { return this.at("Attachments", f.sha.slice(0, 2), f.sha + (/^[a-z0-9]{1,8}$/.test(ext(f.name)) ? "." + ext(f.name) : "")); }
  moves() { return [...this.transfers.values()].map((t) => ({ ...t, abort: undefined })); }
  /** Two transfers at a time, so one large file does not hold every message and the disk stays usable. */
  async move(name, kind, size, passes, fn) {
    const t = { id: crypto.randomUUID(), name, kind, size, total: size * passes, done: 0, state: "waiting", at: this.clock(), abort: new AbortController() };
    this.transfers.set(t.id, t);
    const tell = (() => { let last = 0; return (now) => { if (now || Date.now() - last > 200) { last = Date.now(); this.emit("transfers", this.moves()); } }; })();
    if (this.moving >= 2) await new Promise((ok) => this.waiting.push(ok));
    this.moving++;
    try {
      t.abort.signal.throwIfAborted();
      Object.assign(t, { state: "running", started: Date.now() });
      tell(true);
      const r = await fn(t, (n) => { t.done += n; t.speed = Math.round(t.done / Math.max(0.05, (Date.now() - t.started) / 1000)); tell(); });
      t.state = "done";
      return r;
    } catch (e) {
      const stop = t.abort.signal.aborted;
      Object.assign(t, { state: stop ? "cancelled" : "failed", error: stop ? "Cancelled" : e.message, code: e.code });
      throw stop ? fail("The transfer was cancelled.", "CANCELLED") : e;
    } finally {
      this.moving--;
      this.waiting.shift()?.();
      tell(true);
      setTimeout(() => { this.transfers.delete(t.id); tell(true); }, t.state === "done" ? 4000 : 30000).unref();
    }
  }
  cancelMove(id) { this.transfers.get(id)?.abort.abort(); }
  /** Prepare a file for a message: a verified copy on the NAS, or a reference to a file that is already there. */
  async attach({ path: src, name = path.basename(src), mode = "copy", versionOf }) {
    if (BLOCKED.has(ext(name))) throw fail("Programs and scripts cannot be shared. Ask your administrator.", "FILE_BLOCKED");
    const st = await fsp.stat(src);
    if (!st.isFile()) throw fail("Choose a file.", "INPUT");
    if (st.size > this.limits.fileBytes) throw fail("This file is larger than the limit of " + Math.round(this.limits.fileBytes / 1048576) + " MB.", "TOO_LARGE");
    if (!this.online) throw fail("The shared drive is not connected. The file was not shared.", "NAS_OFFLINE");
    return this.move(name, mode === "ref" ? "Checking" : "Sharing", st.size, mode === "ref" ? 1 : 3, async (t, tick) => {
      const signal = t.abort.signal,
        hash = await hashFile(src, { tick, signal }),
        f = { id: crypto.randomUUID(), name: name.slice(0, 255), size: st.size, sha: hash, mode, ...(versionOf ? { versionOf } : {}) };
      const after = await fsp.stat(src);
      if (after.size !== st.size || after.mtimeMs !== st.mtimeMs) throw fail("The file changed while it was being read. Try again.", "VERSION_CONFLICT");
      if (mode === "ref") return { ...f, path: src, modified: Math.round(st.mtimeMs) };
      const dest = this.vaultPath(f);
      // The same content is stored once, whatever its name.
      if ((await fsp.stat(dest).catch(() => null))?.size === st.size) {
        if ((await hashFile(dest, { signal })) !== hash) throw fail("The stored copy of this file is damaged. Tell your administrator.", "INTEGRITY_FAILED");
        t.done = t.total;
        return f;
      }
      const space = await fsp.statfs(this.root).catch(() => null);
      if (space && space.bavail * space.bsize < st.size + 100 * 1048576) throw fail("The shared drive does not have enough free space.", "DISK_FULL");
      const part = this.at("Staging", crypto.randomUUID() + ".part");
      try {
        const out = await fsp.open(part, "wx");
        try {
          for await (const c of fs.createReadStream(src, { highWaterMark: 1 << 20, signal })) { await out.write(c); tick(c.length); }
          await out.sync();
        } finally {
          await out.close();
        }
        if ((await hashFile(part, { tick, signal })) !== hash) throw fail("The copied file failed its integrity check.", "INTEGRITY_FAILED");
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await publish(part, dest).catch((e) => { if (e.code !== "EEXIST") throw e; });
      } finally {
        await fsp.rm(part, { force: true }).catch(() => {});
      }
      return f;
    });
  }
  /** Bring a shared file to this computer and verify it. Every preview and every application opens this copy. */
  async fetch({ message, file }) {
    const f = this.find({ message, file }),
      dir = path.join(this.cache, f.sha.slice(0, 32)),
      name = f.name.replace(/[<>:"/\\|?*]|\p{Cc}/gu, "_").replace(/[ .]+$/, "") || "file",
      dest = path.join(dir, name);
    if ((await fsp.stat(dest).catch(() => null))?.size === f.size && (this.checked ??= new Set()).has(dest)) return dest;
    const src = f.mode === "ref" ? f.path : this.vaultPath(f);
    const st = await fsp.stat(src).catch((e) => { throw fail(!this.online ? "The shared drive is not connected." : ["EACCES", "EPERM"].includes(e.code) ? "You do not have access to the original file. Ask the sender for a copy." : "The original file was moved or deleted.", !this.online ? "NAS_OFFLINE" : ["EACCES", "EPERM"].includes(e.code) ? "PERMISSION_DENIED" : "FILE_MISSING"); });
    return this.move(f.name, "Opening", f.size, 2, async (t, tick) => {
      const signal = t.abort.signal;
      if (st.size !== f.size) throw fail(f.mode === "ref" ? "The original file was changed after it was shared." : "The stored file is damaged.", f.mode === "ref" ? "FILE_CHANGED" : "INTEGRITY_FAILED");
      await fsp.mkdir(dir, { recursive: true });
      const part = path.join(dir, "." + crypto.randomUUID() + ".part"),
        h = crypto.createHash("sha256");
      try {
        const out = await fsp.open(part, "wx", 0o600);
        try {
          for await (const c of fs.createReadStream(src, { highWaterMark: 1 << 20, signal })) { h.update(c); await out.write(c); tick(c.length); }
        } finally {
          await out.close();
        }
        if (h.digest("hex") !== f.sha) throw fail(f.mode === "ref" ? "The original file was changed after it was shared." : "The stored file is damaged.", f.mode === "ref" ? "FILE_CHANGED" : "INTEGRITY_FAILED");
        if ((await hashFile(part, { tick, signal })) !== f.sha) throw fail("The copy on this computer failed its integrity check.", "INTEGRITY_FAILED");
        await fsp.rm(dest, { force: true });
        await fsp.rename(part, dest);
      } finally {
        await fsp.rm(part, { force: true }).catch(() => {});
      }
      (this.checked ??= new Set()).add(dest);
      return dest;
    });
  }
  /** Is the shared file still what the sender shared? */
  async inspect({ message, file }) {
    const f = this.find({ message, file }),
      src = f.mode === "ref" ? f.path : this.vaultPath(f);
    try {
      const st = await fsp.stat(src);
      return { ...f, status: st.size !== f.size || (f.mode === "ref" && Math.abs(st.mtimeMs - f.modified) > 2000) ? "changed" : "available" };
    } catch (e) {
      return { ...f, status: !this.online ? "offline" : ["EACCES", "EPERM"].includes(e.code) ? "denied" : "missing" };
    }
  }
  // --- search ------------------------------------------------------------------------------------------------------
  /** Search the local store. Only conversations this employee belongs to now are read. */
  search({ q = "", scope = "", limit = 60 }) {
    const f = readQuery(q, this.people(), this.now()),
      hit = (...s) => { const t = s.join(" ").toLowerCase(); return f.words.every((w) => t.includes(w)); },
      dated = (at) => (!f.from || at >= f.from) && (!f.to || at < f.to),
      want = (k) => !scope ? !f.only || f.only === k : scope === k;
    const r = { filters: f.labels, messages: [], files: [], tasks: [], people: [], conversations: [] };
    if (!f.words.length && !f.labels.length) return r;
    const open = new Set(this.ids().filter((i) => this.member(this.conv(i))));
    if (want("messages") && !f.types)
      for (const row of this.q("SELECT * FROM ev WHERE type='msg' AND ok=1 ORDER BY at DESC").iterate()) {
        if (!open.has(row.conv) || !dated(row.at) || (f.user && row.user !== f.user)) continue;
        // Read the words first; edits and removals are applied only to likely matches.
        const e = this.parse(row),
          likely = hit(e.name, e.body.title || "", e.body.text) || this.one("SELECT 1 x FROM ev WHERE target=? AND type='edit'", row.id);
        if (!likely) continue;
        const m = this.view([row])[0];
        if (!m.removed && hit(m.name, m.title, m.text)) r.messages.push({ ...m, place: this.conv(m.conv).name });
        if (r.messages.length >= limit) break;
      }
    if (want("files")) r.files = this.files().filter((x) => dated(x.at) && (!f.user || x.user === f.user) && (!f.types || f.types.includes(ext(x.name))) && hit(x.name, x.note, x.by, x.place)).slice(0, limit);
    if (want("tasks") && !f.types) r.tasks = this.tasks().filter((t) => dated(t.at) && (!f.user || t.user === f.user || t.assignee.id === f.user) && (!f.status || (f.status === "open" ? !["done", "cancelled"].includes(t.status) : f.status === "approved" ? t.decisions.at(-1)?.decision === "approved" : t.status === f.status)) && hit(t.title, t.desc, t.place, t.assignee.name)).slice(-limit).reverse();
    if (!f.labels.length) {
      r.people = this.people().filter((p) => hit(p.name, p.department, p.designation)).slice(0, 20);
      r.conversations = [...open].map((i) => this.conv(i)).filter((c) => hit(c.name, c.desc)).map((c) => ({ id: c.id, name: c.name, desc: c.desc })).slice(0, 20);
    }
    return r;
  }
  // --- care of the shared data -------------------------------------------------------------------------------------
  /**
   * Compare this computer's store with the NAS. Missing events are written back exactly as they were, which is possible
   * from any computer that has read them because the hash proves the content.
   */
  async verify({ repair = false, progress } = {}) {
    if (!this.online) throw fail("The shared drive is not connected.", "NAS_OFFLINE");
    const r = { events: 0, missing: 0, damaged: 0, restored: 0, files: 0, filesMissing: [], filesDamaged: [] },
      rows = this.all("SELECT id, conv, log, stream, seq FROM ev ORDER BY conv, log, stream, seq");
    for (let i = 0; i < rows.length; i += 16) {
      await Promise.all(rows.slice(i, i + 16).map(async (x) => {
        r.events++;
        try {
          const { e } = await this.load(x.conv, x.log, x.stream, x.seq);
          if (e.id !== x.id) throw fail("Different event", "DAMAGED");
        } catch (e) {
          if (!["ENOENT", "DAMAGED"].includes(e.code)) throw e;
          r[e.code === "ENOENT" ? "missing" : "damaged"]++;
          if (!repair || e.code !== "ENOENT") return;
          const dest = this.slot(x.conv, x.log, x.stream, x.seq),
            tmp = this.at("Staging", crypto.randomUUID() + ".tmp");
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.writeFile(tmp, this.open(this.one("SELECT raw FROM ev WHERE id=?", x.id).raw), { flag: "wx", flush: true });
          await publish(tmp, dest);
          r.restored++;
        }
      }));
      progress?.({ done: Math.min(rows.length, i + 16), total: rows.length, stage: "Checking messages" });
    }
    const seen = new Set();
    for (const f of this.files()) {
      if (f.mode !== "copy" || seen.has(f.sha)) continue;
      seen.add(f.sha);
      r.files++;
      progress?.({ stage: "Checking shared files", file: f.name });
      const h = await hashFile(this.vaultPath(f)).catch(() => null);
      if (!h) r.filesMissing.push(f.name);
      else if (h !== f.sha) r.filesDamaged.push(f.name);
    }
    return r;
  }
  /** Copy events and files of this employee's conversations to another place, with a check of every copy. */
  async backup({ dest, progress, stopped = () => false }) {
    if (!this.online) throw fail("The shared drive is not connected.", "NAS_OFFLINE");
    const open = this.ids().filter((i) => this.member(this.conv(i))),
      root = path.join(dest, "Connect backup"),
      list = [];
    const walk = async (d) => { for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) e.isDirectory() ? await walk(path.join(d, e.name)) : /^\d{9}\.json$/.test(e.name) && list.push(path.join(d, e.name)); };
    for (const c of open) for (const l of ["access", "events"]) await walk(this.at("Conversations", c, l));
    const files = new Map(this.files().filter((f) => f.mode === "copy").map((f) => [f.sha, f]));
    for (const f of files.values()) list.push(this.vaultPath(f));
    const r = { conversations: open.length, copied: 0, same: 0, failed: [], bytes: 0, root };
    for (const [i, src] of list.entries()) {
      if (stopped()) break;
      const to = path.join(root, path.relative(this.root, src));
      progress?.({ done: i, total: list.length, stage: "Copying and verifying" });
      try {
        const h = await hashFile(src);
        if (await hashFile(to).catch(() => "") === h) { r.same++; continue; }
        await fsp.mkdir(path.dirname(to), { recursive: true });
        const part = to + ".part";
        await fsp.copyFile(src, part);
        if ((await hashFile(part)) !== h) throw fail("The copy did not match", "INTEGRITY_FAILED");
        await fsp.rename(part, to);
        r.copied++;
        r.bytes += (await fsp.stat(to)).size;
      } catch (e) {
        r.failed.push([path.relative(this.root, src), e.code || e.message]);
      }
    }
    return r;
  }
  async health() {
    const t = this.clock();
    let read = null, space = null;
    if (this.online) {
      await fsp.readdir(this.at("Signals")).then(() => (read = this.clock() - t), () => {});
      space = await fsp.statfs(this.root).then((s) => ({ total: s.blocks * s.bsize, free: s.bavail * s.bsize }), () => null);
    }
    if (space) {
      const day = new Date(this.now()).toISOString().slice(0, 10),
        h = (this.kv("space") || []).filter((x) => x.day !== day);
      h.push({ day, used: space.total - space.free });
      this.kv("space", h.slice(-400));
    }
    return { online: this.online, error: this.error, lastSync: this.lastSync || 0, latency: { read, write: this.online ? this.latency : null }, clock: this.offset, space, growth: this.kv("space") || [], devices: this.people().flatMap((p) => p.devices.map((d) => ({ ...d, name: p.name, state: d.online ? p.state : "offline" }))), waiting: this.one("SELECT COUNT(*) n FROM outbox").n, gaps: this.all("SELECT * FROM gap WHERE tries>=? ORDER BY at DESC LIMIT 200", TRIES).map((g) => ({ ...g, by: this.peers.get(g.stream)?.name || g.stream })), events: this.one("SELECT COUNT(*) n FROM ev").n };
  }
}
/** Understand a few plain phrases: yesterday, last month, pdf, from a person, pending tasks, approved report. */
function readQuery(q, people, now) {
  let s = " " + String(q).toLowerCase().slice(0, 300).replace(/[“”"?]/g, " ").replace(/\s+/g, " ") + " ";
  const f = { words: [], labels: [], types: null, user: "", from: 0, to: 0, only: "", status: "" },
    take = (re, fn) => { const m = s.match(re); if (m) { s = s.replace(m[0], " "); fn(m); } },
    day = (n = 0) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d.getTime(); },
    month = (n) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime(); };
  const span = (label, from, to) => { f.from = from; f.to = to; f.labels.push(label); };
  take(/ (today) /, () => span("Today", day(), 0));
  take(/ (yesterday) /, () => span("Yesterday", day(-1), day()));
  take(/ (last|past) (7 days|week) /, () => span("Last 7 days", day(-7), 0));
  take(/ this month /, () => span("This month", month(0), 0));
  take(/ last month /, () => span("Last month", month(-1), month(0)));
  const TYPES = { "excel|xlsx|spreadsheets?": ["Excel", ["xlsx", "xls", "csv", "ods"]], "pdfs?": ["PDF", ["pdf"]], "word|docx": ["Word", ["docx", "doc", "rtf", "odt"]], "powerpoint|pptx|presentations?": ["PowerPoint", ["pptx", "ppt", "odp"]], "images?|photos?|pictures?": ["Images", ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff"]], "videos?": ["Videos", ["mp4", "mov", "webm"]], "zip|archives?": ["Archives", ["zip", "7z", "rar"]] };
  for (const [re, [label, types]] of Object.entries(TYPES)) take(new RegExp(" (" + re + ")(?= )( files?| documents?)? "), () => { f.types = [...(f.types || []), ...types]; f.labels.push(label); });
  take(/ (pending|open|overdue|completed|approved)(?= )( tasks?| reviews?| reports?| documents?)? /, (m) => { f.only = "tasks"; f.status = { completed: "done", approved: "approved" }[m[1]] || "open"; f.labels.push(m[1] === "approved" ? "Approved reviews" : m[1] === "completed" ? "Completed tasks" : "Open tasks"); });
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const n = p.name.toLowerCase().trim(),
      first = n.split(" ")[0];
    if (f.user || !n) break;
    for (const x of new Set([n, first])) if (!f.user && x.length > 1) take(new RegExp(" (from|by) " + x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " "), () => { f.user = p.id; f.labels.push("From " + p.name); });
  }
  if (!f.only) take(/ (messages?) /, () => { f.only = "messages"; f.labels.push("Messages"); });
  if (f.types || !f.only) take(/ (files?|documents?) /, () => { f.only = "files"; if (!f.types) f.labels.push("Files"); });
  f.words = s.trim().split(" ").filter((w) => w && !(f.labels.length && /^(find|show|the|latest|shared|containing|with|all|a|in|of|me|my)$/.test(w)) && w !== "find");
  return f;
}
module.exports = { Connect, readQuery, hashFile, BLOCKED, TEAM, NEWS, STATES, STATUSES };
