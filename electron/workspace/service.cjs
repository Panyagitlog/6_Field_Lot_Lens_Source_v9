"use strict";
// Workspace service: every privileged operation behind one allowlist. No Electron imports, so tests drive the
// same code as the desktop. Each operation states the permission it needs, and paths pass through Access.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const V = require("../validators.cjs");
const { Access, AccessError, DEFAULTS, PERMISSIONS, inside } = require("./access.cjs");
const { Audit, address } = require("./audit.cjs");
const { createConnect } = require("./connect.cjs");
const { createLegal } = require("./legal.cjs");
const { createVox, MEDIA, SCRIPTS } = require("./vox.cjs");
const { createData, TABLES } = require("./data.cjs");
const { createSync } = require("./sync.cjs");
const { createWhatsApp } = require("./whatsapp.cjs");
const { createLectureFlow } = require("./lectureflow.cjs");
const { Vault } = require("./vault.cjs");
const { Jobs } = require("./jobs.cjs");
const { start } = require("./child.cjs");
const { commit } = require("./commit.cjs");
const T = require("./tools.cjs");
const { sheetHtml, SHEETS } = require("./sheet-html.cjs");
const E = () => require("./engines.cjs"); // Loaded when first needed.
const C = require("./classify.cjs");
const { TYPES } = require("./hub-index.cjs");
const APPS = ["checker", "extraction", "sort", "bulk-mail", "certi", "ojt", "split", "sidh", "letter", "payslip", "compress", "studio", "datahub", "connect", "whatsapp", "lectureflow", "exam", "legal", "vox", "vox_studio", "data", "sync", "admin", "desktop"];
// Opening uses the Windows default program. Programs, scripts and macro-enabled files are never launched from here.
const OPENABLE = new Set(["pdf", "docx", "doc", "rtf", "odt", "xlsx", "xls", "ods", "csv", "txt", "pptx", "ppt", "odp", "jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp", "gif", "avif", "mp4", "mov", "mp3", "wav", "json", "md"]);
const fail = (message, code) => Object.assign(Error(message), { code });
const ext = (f) => path.extname(f).slice(1).toLowerCase();
// Plain messages for system errors. Technical details stay in the error code.
const FRIENDLY = { EACCES: "Windows denied access to this file or folder.", EPERM: "Windows denied access to this file or folder.", ENOENT: "The file or folder was moved, deleted or is offline.", ENOSPC: "The disk is full. Free some space and try again.", EBUSY: "Another program is using this file. Close it and try again.", EMFILE: "Too many files are open. Close some work and try again.", EROFS: "This location is read-only.", ENAMETOOLONG: "The file name or path is too long.", EIO: "The connection to the drive failed. Check the network.", ENETUNREACH: "The network is not available.", EHOSTDOWN: "The NAS is not responding.", UNKNOWN: "Windows could not complete this file operation." };

function createService({ dir, ui, identity, emit = () => {}, handoff = {}, protect, env = process.env }) {
  const configFile = path.join(dir, "config.bin"),
    indexFile = path.join(dir, "index", "datahub.db");
  // Results go to the employee's own Documents folder until another folder is chosen.
  function home() {
    const d = ui.documents && path.join(ui.documents, "Lot Lens Output");
    return d && !(config?.nasRoot && inside(config.nasRoot, d)) ? d : "";
  }
  let config = load(),
    output = home(),
    who = null,
    view = null,
    indexer = null,
    scanning = null,
    indexError = "",
    lastScanError = "",
    seq = 0;
  const access = new Access(config);
  const audit = new Audit({ dir: path.join(dir, "audit"), identity: () => who, shared: () => (config.sharedAudit && config.workspace && access.probed && !access.away(config.workspace) && fs.existsSync(config.workspace) ? path.join(config.workspace, "Reports", "Audit", who?.device || os.hostname()) : "") });
  audit.prune(config.auditMonths);
  const jobs = new Jobs({ emit: (type, data) => emit(type, data), temp: () => config.tempDir || path.join(os.tmpdir(), "LotLens"), finished: done });
  jobs.sweep();

  // The policy is stored through the Windows credential protection of this account. A damaged or edited file
  // falls back to the restrictive defaults.
  function load() {
    try {
      const raw = fs.readFileSync(configFile);
      return validate(JSON.parse(protect ? protect.open(raw) : raw.toString("utf8")), { ...DEFAULTS });
    } catch {
      return validate({}, { ...DEFAULTS, ...(env.LOTLENS_TEST_CONFIG && ui.test ? JSON.parse(env.LOTLENS_TEST_CONFIG) : {}) });
    }
  }
  function validate(patch, base) {
    if (!V.isPlainObject(patch)) throw Error("Invalid settings.");
    const c = structuredClone(base),
      dirOr = (v, n) => (v === "" ? "" : V.absPath(v, n));
    for (const [k, v] of Object.entries(patch)) {
      if (["nasRoot", "workspace", "tempDir"].includes(k)) c[k] = dirOr(v, k);
      else if (k === "restricted") c[k] = V.arr(v, "Restricted folders", 100).map((s) => { V.str(s, "Restricted folder", { max: 300, allowEmpty: false }); if (path.isAbsolute(s) || s.split(/[\\/]/).includes("..")) throw Error("Write restricted folders relative to the NAS root."); return s.trim(); });
      else if (k === "localRoots") c[k] = V.arr(v, "Extra folders", 50).map((s) => V.absPath(s, "Extra folder"));
      else if (["ocrIndexing", "sharedAudit"].includes(k)) c[k] = V.bool(v, k);
      else if (k === "retentionDays") c[k] = v === 0 ? 0 : V.intRange(v, "Backup retention", 30, 3650);
      else if (k === "auditMonths") c[k] = V.intRange(v, "Audit retention", 6, 120);
      else if (k === "autoScanHours") c[k] = V.intRange(v, "Automatic scan", 0, 168);
      else if (k === "identifiers") for (const n of ["maxess", "registration"]) {
        const s = V.str(v?.[n] ?? "", "Pattern", { max: 100 });
        if (s) try { new RegExp(s); } catch { throw Error("The " + n + " pattern is not valid."); }
        c.identifiers[n] = s;
      }
      // A permission added by an update keeps its default until an administrator saves a choice.
      else if (k === "permissions") c.permissions = { HO: Object.fromEntries(PERMISSIONS.map((p) => [p, v?.HO && !(p in v.HO) ? DEFAULTS.permissions.HO[p] : v?.HO?.[p] === true])) };
      else if (k === "connect") c.connect = { fileMB: V.intRange(v?.fileMB, "Largest shared file", 1, 51200), removals: V.intRange(v?.removals, "Removals per hour", 2, 10000), changes: V.intRange(v?.changes, "Changes per hour", 2, 10000), refused: V.intRange(v?.refused, "Refused actions per hour", 2, 10000) };
      else throw Error('Unknown setting "' + String(k).slice(0, 40) + '".');
    }
    c.autoScanHours ??= 0;
    if (c.workspace && c.nasRoot && c.workspace !== base.workspace) {
      if (path.resolve(c.workspace) === path.resolve(c.nasRoot)) throw Error("The DataHub workspace must be its own folder, not the NAS root.");
      if (c.restricted.some((r) => inside(path.resolve(c.nasRoot, r), c.workspace))) throw Error("The DataHub workspace cannot be inside a restricted folder.");
    }
    if (c.tempDir && c.nasRoot && inside(c.nasRoot, c.tempDir)) throw Error("Temporary files must stay on a local drive.");
    return c;
  }
  function save(next) {
    fs.mkdirSync(dir, { recursive: true });
    const text = JSON.stringify(next),
      tmp = configFile + ".tmp";
    fs.writeFileSync(tmp, protect ? protect.seal(text) : text, { mode: 0o600 });
    fs.renameSync(tmp, configFile);
    config = next;
    access.configure(config);
    share(true);
    connect.stop();
  }
  const setup = (enforce) => ({ setup: { config, files: [...access.files], dirs: [...access.dirs], db: indexFile, enforce } });
  function share(enforce = false) {
    for (const c of [view, indexer]) if (c?.connected) c.send(setup(enforce));
  }
  function open(progress) {
    const p = start("hub-worker.cjs", { memory: 2048 }),
      wait = new Map();
    p.on("message", (m) => {
      if (m.progress) return progress?.(m.progress);
      if (m.indexError) return void ((indexError = m.indexError), emit("health", {}));
      const w = wait.get(m.id);
      if (!w) return;
      wait.delete(m.id);
      m.error ? w[1](fail(m.error.message, m.error.code)) : w[0](m.result);
    });
    const gone = () => {
      if (view === p) view = null;
      if (indexer === p) indexer = null;
      for (const [, no] of wait.values()) no(fail("The document engine stopped. The file may be damaged.", "ENGINE_CRASH"));
      wait.clear();
    };
    p.on("exit", gone);
    p.on("error", gone);
    p.send(setup(true));
    p.ask = (op, args) => new Promise((ok, no) => { const id = ++seq; wait.set(id, [ok, no]); p.send({ id, op, args }, (e) => { if (e) wait.delete(id), no(fail("The document engine is restarting. Try again.", "ENGINE_CRASH")); }); });
    return p;
  }
  const ask = (op, args) => (view ??= open()).ask(op, args);
  async function scan(root, force) {
    if (scanning) throw fail("A scan is already running.", "SCAN_RUNNING");
    const s = (scanning = { root, started: Date.now(), stage: "Starting", found: 0, stop: false });
    emit("scan", s);
    lastScanError = "";
    let r;
    try {
      // If one damaged file stops the engine, the scan continues with the next file.
      for (let i = 0; ; i++) {
        indexer = open((p) => { Object.assign(s, p); emit("scan", s); });
        try {
          r = await indexer.ask("scan", { root, force: force && !i });
          break;
        } catch (e) {
          if (e.code !== "ENGINE_CRASH" || i >= 20 || s.stop) throw e;
        }
      }
      audit.write({ app: "datahub", action: "Index scan", file: root, result: "success", count: r.found, note: r.indexed + " read, " + r.removed + " removed, " + r.failed + " failed" });
      return r;
    } catch (e) {
      if (s.stop) return { state: "stopped" };
      lastScanError = e.message;
      audit.write({ app: "datahub", action: "Index scan", file: root, result: "failed", errorCode: e.code });
      throw e;
    } finally {
      indexer?.disconnect?.();
      indexer = null;
      scanning = null;
      emit("scan", null);
      emit("scan-done", { root, ok: !lastScanError, error: lastScanError, ...(r || {}) });
    }
  }
  function done(j) {
    audit.write({ app: j.app, action: j.title, operationId: j.id, result: j.status === "done" ? "success" : j.status, errorCode: j.code, count: j.count, note: j.error || j.result?.summary, file: j.outputs[0] && path.basename(j.outputs[0]) });
    emit("finished", jobs.view(j));
  }
  const ready = () => { if (config.workspace && access.away(config.workspace)) throw fail("The shared drive is not connected. Reconnect it in File Explorer, then try again.", "NAS_OFFLINE"); };
  const vault = async () => {
    if (!config.workspace) throw fail("The DataHub workspace is not configured. Ask an administrator to set it.", "WORKSPACE_MISSING");
    ready();
    return new Vault({ root: config.workspace, who: () => ({ ...who, ip: address() }) }).init();
  };
  /** A coordinated change: one audit row per operation, with its backup reference. */
  async function change(action, file, fn, recovery = "") {
    try {
      const op = await fn(await vault());
      audit.write({ app: "datahub", action, operationId: op.id, file, result: "success", backupRef: op.backup, recovery });
      emit("hub-changed", {});
      return { id: op.id, target: op.target, destination: op.destination, backup: !!op.backup, status: op.status };
    } catch (e) {
      audit.write({ app: "datahub", action, operationId: e.operationId, file, result: "failed", errorCode: e.code, recovery });
      throw e;
    }
  }
  const strs = (v, n, max = 5000) => V.arr(v, n, max).map((p) => V.absPath(p, n));
  const reads = (v, max) => strs(v, "files", max).map((p) => access.assertRead(p));
  const inWork = (p) => path.join(config.workspace, V.str(p, "path", { max: 1000, allowEmpty: false }));
  const label = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  function outputDir(o) {
    const d = o || output;
    if (!d) throw fail("Choose an output folder first.", "OUTPUT_MISSING");
    if (d === home()) {
      fs.mkdirSync(d, { recursive: true });
      if (!access.dirs.has(d)) access.grantDir(d), share();
    }
    return access.assertWrite(V.absPath(d, "output"));
  }
  const KIND = { pdf: ["PDF documents", T.PDF], image: ["Images", T.IMG], office: ["Office documents", T.OFFICE], html: ["Web pages", ["html", "htm"]], media: ["Sound and video", MEDIA],
  script: ["Documents", SCRIPTS], table: ["Files with data", TABLES],
  contract: ["Contracts", ["pdf", "docx", "odt", "txt"]], certificate: ["Certificates", ["p12", "pfx"]], any: ["All files", null] };
  const info = async (list) => (await Promise.all(list.map(async (f) => { const st = await fsp.stat(f).catch(() => null); return st && { path: f, name: path.basename(f), size: st.size, ext: st.isDirectory() ? "" : ext(f), folder: st.isDirectory() }; }))).filter(Boolean);

  const connect = createConnect({ dir, access, audit, jobs, ui, protect, emit, vault, config: () => config, who: () => ({ ...who, ip: address() }), grant: () => share(), output: () => outputDir() });

  const whatsapp = createWhatsApp({ dir, protect, audit, ui, emit, who: () => who, current: (op) => current(op), can: (role) => access.can(role, "whatsapp"), read: (p) => access.assertRead(p) });

  const lectureflow = createLectureFlow({ dir, protect, audit, ui, emit, who: () => who, current: (op) => current(op), can: (role) => access.can(role, "lectureflow"), read: (p) => access.assertRead(p),
    // A file the employee chose in the Windows dialog may be read, unless it lies in a restricted folder.
    chosen: (p) => { if (access.isRestricted(p)) throw access.refusal(p); access.grantFile(p); share(); return access.assertRead(p); } });

  const legal = createLegal({ dir, protect, access, jobs, ui, audit, emit, who: () => who, open, output: () => outputDir() });

  const vox = createVox({ dir, protect, access, jobs, ui, audit, emit, who: () => who, open, output: () => outputDir(), ai: legal.ai, identity: async () => { who = await current("vox"); access.assertCan(who.role, "vox"); } });

  const data = createData({ dir, protect, access, jobs, ui, audit, emit, who: () => who, output: () => outputDir(), ai: legal.ai });

  // Master Sync Studio. New projects are placed in the shared DataHub workspace while it answers.
  const sync = createSync({ dir, protect, access, jobs, ui, audit, emit, who: () => who, output: () => outputDir(), workspace: () => config.workspace, ai: legal.ai });

  // name: [permission or "" for any signed-in employee, handler]. "@admin" needs SUPER_ADMIN.
  const ops = {
    "bootstrap": ["", async () => (autoScan(), listen(), access.can(who.role, "vox") && vox.listen().catch(() => {}), { role: who.role, permissions: Object.fromEntries(PERMISSIONS.map((p) => [p, access.can(who.role, p)])), tools: T.TOOLS, groups: T.GROUPS, workflowTools: T.workflowTools, categories: C.CATEGORIES, types: Object.keys(TYPES), jobs: jobs.list.map((j) => jobs.view(j)), output, scan: scanning, config: { nasRoot: config.nasRoot, workspace: config.workspace, retentionDays: config.retentionDays, sharedAudit: config.sharedAudit } })],
    ...connect.ops,
    ...whatsapp.ops,
    ...lectureflow.ops,
    ...legal.ops,
    ...vox.ops,
    ...data.ops,
    ...sync.ops,
    "health": ["", health],
    "pick": ["", async ({ kind = "any", multiple = true, folder = false }) => {
      const [title, exts] = KIND[V.oneOf(kind, "kind", Object.keys(KIND))];
      const list = await ui.pick({ title: folder ? "Choose a folder" : "Choose " + title.toLowerCase(), folder: folder === true, multiple: multiple !== false, name: title, extensions: exts, kind });
      return grant(list, exts);
    }],
    "drop": ["", ({ paths, kind = "any" }) => grant(strs(paths, "files"), KIND[V.oneOf(kind, "kind", Object.keys(KIND))][1])],
    "output.pick": ["", async () => {
      const [d] = await ui.pick({ title: "Choose the output folder", folder: true, create: true, kind: "output", defaultPath: output || undefined });
      if (!d) return output;
      if (access.isRestricted(d)) throw access.refusal(d);
      access.grantDir(d);
      access.assertWrite(d);
      output = d;
      share();
      return output;
    }],
    "output.workspace": ["hubWrite", async () => {
      const v = await vault();
      return (output = v.at("Workspace"));
    }],
    "page": ["", ({ path: p, page = 1, width = 1000 }) => ask("page", { path: access.assertRead(V.absPath(p, "path")), page: V.intRange(page, "page", 1, 100000), width: V.intRange(width, "width", 60, 2600) })],
    "fields": ["studio", ({ path: p }) => ask("fields", { path: access.assertRead(V.absPath(p, "path")) })],
    "thumb": ["", ({ path: p, size = 220 }) => ask("thumb", { path: access.assertRead(V.absPath(p, "path")), size: V.intRange(size, "size", 60, 600) })],
    "studio.run": ["studio", ({ tool, files, params, output: o }) => {
      const t = T.byId.get(tool),
        list = reads(files, 2000);
      if (!t || t.app) throw Error("Unknown tool.");
      if (!list.length) throw fail("Add at least one file.", "INPUT");
      if (t.single && list.length > 1) throw Error("This tool works on one file at a time.");
      if (list.some((f) => !t.accept.includes(ext(f)))) throw fail("This tool accepts " + t.accept.join(", ").toUpperCase() + " files.", "INPUT");
      const p = T.params(tool, params || {});
      if (p.certificate) access.assertRead(p.certificate);
      const dest = t.readOnly ? "" : outputDir(o);
      const base = { app: "studio", title: t.title, count: list.length, owner: who.id };
      if (t.main) return jobs.add({ ...base, run: (ctx) => html(list, p, dest, ctx) });
      // Without LibreOffice, spreadsheets are printed by Chromium here, so every script and long text comes out right.
      if (tool === "office-pdf" && !E().capabilities().libreoffice && list.some((f) => SHEETS.includes(ext(f)))) return jobs.add({ ...base, run: (ctx) => office(list, dest, ctx) });
      return jobs.add({ ...base, data: { type: "tool", tool, files: list, params: p, output: dest } });
    }],
    "studio.workflow": ["studio", ({ files, steps, output: o, name }) => {
      const list = reads(files, 2000);
      if (!list.length) throw fail("Add at least one file.", "INPUT");
      const plan = V.arr(steps, "steps", 20).map((s) => {
        const compress = s.tool === "compress",
          t = T.byId.get(s.tool);
        if (!compress && !T.workflowTools.includes(s.tool)) throw Error("This tool cannot run in a workflow.");
        return { tool: s.tool, title: t.title, params: compress ? {} : T.params(s.tool, s.params || {}), when: V.oneOf(s.when || "", "condition", ["", "larger", "name"]), limit: V.intRange(Math.round(Number(s.limit) || 0), "size", 0, 1e7), match: V.str(s.match || "", "name", { max: 100 }), onError: s.onError === "continue" ? "continue" : "stop" };
      });
      if (!plan.length) throw Error("Add at least one step.");
      return jobs.add({ app: "studio", title: "Workflow: " + V.str(name || "Untitled", "name", { max: 80 }), count: list.length, owner: who.id, data: { type: "workflow", files: list, steps: plan, output: outputDir(o) } });
    }],
    "compress.run": ["compress", ({ files, options = {}, output: o }) => {
      const list = reads(files, 5000);
      if (!list.length) throw fail("Add at least one file.", "INPUT");
      const mode = V.oneOf(options.mode, "mode", ["lossless", "balanced", "maximum", "target", "custom", "archive"]),
        lossy = ["balanced", "maximum", "custom"].includes(mode);
      if (lossy && options.approveLossy !== true) throw fail("Confirm the quality reduction first.", "APPROVAL_REQUIRED");
      const opt = { mode, approveLossy: options.approveLossy === true };
      if (mode === "target") Object.assign(opt, { target: V.intRange(Math.round(options.target), "Target size", 1024, 50 * 1024 ** 3), scope: V.oneOf(options.scope || "each", "scope", ["each", "combined"]) });
      if (mode === "custom") Object.assign(opt, { maxDim: V.intRange(options.maxDim, "Longest side", 100, 20000), quality: V.intRange(options.quality, "Quality", 10, 100) });
      if (mode === "archive") Object.assign(opt, { format: V.oneOf(options.format || "7z", "format", ["7z", "zip", "tar.zst"]), name: V.str(options.name || "Archive", "name", { max: 100 }) });
      return jobs.add({ app: "compress", title: mode === "archive" ? "Create " + opt.format.toUpperCase() + " archive" : "Compress " + label(list.length, "file"), count: list.length, owner: who.id, data: { type: "compress", files: list, options: opt, output: outputDir(o) } });
    }],
    "jobs.list": ["", () => jobs.list.map((j) => jobs.view(j))],
    "jobs.get": ["", ({ id }) => jobs.view(jobs.get(id), true)],
    "jobs.cancel": ["", ({ id }) => jobs.cancel(id)],
    "jobs.retry": ["", ({ id, resume }) => jobs.retry(id, resume === true)],
    "jobs.remove": ["", ({ id }) => jobs.remove(id)],
    "jobs.files": ["", ({ id }) => { const l = (jobs.get(id).outputs || []).slice(0, 50); l.forEach((f) => access.grantFile(f)); share(); return info(l); }],
    "jobs.reveal": ["", ({ id, index = 0 }) => { const f = jobs.get(id).outputs[index]; if (f) ui.reveal(f); }],
    "jobs.open": ["", async ({ id, index = 0 }) => { const f = jobs.get(id).outputs[index]; if (f) await launch(f); }],
    "open": ["", async ({ path: p }) => { p = access.assertRead(V.absPath(p, "path")); await launch(p); audit.write({ app: "datahub", action: "Open file", file: p, result: "success" }); }],
    "reveal": ["", ({ path: p }) => ui.reveal(access.assertRead(V.absPath(p, "path")))],
    // DMCFS Exam Tracker opens in its own window; a second call brings that window to the front.
    "exam.open": ["", () => { if (!ui.exam) throw fail("Exam Tracker is not available here.", "UNAVAILABLE"); return ui.exam.open(); }],
    "exam.state": ["", () => ({ open: !!ui.exam?.isOpen(), tracking: !!ui.exam?.tracking() })],
    // Where the Exam Tracker box is in the window (null: page left or covered; work goes on in the background).
    "exam.place": ["", ({ rect, light }) => {
      if (!ui.exam) return;
      const n = (v, k) => { const x = Number(v); if (!Number.isFinite(x) || x < 0 || x > 20000) throw fail("Wrong place: " + k, "INPUT"); return Math.round(x); };
      ui.exam.place(rect ? { x: n(rect.x, "x"), y: n(rect.y, "y"), width: n(rect.width, "width"), height: n(rect.height, "height") } : null, light == null ? null : light === true);
    }],
    "exam.close": ["", () => ui.exam?.close()],
    "hub.roots": ["hubRead", async () => (await Promise.all([[config.nasRoot, "NAS"], [config.workspace, "DataHub workspace"], ...config.localRoots.map((d) => [d, path.basename(d)]), ...access.homeRoots().map((d) => [d, path.basename(d)])].filter(([d]) => d).map(async ([d, name]) => ({ path: d, name, online: await reachable(d), writable: access.inWorkspace(d) }))))],
    "hub.browse": ["hubRead", ({ dir: d }) => ask("browse", { dir: access.assertRead(V.absPath(d, "folder")) })],
    "hub.search": ["hubRead", (q) => ask("search", query(q))],
    "hub.details": ["hubRead", async ({ path: p }) => { p = access.assertRead(V.absPath(p, "path")); const d = await ask("details", { path: p }); return { ...d, versions: d.writable ? (await (await vault()).versions(p).catch(() => [])).slice(0, 50) : [] }; }],
    "hub.preview": ["hubRead", ({ path: p }) => ask("preview", { path: access.assertRead(V.absPath(p, "path")) })],
    "connect.preview": ["connect", ({ path: p }) => ask("preview", { path: access.assertRead(V.absPath(p, "path")) })],
    "hub.scan": ["hubRead", ({ root, force }) => { const r = access.assertRead(V.absPath(root, "folder")); if (scanning) throw fail("A scan is already running.", "SCAN_RUNNING"); scan(r, force === true).catch(() => {}); return true; }],
    "hub.scan.stop": ["hubRead", () => { if (scanning) { scanning.stop = true; indexer?.send({ stop: true }); setTimeout(() => scanning?.stop && indexer?.kill("SIGKILL"), 15000).unref(); } }],
    "hub.analytics": ["hubRead", () => ask("analytics")],
    "hub.duplicates": ["hubRead", () => jobs.add({ app: "datahub", title: "Find duplicates", owner: who.id, run: async (ctx) => {
      const p = open((x) => ctx.progress(x));
      ctx.stop(() => p.send({ stop: true }));
      try {
        const r = await p.ask("duplicates");
        const waste = r.exact.reduce((n, g) => n + g.waste, 0);
        return { summary: label(r.exact.length, "exact group") + ", " + label(r.similar.length, "similar group"), groups: [...r.exact, ...r.similar].slice(0, 1000), waste, stopped: r.stopped, notes: ["Nothing is deleted. Review each group and decide in File Explorer or ask the owner."] };
      } finally {
        p.disconnect();
      }
    } })],
    "hub.groups": ["hubRead", ({ id }) => jobs.get(id).result?.groups || []],
    "hub.suggest": ["hubRead", ({ paths }) => ask("suggest", { paths: reads(paths, 2000) })],
    "hub.mkdir": ["hubWrite", async ({ dir: d, name }) => { const v = await vault(), p = v.target(path.join(d ? V.absPath(d, "folder") : v.at("Workspace"), require("../modules/common.cjs").clean(V.str(name, "Folder name", { max: 100, allowEmpty: false }), 100))); if (fs.existsSync(p)) throw fail("A folder with that name already exists.", "FILE_EXISTS"); await fsp.mkdir(p); audit.write({ app: "datahub", action: "Create folder", file: p, result: "success" }); return p; }],
    "hub.copy": ["hubWrite", ({ items }) => {
      const list = V.arr(items, "items", 2000).map((i) => ({ from: access.assertRead(V.absPath(i.path, "path")), to: inWork(i.dest) }));
      if (!list.length) throw fail("Select at least one file.", "INPUT");
      return jobs.add({ app: "datahub", title: "Copy to DataHub workspace", count: list.length, owner: who.id, run: (ctx) => copy(list, ctx) });
    }],
    "hub.import": ["hubWrite", ({ paths, dir: d }) => { const base = V.absPath(d, "folder"); const list = reads(paths, 2000).map((from) => ({ from, to: path.join(base, path.basename(from)) })); return jobs.add({ app: "datahub", title: "Copy to DataHub workspace", count: list.length, owner: who.id, run: (ctx) => copy(list, ctx) }); }],
    "hub.move": ["hubWrite", ({ path: p, dest }) => change("Move file", p, (v) => v.move(V.absPath(p, "path"), V.absPath(dest, "destination")))],
    "hub.rename": ["hubWrite", ({ path: p, name }) => { p = V.absPath(p, "path"); const n = V.str(name, "Name", { max: 180, allowEmpty: false }).trim(); if (/[\\/:*?"<>|]/.test(n) || /^\.+$/.test(n)) throw fail('A name cannot contain \\ / : * ? " < > |', "NAME_INVALID"); return change("Rename file", p, (v) => v.move(p, path.join(path.dirname(p), path.extname(n) ? n : n + path.extname(p)))); }],
    "hub.remove": ["hubWrite", async ({ path: p }) => { p = V.absPath(p, "path"); if (!(await ui.confirm({ message: "Remove " + path.basename(p) + "?", detail: "A verified backup is kept. You can restore it from the Recovery Center.", action: "Remove file" }))) return null; return change("Remove file", p, (v) => v.remove(p)); }],
    "hub.replace": ["hubWrite", async ({ path: p }) => { p = V.absPath(p, "path"); const v = await vault(), hash = await require("./vault.cjs").sha256(v.target(p)); const [src] = await ui.pick({ title: "Choose the new version", folder: false, multiple: false, kind: "any", name: "Same file type", extensions: [ext(p) || "*"] }); if (!src) return null; if (access.isRestricted(src)) throw new AccessError("This is a restricted manager location.", "RESTRICTED"); return change("Replace file", p, (x) => x.replace(p, src, { expectedHash: hash })); }],
    "hub.operations": ["hubRead", async ({ limit = 200 }) => { const v = await vault(), list = await v.operations({ limit: V.intRange(limit, "limit", 1, 1000) }); return access.can(who.role, "restore") ? list : list.filter((o) => o.employeeId === who.id); }],
    "hub.recovery": ["hubRead", async () => { const v = await vault(); return { health: await v.health(), incomplete: (await v.incomplete()).slice(0, 100) }; }],
    "hub.verify": ["restore", () => jobs.add({ app: "datahub", title: "Verify backups", owner: who.id, run: async (ctx) => { ctx.progress({ stage: "Checking SHA-256 of every backup" }); const h = await (await vault()).health({ verify: true, limit: 100000 }); return { summary: h.checked + " backups checked, " + h.damaged.length + " damaged", headers: ["Operation", "File"], rows: h.damaged.map((d) => [d.id, d.name]) }; } })],
    "hub.restore": ["", async ({ id, asNew = true }) => {
      const v = await vault(), op = await v.operation(V.str(id, "operation", { max: 40 }));
      // Employees may restore their own work as a new copy. Anything else needs the restore permission.
      if (!(asNew !== false && op.employeeId === who.id && access.can(who.role, "hubWrite"))) access.assertCan(who.role, "restore");
      if (asNew === false && !(await ui.confirm({ message: "Replace the current " + op.name + " with the backup?", detail: "The current file is backed up first.", action: "Restore file" }))) return null;
      return change("Restore file", op.target, (x) => x.restore(id, { asNew: asNew !== false }), "restored from " + id);
    }],
    "hub.rollback": ["restore", async ({ id }) => {
      const v = await vault(), op = await v.operation(V.str(id, "operation", { max: 40 }));
      if (!(await ui.confirm({ message: "Undo this " + op.action + " of " + op.name + "?", detail: "The file returns to its state before " + new Date(op.startedAt).toLocaleString("en-GB") + ". The operation stops if someone edited the file later.", action: "Undo operation" }))) return null;
      return change("Roll back", op.target, (x) => x.rollback(id), "rolled back " + id);
    }],
    "hub.purge": ["@admin", async () => {
      if (!config.retentionDays) throw fail("Set an approved backup retention first.", "RETENTION");
      if (!(await ui.confirm({ message: "Delete backups older than " + config.retentionDays + " days?", detail: "The newest backup of every file is kept. Deleted backups cannot be recovered.", action: "Delete old backups" }))) return null;
      const r = await (await vault()).purge(config.retentionDays);
      audit.write({ app: "datahub", action: "Delete old backups", result: "success", count: r.removed, note: "Retention " + config.retentionDays + " days" });
      return r;
    }],
    "hub.index.check": ["hubRead", () => ask("check")],
    "hub.index.rebuild": ["@admin", async () => {
      if (scanning) throw fail("Stop the scan first.", "SCAN_RUNNING");
      await closeView();
      require("./hub-index.cjs").Hub.rebuild(indexFile);
      indexError = "";
      audit.write({ app: "datahub", action: "Rebuild index", result: "success" });
      return true;
    }],
    "hub.report": ["hubRead", async () => {
      const a = await ask("analytics"),
        dest = outputDir(),
        { workbook } = require("./pdfops.cjs");
      const mb = (n) => Math.round((n / 1048576) * 100) / 100;
      const f = await commit(dest, "DataHub report " + new Date().toISOString().slice(0, 10), ".xlsx", await workbook([["Categories", [["Category", "Files", "Size (MB)"], ...a.categories.map((c) => [c.name, c.n, mb(c.bytes)])], true], ["Folders", [["Folder", "Files", "Size (MB)"], ...a.folders.map((c) => [c.folder, c.n, mb(c.bytes)])], true], ["Needs attention", [["File", "Folder", "Reason"], ...a.attention.map((c) => [c.name, c.dir, c.error])], true]]));
      audit.write({ app: "datahub", action: "Export report", file: f, result: "success" });
      return f;
    }],
    "hub.handoff": ["", async ({ paths, app }) => {
      const list = reads(paths, 2000).filter((p) => ext(p) === "pdf");
      V.oneOf(app, "application", ["checker", "extraction", "split"]);
      if (!list.length) throw fail("Select PDF files.", "INPUT");
      const r = await handoff[app](list);
      audit.write({ app: "desktop", action: "Send to application", result: "success", count: list.length, note: app });
      return r;
    }],
    "activity.mine": ["", ({ limit = 100 }) => audit.query({ employeeId: who.id, limit: V.intRange(limit, "limit", 1, 500) })],
    "activity.note": ["", ({ app, action, result = "success", count }) => { audit.write({ app: V.oneOf(app, "application", APPS), action: V.str(action, "action", { max: 200, allowEmpty: false }), result: V.oneOf(result, "result", ["success", "failed", "cancelled", "info"]), ...(Number.isInteger(count) ? { count } : {}) }); }],
    "audit.query": ["audit", (q) => { const f = filter(q); return { rows: audit.query(f), chain: audit.verify(), shared: config.sharedAudit ? audit.sharedError || "ok" : "off" }; }],
    "audit.export": ["audit", async ({ format = "xlsx", ...q }) => {
      const rows = audit.query({ ...filter(q), limit: 100000 }),
        head = ["Date and time", "Employee", "Role", "Device", "IP address", "Application", "Action", "Operation ID", "File", "Result", "Error code", "Backup", "Recovery", "Count", "Details"],
        body = rows.map((r) => [r.at, r.employee || r.employeeId, r.role, r.device, r.ip, r.app, r.action, r.operationId, r.file, r.result, r.errorCode, r.backupRef, r.recovery, r.count ?? "", r.note]);
      // Quotes and a leading apostrophe stop spreadsheet programs from running text as a formula.
      const cell = (v) => { const s = String(v ?? ""); return '"' + (/^[=+\-@\t]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; };
      const bytes = V.oneOf(format, "format", ["xlsx", "csv"]) === "csv" ? Buffer.from("\ufeff" + [head, ...body].map((r) => r.map(cell).join(",")).join("\r\n"), "utf8") : await require("./pdfops.cjs").workbook([["Audit log", [head, ...body], true]]);
      const f = await commit(outputDir(), "Audit log " + new Date().toISOString().slice(0, 10), "." + format, bytes);
      audit.write({ app: "admin", action: "Export audit log", file: f, result: "success", count: rows.length });
      return f;
    }],
    "config.get": ["@admin", () => ({ ...structuredClone(config), defaults: DEFAULTS })],
    "config.set": ["@admin", async ({ patch }) => {
      const next = validate(patch, config),
        wide = ["nasRoot", "workspace", "restricted", "localRoots", "permissions"].filter((k) => JSON.stringify(next[k]) !== JSON.stringify(config[k]));
      if (wide.length && !(await ui.confirm({ message: "Change the access policy on this computer?", detail: "Changed: " + wide.join(", ") + ". Folder permissions in Windows still apply.", action: "Change policy" }))) return null;
      save(next);
      audit.write({ app: "admin", action: "Change workspace policy", result: "success", note: Object.keys(patch).join(", ") });
      return structuredClone(config);
    }],
  };
  const query = (q) => ({ q: V.str(q.q || "", "search", { max: 300 }), category: q.category ? V.oneOf(q.category, "category", Object.keys(C.CATEGORIES)) : "", type: q.type ? V.oneOf(q.type, "type", Object.keys(TYPES)) : "", from: Number(q.from) || 0, to: Number(q.to) || 0, folder: q.folder ? access.assertRead(V.absPath(q.folder, "folder")) : "", sort: V.oneOf(q.sort || "relevance", "sort", ["relevance", "newest", "oldest", "name", "largest"]), limit: V.intRange(q.limit || 60, "limit", 1, 200), offset: V.intRange(q.offset || 0, "offset", 0, 1e7) });
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");
  const filter = (q) => ({ q: V.str(q.q || "", "search", { max: 200 }), app: q.app ? V.oneOf(q.app, "application", APPS) : "", result: q.result ? V.oneOf(q.result, "result", ["success", "failed", "cancelled", "info"]) : "", from: day(q.from), to: day(q.to), limit: V.intRange(q.limit || 500, "limit", 1, 5000) });
  async function grant(list, exts) {
    const ok = [];
    for (const p of list) {
      if (access.isRestricted(p)) throw access.refusal(p);
      const st = await fsp.stat(p).catch(() => null);
      if (!st) continue;
      st.isDirectory() ? access.grantDir(p) : access.grantFile(p);
      ok.push(p);
    }
    share();
    const all = await info(ok);
    if (!all.some((f) => f.folder)) return all.filter((f) => !exts || exts.includes(f.ext));
    if (!exts) return all; // Archive mode packs folders as they are.
    const found = await ask("expand", { paths: ok, accept: exts });
    return found.map(({ path: p, name, size, ext: e }) => ({ path: p, name, size, ext: e, folder: false }));
  }
  async function launch(p) {
    if (!OPENABLE.has(ext(p))) throw fail("This file type is not opened from here. Use Show in folder.", "OPEN_BLOCKED");
    const problem = await ui.open(p);
    if (problem) throw fail("Windows could not open this file.", "OPEN_FAILED");
  }
  async function copy(list, ctx) {
    const v = await vault(),
      rows = [],
      outputs = [];
    let failed = 0;
    for (const [i, x] of list.entries()) {
      if (ctx.stopped()) break;
      ctx.progress({ done: i, total: list.length, file: path.basename(x.from), stage: "Copying and verifying" });
      try {
        const op = await v.create(x.from, x.to);
        outputs.push(v.at(op.target));
        rows.push([path.basename(x.from), "Copied", op.target]);
        audit.write({ app: "datahub", action: "Copy file", operationId: op.id, file: x.from, result: "success", note: op.target });
      } catch (e) {
        failed++;
        ctx.log(path.basename(x.from) + ": " + e.message, "error");
        rows.push([path.basename(x.from), "Failed", e.message]);
        audit.write({ app: "datahub", action: "Copy file", operationId: e.operationId, file: x.from, result: "failed", errorCode: e.code });
        if (e.code === "NAS_OFFLINE" || e.code === "DISK_FULL") throw e;
      }
    }
    ctx.progress({ done: list.length, total: list.length });
    emit("hub-changed", {});
    if (failed === list.length) throw fail(rows[0][2], "FAILED");
    return { summary: rows.length - failed + " of " + list.length + " copied. Originals are unchanged.", headers: ["File", "Status", "Workspace path"], rows, outputs, stopped: ctx.stopped() };
  }
  async function html(list, p, dest, ctx) {
    const rows = [], outputs = [];
    for (const [i, f] of list.entries()) {
      if (ctx.stopped()) break;
      ctx.progress({ done: i, total: list.length, file: path.basename(f), stage: "Printing" });
      const out = await commit(dest, path.parse(f).name, ".pdf", await ui.htmlPdf(f, p));
      outputs.push(out);
      rows.push([path.basename(f), "Completed", path.basename(out)]);
    }
    return { summary: rows.length + " of " + list.length + " completed", headers: ["File", "Status", "Output"], rows, outputs, stopped: ctx.stopped() };
  }
  /** Office to PDF in this process: spreadsheets through a printed HTML table, other files through Microsoft Office. */
  async function office(list, dest, ctx) {
    const rows = [], outputs = [];
    let failed = 0;
    for (const [i, f] of list.entries()) {
      if (ctx.stopped()) break;
      ctx.progress({ done: i, total: list.length, file: path.basename(f), stage: "Converting" });
      const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "lotlens-office-"));
      try {
        let bytes, note;
        if (SHEETS.includes(ext(f))) {
          const page = path.join(tmp, "sheet.html");
          await fsp.writeFile(page, sheetHtml(f));
          bytes = await ui.htmlPdf(page, { paper: "A4", landscape: true, background: true });
          note = "Converted as a table. Charts and print settings need LibreOffice.";
        } else {
          bytes = await E().officeConvert(f, "pdf", tmp);
          note = "Converted by " + bytes.by;
        }
        const out = await commit(dest, path.parse(f).name, ".pdf", bytes);
        outputs.push(out);
        rows.push([path.basename(f), "Completed", path.basename(out), note]);
      } catch (e) {
        failed++;
        rows.push([path.basename(f), "Failed", "", e.message]);
      } finally {
        await fsp.rm(tmp, { recursive: true, force: true });
      }
    }
    ctx.progress({ done: list.length, total: list.length });
    if (failed && failed === rows.length) throw fail(rows[0][3], "FAILED");
    return { summary: rows.length - failed + " of " + list.length + " converted. Originals are unchanged.", headers: ["File", "Status", "Output", "Note"], rows, outputs, stopped: ctx.stopped() };
  }
  const reachable = async (d) => (await access.fresh(), !access.away(d));
  async function health() {
    await access.fresh(-1);
    const nas = config.nasRoot ? await reachable(config.nasRoot) : null,
      work = config.workspace ? await reachable(config.workspace) : null,
      temp = config.tempDir || os.tmpdir(),
      free = await fsp.statfs(temp).then((s) => s.bavail * s.bsize, () => null),
      caps = require("./engines.cjs").capabilities();
    const row = (id, name, state, detail) => ({ id, name, state, detail });
    return {
      at: Date.now(),
      checks: [
        nas === null ? row("nas", "NAS", "off", "Not configured") : row("nas", "NAS", nas ? "ok" : "error", nas ? config.nasRoot + " is connected" : config.nasRoot + " is not reachable"),
        work === null ? row("workspace", "DataHub workspace", "off", "Not configured") : row("workspace", "DataHub workspace", work ? "ok" : "error", work ? config.workspace : "Not reachable"),
        row("index", "Search index", indexError ? "error" : scanning ? "busy" : lastScanError ? "warning" : "ok", indexError ? "The index is damaged. Rebuild it in DataHub settings." : scanning ? "Scanning " + scanning.root : lastScanError || "Ready"),
        row("disk", "Temporary space", free === null ? "warning" : free < 2 * 1024 ** 3 ? "warning" : "ok", free === null ? "Could not be measured" : (free / 1024 ** 3).toFixed(1) + " GB free in " + temp),
        row("jobs", "Background jobs", jobs.busy() ? "busy" : "ok", jobs.busy() ? jobs.list.filter((j) => jobs.active(j)).length + " active" : "Idle"),
        row("audit", "Audit log", audit.sharedError ? "warning" : "ok", audit.sharedError ? "The NAS copy could not be written (" + audit.sharedError + ")" : "Recording"),
        row("soffice", "Office conversion", caps.soffice ? "ok" : "off", caps.libreoffice ? "LibreOffice is available" : caps.msoffice ? "Microsoft Office is available" : "Install Microsoft Office or LibreOffice to convert Office files."),
        row("ffmpeg", "FFmpeg", caps.ffmpeg ? "ok" : "off", caps.ffmpeg ? "Audio and video available" : "Not installed. Audio and video compression is unavailable."),
      ],
    };
  }
  /** Optional schedule set by an administrator. Off by default; the NAS is never scanned just because the app opened. */
  async function autoScan() {
    if (!config.autoScanHours || !config.nasRoot || scanning) return;
    const last = await ask("lastScan").catch(() => Date.now());
    if (Date.now() - last > config.autoScanHours * 3600000 && !scanning && (await reachable(config.nasRoot))) scan(config.nasRoot).catch(() => {});
  }
  async function closeView() {
    const p = view;
    view = null;
    if (!p) return;
    await new Promise((ok) => { p.once("exit", ok); p.disconnect?.(); setTimeout(() => p.kill("SIGKILL"), 2000).unref(); });
  }
  /** Receive messages while another application is open. */
  function listen() {
    if (config.workspace && access.can(who.role, "connect")) connect.open();
    if (access.can(who.role, "whatsapp")) whatsapp.listen();
    // Scheduled lectures start from here, whichever page is open.
    if (access.can(who.role, "lectureflow")) lectureflow.listen();
    // Live sync projects keep watching their folders while other pages are open or the window is minimised.
    if (access.can(who.role, "sync")) sync.listen();
  }
  /**
   * Connect works over the office network. If only the internet is down, an employee the server confirmed within the last
   * hour may continue there. A refusal by the server always ends the session, and no other operation uses this.
   */
  const GRACE = 60 * 60000;
  let confirmed = null;
  async function current(op) {
    try {
      const u = await identity();
      confirmed = { u, at: Date.now() };
      return u;
    } catch (e) {
      if (e.code === "OFFLINE" && op.startsWith("connect.") && confirmed && Date.now() - confirmed.at < GRACE) return confirmed.u;
      if (e.code !== "OFFLINE") (confirmed = null), whatsapp.close(), lectureflow.close(); // The server refused this account, so an outage must not reopen it.
      if (!confirmed || Date.now() - confirmed.at >= GRACE) connect.stop();
      throw e;
    }
  }
  setInterval(() => connect.running() && current("connect.state").catch(() => {}), 5 * 60000).unref();
  let lastUser = "";
  return {
    jobs, audit, access, ops: Object.keys(ops),
    async call(op, args = {}) {
      if (typeof op !== "string" || !Object.hasOwn(ops, op)) throw fail("Unknown operation.", "UNKNOWN_OPERATION");
      if (!V.isPlainObject(args)) throw fail("Invalid request.", "INVALID_REQUEST");
      who = await current(op);
      if (lastUser && lastUser !== who.id) this.reset();
      lastUser = who.id;
      const [need, fn] = ops[op];
      if (op !== "bootstrap" && op !== "health") await access.fresh();
      if (need === "@admin" && who.role !== "SUPER_ADMIN") throw new AccessError("Administrator access required.", "PERMISSION_REQUIRED");
      try {
        if (need && need !== "@admin") access.assertCan(who.role, need);
        return await fn(args);
      } catch (e) {
        if (e instanceof AccessError) audit.write({ app: "datahub", action: "Access refused: " + op, result: "failed", errorCode: e.code });
        if (FRIENDLY[e.code]) throw fail(FRIENDLY[e.code], e.code);
        throw e;
      }
    },
    busy: () => jobs.busy() || whatsapp.busy() || vox.studio.busy() || vox.recording(),
    /** The voice typing bar may use the microphone. */
    mic: (wc) => !!ui.voice?.mic(wc),
    voice: () => vox.tray(),
    /** Messages or lectures are planned, so the application should stay open. */
    planned: () => whatsapp.planned() || lectureflow.planned(),
    /** The running lecture, for the close dialog and the notification area. */
    lecture: { live: () => lectureflow.live(), stop: () => lectureflow.stop(), resume: () => lectureflow.resume(), open: () => emit("lectureflow-open", { tab: "live" }) },
    reset() {
      jobs.clear();
      require("../results.cjs").reset();
      connect.stop();
      whatsapp.close();
      lectureflow.close();
      ui.exam?.close();
      vox.reset();
      data.reset();
      sync.reset();
      confirmed = null;
      access.reset();
      output = home();
      if (scanning) scanning.stop = true;
      indexer?.kill("SIGKILL");
      closeView();
      lastUser = "";
    },
  };
}
module.exports = { createService, APPS };
