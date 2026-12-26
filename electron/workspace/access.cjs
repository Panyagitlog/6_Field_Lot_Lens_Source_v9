"use strict";
// Path policy for the workspace services. The renderer is untrusted, so every read and write passes through here.
//  - Reads: only inside configured roots or items the employee picked in a native dialog; never in restricted folders.
//  - Writes: never inside a NAS source root, except the single authorised DataHub workspace.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const win = process.platform === "win32";

class AccessError extends Error {
  constructor(message, code = "ACCESS_DENIED") {
    super(message);
    this.name = "AccessError";
    this.code = code;
  }
}
const key = (p) => {
  const n = path.resolve(p).replace(/[\\/]+$/, "") || path.parse(path.resolve(p)).root;
  return win ? n.toLowerCase() : n;
};
function inside(root, p) {
  const a = key(root),
    b = key(p);
  return a === b || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}
function check(p) {
  if (typeof p !== "string" || !p || p.length > 32000 || p.includes("\0") || !path.isAbsolute(p))
    throw new AccessError("Choose a valid absolute path.", "PATH_INVALID");
  if (win) {
    if (/^\\\\[.?]\\/.test(p)) throw new AccessError("Device paths are not allowed.", "PATH_INVALID");
    for (const s of p.slice(path.parse(p).root.length).split(/[\\/]/))
      if (/[<>:"|?*]/.test(s) || /[ .]$/.test(s) && !/^\.\.?$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s))
        throw new AccessError("The path contains a reserved Windows name.", "PATH_INVALID");
  }
  return path.resolve(p);
}
// Resolve links on the deepest existing ancestor, so a planned file is judged by where it would really land.
function real(p, native = false) {
  const tail = [];
  let cur = p;
  for (;;) {
    try {
      const r = native ? fs.realpathSync.native(cur) : fs.realpathSync(cur);
      return path.join(r, ...tail);
    } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") {
        if (e.code === "EACCES" || e.code === "EPERM") throw new AccessError("Windows denied access to this location.", "PERMISSION_DENIED");
        throw e;
      }
      // A dangling link exists for lstat but not for realpath: refuse it instead of walking past it.
      if (fs.lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink()) throw new AccessError("Broken links are not allowed.");
      const up = path.dirname(cur);
      if (up === cur) return p;
      tail.unshift(path.basename(cur));
      cur = up;
    }
  }
}
// A mapped drive and its UNC path are two names for one place, so compare every known form.
const forms = (p) => {
  const all = [p];
  for (const native of [false, true])
    try {
      all.push(real(p, native));
    } catch (e) {
      if (e instanceof AccessError) throw e;
    }
  return [...new Set(all)];
};

const DEFAULTS = {
  nasRoot: win ? "Z:\\" : "",
  workspace: win ? "Z:\\WILP USER 9\\DMCFS DataHub" : "",
  restricted: ["WILP USER 1"],
  localRoots: [],
  tempDir: "",
  ocrIndexing: false,
  retentionDays: 0,
  auditMonths: 24,
  sharedAudit: false,
  // Largest shared file in MB, and how many actions within one hour raise an observation.
  connect: { fileMB: 2048, removals: 10, changes: 30, refused: 5 },
  identifiers: { maxess: "", registration: "" },
  permissions: {
    HO: { studio: true, compress: true, hubRead: true, hubWrite: true, connect: true, whatsapp: true, lectureflow: true, legal: true, vox: true, data: true, sync: true, restore: false, audit: false },
  },
};
const PERMISSIONS = Object.keys(DEFAULTS.permissions.HO);

const OFFLINE = "The shared drive is not connected. Reconnect it in File Explorer, then try again.";
class Access {
  constructor(config) {
    this.files = new Set();
    this.dirs = new Set();
    this.configure(config);
  }
  configure(config) {
    const old = this.config;
    this.config = { ...DEFAULTS, ...config };
    if (old && ["nasRoot", "workspace"].every((k) => old[k] === this.config[k])) return void this.known.clear();
    this.known = new Map(); // Resolved forms of the configured folders, kept for a short time.
    this.asking = new Map();
    this.offline = new Set();
    this.probed = 0;
  }
  reset() {
    this.files.clear();
    this.dirs.clear();
  }
  grantFile(p) {
    this.files.add(key(check(p))); // Restricted folders stay closed even when granted; see assertRead.
  }
  grantDir(p) {
    this.dirs.add(key(check(p)));
  }
  homeRoots() {
    const home = os.homedir();
    return ["Desktop", "Documents", "Downloads"].map((d) => path.join(home, d)).filter((d) => fs.existsSync(d));
  }
  roots() {
    const { nasRoot, workspace, localRoots } = this.config;
    return [nasRoot, workspace, ...localRoots].filter(Boolean).concat(this.homeRoots());
  }
  restricted() {
    const { nasRoot, workspace, restricted } = this.config;
    // DataHub Connect storage is closed here too: conversations are read only through Connect, which checks membership.
    return [...(nasRoot ? restricted.map((r) => path.resolve(nasRoot, r)) : []), ...(workspace ? [path.join(workspace, "Connect")] : [])];
  }
  /**
   * Ask in the background whether the shared drives answer. A mapped drive that is disconnected can block every direct
   * file call for many seconds, so nothing on the main thread touches it until this check says it is back.
   */
  async probe(ms = 3000) {
    const { nasRoot, workspace } = this.config;
    await Promise.all(
      [nasRoot, workspace].filter(Boolean).map(async (d) => {
        const target = d === workspace && nasRoot && inside(nasRoot, d) ? nasRoot : d;
        let ask = this.asking.get(target);
        // One request at a time per drive: an unanswered one is still waiting inside Windows.
        if (!ask) {
          ask = fsp.stat(target).then((s) => s.isDirectory(), () => false);
          this.asking.set(target, ask);
          ask.finally(() => this.asking.delete(target));
        }
        let t;
        const on = await Promise.race([ask, new Promise((ok) => (t = setTimeout(ok, ms, false)))]);
        clearTimeout(t);
        const k = key(target);
        if (on === this.offline.has(k)) this.known.clear();
        on ? this.offline.delete(k) : this.offline.add(k);
      }),
    );
    this.probed = Date.now();
  }
  /** Refresh the drive state when it is older than `age`. */
  async fresh(age = 15000) {
    if (Date.now() - this.probed > age) await (this.probing ??= this.probe().finally(() => (this.probing = null)));
  }
  /** True when the path is on a drive that did not answer. */
  away(p) {
    for (const r of this.offline) if (inside(r, p)) return true;
    return false;
  }
  forms(p) {
    if (this.away(p)) return [path.resolve(p)];
    return forms(p);
  }
  rootForms(root) {
    const k = path.resolve(root),
      have = this.known.get(k);
    if (have && Date.now() - have.at < 30000) return have.list;
    let list;
    try {
      list = this.forms(k);
    } catch {
      list = [k];
    }
    this.known.set(k, { at: Date.now(), list });
    return list;
  }
  hits(root, list) {
    if (!root) return false;
    const r = this.rootForms(root);
    return list.some((p) => r.some((x) => inside(x, p)));
  }
  /** While the NAS does not answer, its network name cannot be compared, so a restricted folder name is refused by itself. */
  unclear(full) {
    const { nasRoot, restricted } = this.config;
    if (!nasRoot || !this.away(nasRoot) || !/^\\\\/.test(full)) return false;
    const parts = full.toLowerCase().split(/[\\/]+/);
    return restricted.some((r) => parts.includes(r.toLowerCase().split(/[\\/]+/).at(-1)));
  }
  refusal(p) {
    const { workspace } = this.config;
    return new AccessError(workspace && this.hits(path.join(workspace, "Connect"), this.forms(p)) ? "Open these files in DataHub Connect. It shows only the conversations you belong to." : "This is a restricted manager location.", "RESTRICTED");
  }
  isRestricted(p) {
    const full = check(p),
      list = this.forms(full);
    return this.unclear(full) || this.restricted().some((r) => this.hits(r, list));
  }
  assertRead(p) {
    const full = check(p),
      list = this.forms(full);
    if (this.unclear(full) || this.restricted().some((r) => this.hits(r, list)))
      throw this.refusal(full);
    if (this.away(full)) throw new AccessError(OFFLINE, "NAS_OFFLINE");
    // Every resolved form must be authorised. A link inside a root that points outside it is refused.
    const allowed = [...this.roots(), ...this.dirs];
    const target = real(full);
    const ok = (q) => this.files.has(key(q)) || allowed.some((r) => this.hits(r, [q]));
    if (!ok(full) || !(ok(target) || this.files.has(key(full))))
      throw new AccessError("This location is not authorised for your workspace.", "NOT_AUTHORISED");
    return full;
  }
  canRead(p) {
    try {
      this.assertRead(p);
      return true;
    } catch {
      return false;
    }
  }
  inWorkspace(p) {
    const { workspace } = this.config;
    return !!workspace && !this.away(p) && this.hits(workspace, [real(check(p))]);
  }
  assertWrite(p) {
    const full = check(p),
      list = this.forms(full),
      { nasRoot } = this.config;
    if (this.unclear(full) || this.restricted().some((r) => this.hits(r, list)))
      throw this.refusal(full);
    if (this.away(full)) throw new AccessError(OFFLINE, "NAS_OFFLINE");
    if (this.inWorkspace(full)) return full;
    if (nasRoot && this.hits(nasRoot, list))
      throw new AccessError(
        "NAS source folders are read-only. Save to the authorised DataHub workspace or a local folder.",
        "NAS_READ_ONLY",
      );
    const ok = [...this.dirs, ...this.config.localRoots, ...this.homeRoots()].some((r) => this.hits(r, [real(full)]));
    if (!ok) throw new AccessError("Choose an output folder first.", "NOT_AUTHORISED");
    return full;
  }
  can(role, permission) {
    if (role === "SUPER_ADMIN") return true;
    return !!this.config.permissions?.[role]?.[permission];
  }
  assertCan(role, permission) {
    if (!this.can(role, permission))
      throw new AccessError("Your role does not have permission for this action.", "PERMISSION_REQUIRED");
  }
}
module.exports = { Access, AccessError, DEFAULTS, PERMISSIONS, inside, check, real, key };
