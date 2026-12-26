"use strict";
// Backup, transaction journal, versions and recovery for the authorised DataHub workspace.
// Every change: journal -> verified backup -> verified staging copy -> commit -> verify -> journal.
// One journal file per operation means a single writer, so SMB append races cannot corrupt history.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { inside, real, check, AccessError } = require("./access.cjs");
const DIRS = ["Workspace", "Organized", "Unclassified", "Backups", "Recovery", "Reports", "Transaction-Journals"];
const EDITABLE = ["Workspace", "Organized", "Unclassified", "Recovery", "Reports"];
const STALE = 10 * 60 * 1000;
class VaultError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}
async function sha256(file) {
  const h = crypto.createHash("sha256");
  for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20 })) h.update(c);
  return h.digest("hex");
}
async function flushed(file, text) {
  const tmp = file + "." + process.pid + ".tmp";
  const fd = await fsp.open(tmp, "w", 0o600);
  try {
    await fd.writeFile(text, "utf8");
    await fd.sync();
  } finally {
    await fd.close();
  }
  await fsp.rename(tmp, file);
}
const pad = (n) => String(n).padStart(2, "0");
const newest = (list) => list.sort((a, b) => (a.startedAt && b.startedAt ? (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0) : 0));
let lastStart = 0; // Operations started here never share a timestamp, so their order is always known.
class Vault {
  constructor({ root, who, faults }) {
    this.root = path.resolve(root);
    this.who = who || (() => ({}));
    this.faults = faults || {}; // Test hook: named steps that throw, to simulate crashes and disconnects.
  }
  at(...p) {
    return path.join(this.root, ...p);
  }
  step(name) {
    if (this.faults[name]) throw Object.assign(new Error("Simulated failure at " + name), { code: "SIMULATED", crash: this.faults[name] === "crash" });
  }
  async online() {
    try {
      const st = await fsp.stat(path.dirname(this.root));
      if (!st.isDirectory()) throw 0;
    } catch {
      throw new VaultError("The DataHub workspace is offline. Check the NAS connection.", "NAS_OFFLINE");
    }
  }
  async init() {
    await this.online();
    for (const d of DIRS) await fsp.mkdir(this.at(d), { recursive: true });
    return this;
  }
  // Only real folders under the editable areas. Links and junctions are refused at every level.
  target(p) {
    const full = check(path.isAbsolute(p) ? p : this.at(p));
    if (!EDITABLE.some((d) => inside(this.at(d), full) && full !== this.at(d)))
      throw new AccessError("DataHub can only change files in its own workspace folders.", "OUTSIDE_WORKSPACE");
    if (!inside(real(this.root), real(full))) throw new AccessError("The path leaves the authorised workspace.", "OUTSIDE_WORKSPACE");
    let cur = this.root;
    for (const s of path.relative(this.root, full).split(path.sep)) {
      cur = path.join(cur, s);
      if (fs.lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new AccessError("Links and junctions are not allowed in the workspace.", "LINK_REFUSED");
    }
    return full;
  }
  async space(bytes) {
    const s = await fsp.statfs(this.root).catch(() => null);
    if (s && s.bavail * s.bsize < bytes + 50 * 1024 * 1024)
      throw new VaultError("There is not enough free space for a verified backup.", "DISK_FULL");
  }
  async lock(target) {
    const dir = this.at("Transaction-Journals", "locks");
    await fsp.mkdir(dir, { recursive: true });
    const id = path.relative(this.root, target).toLowerCase();
    const file = path.join(dir, crypto.createHash("sha256").update(id).digest("hex").slice(0, 32) + ".lock");
    const token = crypto.randomUUID();
    for (let i = 0; i < 2; i++) {
      try {
        await fsp.writeFile(file, JSON.stringify({ token, at: Date.now(), ...this.who() }), { flag: "wx" });
        return async () => {
          try {
            if (JSON.parse(await fsp.readFile(file, "utf8")).token === token) await fsp.rm(file, { force: true });
          } catch {
            /* The lock expired and was taken over. */
          }
        };
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        const st = await fsp.stat(file).catch(() => null);
        if (st && Date.now() - st.mtimeMs < STALE)
          throw new VaultError("Another employee is changing this file. Try again shortly.", "FILE_LOCKED");
        // Rename first: only one client can win the takeover of an expired lock.
        const old = file + "." + token;
        await fsp.rename(file, old).catch(() => {});
        await fsp.rm(old, { force: true });
      }
    }
    throw new VaultError("The file lock could not be acquired.", "FILE_LOCKED");
  }
  journalPath(id) {
    if (!/^\d{8}-\d{6}-[0-9a-f]{8}$/.test(id)) throw new VaultError("Unknown operation.", "OPERATION_UNKNOWN");
    return this.at("Transaction-Journals", id.slice(0, 4), id.slice(4, 6), id + ".json");
  }
  async record(op, patch) {
    Object.assign(op, patch, { updatedAt: new Date().toISOString() });
    const f = this.journalPath(op.id);
    await fsp.mkdir(path.dirname(f), { recursive: true });
    await flushed(f, JSON.stringify(op, null, 1));
    return op;
  }
  async begin(action, target, extra = {}) {
    await this.online();
    const d = new Date((lastStart = Math.max(Date.now(), lastStart + 1))),
      who = this.who();
    const id = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + "-" + crypto.randomBytes(4).toString("hex");
    return this.record(
      {
        id,
        action,
        status: "started",
        target: path.relative(this.root, target),
        name: path.basename(target),
        employeeId: who.id || "",
        employee: who.name || "",
        device: who.device || "",
        ip: who.ip || "",
        startedAt: d.toISOString(),
        ...extra,
      },
      {},
    );
  }
  async backup(op, file) {
    const st = await fsp.stat(file);
    await this.space(st.size * 2);
    const hash = await sha256(file),
      y = op.id.slice(0, 4),
      m = op.id.slice(4, 6),
      d = op.id.slice(6, 8);
    const dir = this.at("Backups", y, m, d, op.id);
    await fsp.mkdir(dir, { recursive: true });
    const dest = path.join(dir, path.basename(file));
    this.step("backup");
    await fsp.copyFile(file, dest, fs.constants.COPYFILE_EXCL);
    const copy = await sha256(dest);
    if (copy !== hash) throw new VaultError("The backup did not match the original. Nothing was changed.", "BACKUP_MISMATCH");
    await this.record(op, {
      status: "backed-up",
      backup: path.relative(this.root, dest),
      originalHash: hash,
      backupHash: copy,
      size: st.size,
      originalModified: st.mtime.toISOString(),
    });
    return hash;
  }
  async stage(op, source, dest) {
    const tmp = path.join(path.dirname(dest), ".dmcfs-" + op.id + ".part");
    await this.record(op, { staged: path.relative(this.root, tmp) });
    this.step("stage");
    if (Buffer.isBuffer(source)) await fsp.writeFile(tmp, source, { flag: "wx" });
    else await fsp.copyFile(source, tmp, fs.constants.COPYFILE_EXCL);
    const want = Buffer.isBuffer(source) ? crypto.createHash("sha256").update(source).digest("hex") : await sha256(source);
    if ((await sha256(tmp)) !== want) throw new VaultError("The copied file failed its integrity check.", "INTEGRITY_FAILED");
    await this.record(op, { status: "staged", newHash: want });
    this.step("staged");
    return { tmp, hash: want };
  }
  // Publish without overwriting. A hard link fails if the name exists; exclusive copy covers shares without links.
  async publish(tmp, dest) {
    try {
      await fsp.link(tmp, dest);
      await fsp.rm(tmp);
    } catch (e) {
      if (e.code === "EEXIST") throw new VaultError("A file with that name already exists.", "FILE_EXISTS");
      if (e.code === "ENOENT") throw e;
      try {
        await fsp.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL);
      } catch (x) {
        if (x.code === "EEXIST") throw new VaultError("A file with that name already exists.", "FILE_EXISTS");
        throw x;
      }
      await fsp.rm(tmp, { force: true });
    }
  }
  async run(action, target, extra, fn) {
    await this.online(); // Before the lock, so an unplugged share is never recreated as a local folder.
    const unlock = await this.lock(target);
    let op;
    try {
      op = await this.begin(action, target, extra);
      await fn(op);
      await this.record(op, { status: "completed", staged: undefined });
      return op;
    } catch (e) {
      if (op && !e.crash) {
        if (op.staged) await fsp.rm(this.at(op.staged), { force: true }).catch(() => {});
        await this.record(op, { status: "failed", staged: undefined, error: e.code || "ERROR", message: e.message }).catch(() => {});
      }
      if (op) e.operationId = op.id;
      throw e;
    } finally {
      await unlock().catch(() => {});
    }
  }
  async free(dest) {
    const p = path.parse(dest);
    for (let i = 1; i < 10000; i++) {
      const f = i === 1 ? dest : path.join(p.dir, p.name + " (" + i + ")" + p.ext);
      if (!fs.existsSync(f)) return f;
    }
    throw new VaultError("Too many files share this name.", "FILE_EXISTS");
  }
  /** Create a file from a source path or bytes. Sources are only read. */
  async create(source, dest, { keepBoth = true, action = "copy" } = {}) {
    dest = this.target(dest);
    this.target(path.join(path.dirname(dest), "x"));
    await this.online();
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (keepBoth) dest = await this.free(dest);
    const size = Buffer.isBuffer(source) ? source.length : (await fsp.stat(source)).size;
    await this.space(size);
    return this.run(action, dest, { source: Buffer.isBuffer(source) ? "generated" : source, created: true, size }, async (op) => {
      const { tmp, hash } = await this.stage(op, source, dest);
      await this.publish(tmp, dest);
      this.step("published");
      if ((await sha256(dest)) !== hash) throw new VaultError("The saved file failed its integrity check.", "INTEGRITY_FAILED");
    });
  }
  /** Replace a workspace file after a verified backup. expectedHash guards against edits by someone else. */
  async replace(target, source, { expectedHash, action = "replace", extra = {} } = {}) {
    target = this.target(target);
    return this.run(action, target, extra, async (op) => {
      const before = await this.backup(op, target);
      if (expectedHash && before !== expectedHash)
        throw new VaultError("The file changed since you opened it. Review the new version first.", "VERSION_CONFLICT");
      const { tmp, hash } = await this.stage(op, source, target);
      if ((await sha256(target)) !== before) throw new VaultError("The file changed during the operation.", "VERSION_CONFLICT");
      await fsp.rename(tmp, target);
      this.step("published");
      if ((await sha256(target)) !== hash) throw new VaultError("The saved file failed its integrity check.", "INTEGRITY_FAILED");
    });
  }
  async move(from, to) {
    from = this.target(from);
    to = this.target(to);
    if (!(await fsp.stat(from)).isFile()) throw new VaultError("Select a file.", "NOT_A_FILE");
    if (fs.existsSync(to)) throw new VaultError("A file with that name already exists.", "FILE_EXISTS");
    return this.run("move", from, { destination: path.relative(this.root, to) }, async (op) => {
      const hash = await this.backup(op, from);
      await fsp.mkdir(path.dirname(to), { recursive: true });
      const { tmp } = await this.stage(op, from, to);
      await this.publish(tmp, to);
      this.step("published");
      if ((await sha256(from)) !== hash) throw new VaultError("The file changed during the operation.", "VERSION_CONFLICT");
      await fsp.rm(from);
      await this.record(op, { newHash: hash });
    });
  }
  async remove(target) {
    target = this.target(target);
    if (!(await fsp.stat(target)).isFile()) throw new VaultError("Select a file.", "NOT_A_FILE");
    return this.run("remove", target, {}, async (op) => {
      const hash = await this.backup(op, target);
      if ((await sha256(target)) !== hash) throw new VaultError("The file changed during the operation.", "VERSION_CONFLICT");
      await fsp.rm(target);
    });
  }
  async operation(id) {
    try {
      return JSON.parse(await fsp.readFile(this.journalPath(id), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") throw new VaultError("Unknown operation.", "OPERATION_UNKNOWN");
      throw e;
    }
  }
  async operations({ limit = 300 } = {}) {
    const out = [],
      root = this.at("Transaction-Journals");
    const list = async (d, re) => (await fsp.readdir(d).catch(() => [])).filter((x) => re.test(x)).sort().reverse();
    for (const y of await list(root, /^\d{4}$/))
      for (const m of await list(path.join(root, y), /^\d{2}$/))
        for (const f of await list(path.join(root, y, m), /^\d{8}-\d{6}-[0-9a-f]{8}\.json$/)) {
          try {
            out.push(JSON.parse(await fsp.readFile(path.join(root, y, m, f), "utf8")));
          } catch {
            out.push({ id: f.slice(0, -5), action: "unknown", status: "damaged", target: "", name: "Damaged journal" });
          }
          // Names are precise to the second only, so finish that second before stopping.
          if (out.length >= limit && out.at(-1).id.slice(0, 15) !== out[limit - 1].id.slice(0, 15)) return newest(out).slice(0, limit);
        }
    return newest(out).slice(0, limit);
  }
  async verifyBackup(op) {
    if (!op.backup) return null;
    const f = this.at(op.backup);
    if (!inside(this.at("Backups"), f)) return false;
    return (await sha256(f).catch(() => "")) === op.originalHash;
  }
  /** Restore a backed-up version. By default as a new file; in place only after backing up the current file. */
  async restore(id, { asNew = true } = {}) {
    const op = await this.operation(id);
    if (!op.backup) throw new VaultError("This operation has no backup to restore.", "NO_BACKUP");
    if (!(await this.verifyBackup(op))) throw new VaultError("The backup failed its integrity check and was not restored.", "BACKUP_MISMATCH");
    const src = this.at(op.backup),
      target = this.target(op.target);
    if (!fs.existsSync(target)) return this.create(src, target, { action: "restore", keepBoth: false });
    if (asNew) {
      const p = path.parse(target);
      return this.create(src, path.join(p.dir, p.name + " (restored " + id.slice(0, 8) + ")" + p.ext), { action: "restore" });
    }
    return this.replace(target, src, { action: "restore", extra: { restoredFrom: id } });
  }
  /** Undo one completed or interrupted operation. Later edits by anyone stop the rollback. */
  async rollback(id) {
    const op = await this.operation(id);
    if (["rolled-back"].includes(op.status)) throw new VaultError("This operation was already rolled back.", "ALREADY_ROLLED_BACK");
    const target = this.target(op.target),
      dest = op.destination ? this.target(op.destination) : null;
    const same = async (f, h) => fs.existsSync(f) && (await sha256(f)) === h;
    let result;
    if (op.staged && inside(this.root, this.at(op.staged)) && /^\.dmcfs-.+\.part$/.test(path.basename(op.staged)))
      await fsp.rm(this.at(op.staged), { force: true });
    if (op.created) {
      if (op.newHash && fs.existsSync(target)) {
        if (!(await same(target, op.newHash))) {
          if (op.status === "completed") throw new VaultError("The file was edited after this operation. Restore a version instead.", "VERSION_CONFLICT");
        } else result = await this.remove(target);
      }
    } else if (op.backup) {
      if (!(await this.verifyBackup(op))) throw new VaultError("The backup failed its integrity check.", "BACKUP_MISMATCH");
      if (dest && fs.existsSync(dest)) {
        if (!(await same(dest, op.originalHash))) throw new VaultError("The moved file was edited later.", "VERSION_CONFLICT");
        if (!fs.existsSync(target)) await this.create(this.at(op.backup), target, { action: "restore", keepBoth: false });
        result = await this.remove(dest);
      } else if (!fs.existsSync(target)) result = await this.create(this.at(op.backup), target, { action: "restore", keepBoth: false });
      else if (!(await same(target, op.originalHash))) {
        if (op.newHash && !(await same(target, op.newHash)))
          throw new VaultError("The file was edited after this operation. Restore a version instead.", "VERSION_CONFLICT");
        result = await this.replace(target, this.at(op.backup), { action: "restore", extra: { restoredFrom: id } });
      }
    }
    await this.record(op, { status: "rolled-back", staged: undefined, rollbackBy: result?.id || "" });
    return op;
  }
  /** Operations that a crash or disconnect left unfinished. They are reported, never marked successful. */
  async incomplete() {
    const now = Date.now();
    return (await this.operations({ limit: 2000 })).filter(
      (o) => ["started", "backed-up", "staged"].includes(o.status) && now - Date.parse(o.updatedAt) > (this.graceMs ?? 60000),
    );
  }
  async versions(target) {
    const rel = path.relative(this.root, this.target(target)).toLowerCase();
    return (await this.operations({ limit: 5000 })).filter((o) => o.target?.toLowerCase() === rel || o.destination?.toLowerCase() === rel);
  }
  async health({ verify = false, limit = 200 } = {}) {
    const ops = await this.operations({ limit: 5000 }),
      backed = ops.filter((o) => o.backup);
    const out = { operations: ops.length, backups: backed.length, bytes: backed.reduce((n, o) => n + (o.size || 0), 0), checked: 0, damaged: [], failed: ops.filter((o) => o.status === "failed").length, incomplete: (await this.incomplete()).length };
    if (verify)
      for (const o of backed.slice(0, limit)) {
        out.checked++;
        if (!(await this.verifyBackup(o))) out.damaged.push({ id: o.id, name: o.name });
      }
    return out;
  }
  /** Remove backups older than the approved retention. The newest backup of each file always stays. */
  async purge(days) {
    if (!Number.isInteger(days) || days < 30) throw new VaultError("Retention must be at least 30 days.", "RETENTION");
    const cut = Date.now() - days * 86400000,
      seen = new Set();
    let removed = 0,
      bytes = 0;
    for (const o of await this.operations({ limit: 100000 })) {
      if (!o.backup) continue;
      const k = o.target.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        continue;
      }
      if (Date.parse(o.startedAt) > cut) continue;
      const f = this.at(o.backup);
      if (!inside(this.at("Backups"), f)) continue;
      await fsp.rm(f, { force: true });
      removed++;
      bytes += o.size || 0;
      await this.record(o, { backup: undefined, purgedAt: new Date().toISOString() });
    }
    return { removed, bytes };
  }
}
module.exports = { Vault, VaultError, sha256, DIRS, EDITABLE };
