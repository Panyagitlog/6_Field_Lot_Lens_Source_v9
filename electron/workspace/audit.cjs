"use strict";
// Append-only structured audit log. One JSON object per line, one file per month, each line chained to the
// previous hash so later edits are detectable. The optional NAS copy has one file per device: a single writer
// per file needs no cross-machine locking.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const FIELDS = ["app", "action", "operationId", "file", "result", "errorCode", "backupRef", "recovery", "count", "note"];
function scrub(v) {
  return String(v)
    .replace(/(?<!\d)\d{4}[ -]?\d{4}[ -]?(\d{4})(?!\d)/g, "XXXX XXXX $1")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]")
    .replace(/\b(password|passphrase|otp|token|secret)\b\s*[:=]\s*\S+/gi, "$1=[hidden]")
    .slice(0, 600);
}
const digest = (prev, body) => crypto.createHash("sha256").update(prev + body).digest("hex");
const hashOf = (line) => { try { return JSON.parse(line).hash || ""; } catch { return ""; } };
function address() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === "IPv4" && !i.internal) return i.address;
  return "";
}
class Audit {
  constructor({ dir, identity, shared }) {
    this.dir = dir;
    this.identity = identity;
    this.shared = shared || (() => "");
    this.heads = new Map();
    this.copied = new Map(); // Last hash in each NAS copy, as far as this process knows.
    this.sharedError = "";
    fs.mkdirSync(dir, { recursive: true });
  }
  file(d = new Date()) {
    return path.join(this.dir, "audit-" + d.toISOString().slice(0, 7) + ".jsonl");
  }
  head(file) {
    if (!this.heads.has(file)) {
      let last = "";
      try {
        const lines = fs.readFileSync(file, "utf8").trimEnd().split("\n");
        last = JSON.parse(lines.at(-1)).hash || "";
      } catch {
        /* New or damaged file. Verification reports damage. */
      }
      this.heads.set(file, last);
    }
    return this.heads.get(file);
  }
  write(entry) {
    const who = this.identity() || {};
    const row = {
      at: new Date().toISOString(),
      employeeId: who.id || "",
      employee: who.name || "",
      role: who.role || "",
      device: who.device || os.hostname(),
      ip: address(),
    };
    for (const f of FIELDS) if (entry[f] != null && entry[f] !== "") row[f] = typeof entry[f] === "number" ? entry[f] : scrub(entry[f]);
    const file = this.file(),
      body = JSON.stringify(row),
      hash = digest(this.head(file), body);
    const line = JSON.stringify({ ...row, hash }) + "\n";
    fs.appendFileSync(file, line, { encoding: "utf8", mode: 0o600 });
    this.before = this.heads.get(file);
    this.heads.set(file, hash);
    const share = this.shared();
    if (share)
      try {
        fs.mkdirSync(share, { recursive: true });
        this.copy(file, path.join(share, path.basename(file)), line, hash);
        this.sharedError = "";
      } catch (e) {
        this.sharedError = e.code || e.message;
      }
    return row;
  }
  /** Append to the NAS copy. Records written while the copy was off or unreachable are added first, so the chain has no gap. */
  copy(file, to, line, hash) {
    if (this.copied.get(to) !== this.before) {
      const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch (e) { if (e.code === "ENOENT") return ""; throw e; } },
        old = read(to),
        have = new Set(old.split("\n").map(hashOf).filter(Boolean)),
        lines = read(file).split("\n").filter(Boolean),
        at = lines.findLastIndex((l) => have.has(hashOf(l)));
      line = (old && !old.endsWith("\n") ? "\n" : "") + lines.slice(at + 1).join("\n") + "\n";
    }
    fs.appendFileSync(to, line, "utf8");
    this.copied.set(to, hash);
  }
  files() {
    return fs.readdirSync(this.dir).filter((f) => /^audit-\d{4}-\d{2}\.jsonl$/.test(f)).sort().reverse();
  }
  query({ q = "", app = "", result = "", from = "", to = "", employeeId = "", limit = 500 } = {}) {
    const rows = [],
      words = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (const f of this.files()) {
      const month = f.slice(6, 13);
      if ((from && month < from.slice(0, 7)) || (to && month > to.slice(0, 7))) continue;
      const lines = fs.readFileSync(path.join(this.dir, f), "utf8").split("\n").filter(Boolean).reverse();
      for (const line of lines) {
        let r;
        try {
          r = JSON.parse(line);
        } catch {
          continue;
        }
        if (employeeId && r.employeeId !== employeeId) continue;
        if (app && r.app !== app) continue;
        if (result && r.result !== result) continue;
        if (from && r.at < from) continue;
        if (to && r.at.slice(0, 10) > to) continue;
        const text = line.toLowerCase();
        if (!words.every((w) => text.includes(w))) continue;
        delete r.hash;
        rows.push(r);
        if (rows.length >= limit) return rows;
      }
    }
    return rows;
  }
  verify({ restarts = false } = {}) {
    const bad = [];
    for (const f of this.files()) {
      let prev = "";
      const lines = fs.readFileSync(path.join(this.dir, f), "utf8").split("\n").filter(Boolean);
      for (const [i, line] of lines.entries()) {
        // A line cut short by a lost connection is harmless when the full record follows: the chain still has to match.
        if (restarts && i < lines.length - 1 && !hashOf(line)) continue;
        try {
          const { hash, ...row } = JSON.parse(line),
            body = JSON.stringify(row);
          // In a NAS copy a new chain may start after the application was installed again on the same computer.
          if (digest(prev, body) !== hash && !(restarts && digest("", body) === hash)) throw 0;
          prev = hash;
        } catch {
          bad.push(f + " line " + (i + 1));
          break;
        }
      }
    }
    return { ok: !bad.length, bad };
  }
  prune(months) {
    if (!months) return 0;
    const cut = new Date();
    cut.setMonth(cut.getMonth() - months);
    const min = cut.toISOString().slice(0, 7);
    let n = 0;
    for (const f of this.files())
      if (f.slice(6, 13) < min) {
        fs.rmSync(path.join(this.dir, f));
        n++;
      }
    return n;
  }
}
module.exports = { Audit, scrub, address };
