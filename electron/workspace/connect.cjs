"use strict";
// DataHub Connect operations for the desktop. Paths, permissions and audit records are handled here; the engine runs
// in its own process and never sees a request that this file did not check.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const V = require("../validators.cjs");
const { start } = require("./child.cjs");
const { inside } = require("./access.cjs");
const { commit } = require("./commit.cjs");
const { clean } = require("../modules/common.cjs");
const results = require("../results.cjs");
const fail = (message, code) => Object.assign(Error(message), { code });
const CONVERSATION = /^(team|announcements|[0-9a-f-]{36})$/,
  UUID = /^[0-9a-f-]{36}$/;
const MEDIA = ["webm", "mp4", "m4a", "mp3", "wav", "ogg", "opus"];
const REPORTS = { tasks: "Tasks", files: "File sharing", acknowledgements: "Announcement acknowledgements", devices: "Employee devices", removals: "File removals", alerts: "Security observations", storage: "Storage history", activity: "Activity" };

function createConnect({ dir, access, audit, jobs, ui, protect, emit, config, who, vault, grant, output }) {
  const home = path.join(dir, "connect"),
    cache = path.join(home, "files"),
    out = path.join(home, "outgoing");
  let proc = null,
    seq = 0;
  const secret = (name, make) => {
    const f = path.join(home, name);
    try {
      return protect.open(fs.readFileSync(f));
    } catch {
      const v = make();
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(f, protect.seal(v), { mode: 0o600 });
      return v;
    }
  };
  function device() {
    const f = path.join(home, "device");
    try {
      return fs.readFileSync(f, "utf8");
    } catch {
      const v = crypto.randomUUID();
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(f, v, { mode: 0o600 });
      return v;
    }
  }
  function open() {
    if (proc) return proc;
    const c = config(),
      w = who();
    if (!c.workspace) throw fail("The DataHub workspace is not configured. Ask an administrator to set it.", "WORKSPACE_MISSING");
    const p = start("connect-worker.cjs", { memory: 1024 }),
      wait = new Map();
    p.on("message", (m) => {
      if (m.event) return event(m.event, m.data);
      const x = wait.get(m.id);
      wait.delete(m.id);
      if (x) m.error ? x[1](fail(m.error.message, m.error.code)) : x[0](m.result);
    });
    const gone = () => {
      if (proc === p) proc = null;
      for (const [, no] of wait.values()) no(fail("DataHub Connect is restarting. Try again.", "ENGINE_CRASH"));
      wait.clear();
    };
    p.on("exit", gone);
    p.on("error", gone);
    // Without Windows protection for the key, messages are kept in memory only.
    const key = protect ? Buffer.from(secret("key", () => crypto.randomBytes(32).toString("hex")), "hex") : null;
    const db = path.join(home, crypto.createHash("sha256").update(w.id + "|" + path.resolve(c.workspace)).digest("hex").slice(0, 24) + ".db"),
      first = !fs.existsSync(db);
    p.send({ setup: { root: path.join(c.workspace, "Connect"), db, key, deviceKey: device(), cache, me: { id: w.id, name: w.name, role: w.role, code: w.code || "", device: w.device, ip: w.ip || "", version: w.version || "" }, limits: { fileBytes: c.connect.fileMB * 1048576 } } });
    p.ask = (op, args) => new Promise((ok, no) => { const id = ++seq; wait.set(id, [ok, no]); p.send({ id, op, args }, (e) => { if (e) wait.delete(id), no(fail("DataHub Connect is restarting. Try again.", "ENGINE_CRASH")); }); });
    // The first start may create the workspace folder on a connected NAS. Later a missing folder means a disconnected NAS.
    if (first) vault().then(() => p.ask("sync")).catch(() => {});
    return (proc = p);
  }
  const ask = (op, args = {}) => open().ask(op, args);
  const working = new Map(); // job id -> job context
  function event(type, data) {
    if (type === "progress") return working.get(data.job)?.progress(data);
    if (type === "notice") {
      if (!data.quiet && data.desktop) ui.notify?.({ title: data.kind === "announcement" ? "Announcement" : data.from + (data.name ? " in " + data.name : ""), body: data.preview ? data.text : { message: "New message", mention: "You were mentioned", file: "Shared a file", announcement: "New announcement", task: "Task update", review: "Document review requested", decision: "Review decision", due: "Task due soon" }[data.kind], silent: !data.sound, open: () => emit("connect-open", { conv: data.conv, id: data.id, kind: data.kind }) });
    }
    emit("connect-" + type, data);
  }
  function stop() {
    const p = proc;
    proc = null;
    if (!p) return;
    if (p.connected) p.send({ stop: true }, () => {});
    const t = setTimeout(() => p.kill("SIGKILL"), 5000);
    p.once("exit", () => clearTimeout(t));
    // Opened files are temporary copies. Another employee on this computer must not find them.
    for (const d of [cache, out]) fsp.rm(d, { recursive: true, force: true }).catch(() => {});
  }
  const log = (action, o = {}) => audit.write({ app: "connect", action, result: "success", ...o });
  const conv = (v) => { if (!CONVERSATION.test(v || "")) throw fail("Choose a conversation.", "INVALID_REQUEST"); return v; },
    uuid = (v) => { if (!UUID.test(v || "")) throw fail("Invalid item.", "INVALID_REQUEST"); return v; },
    opt = (v, max) => V.str(v ?? "", "text", { max }),
    names = (v) => V.arr(v || [], "employees", 500).map((x) => V.str(x, "employee", { max: 100, allowEmpty: false }));
  const place = async (id) => (await ask("state")).conversations.find((c) => c.id === id)?.name || "";
  async function tried(action, o, fn) {
    try {
      return await fn();
    } catch (e) {
      audit.write({ app: "connect", action, result: e.code === "CANCELLED" ? "cancelled" : "failed", errorCode: e.code, ...o });
      throw e;
    }
  }
  const onNas = (p) => { const c = config(); return !!c.nasRoot && access.hits(c.nasRoot, access.forms(p)); };
  /** Turn authorised paths into attachments. Folders become one verified ZIP. A reference needs a file on the NAS. */
  async function attach(paths, mode, versionOf) {
    const list = V.arr(paths, "files", 50).map((p) => access.assertRead(V.absPath(p, "path"))),
      files = [];
    if (!list.length) throw fail("Choose at least one file.", "INPUT");
    if (versionOf && list.length > 1) throw fail("Choose one file as the new version.", "INPUT");
    for (const p of list) {
      let src = p, name = path.basename(p), stage = "";
      await tried("Share file", { file: p }, async () => {
        const folder = (await fsp.stat(p)).isDirectory();
        try {
          if (folder) {
            stage = path.join(out, crypto.randomUUID());
            ({ path: src, name } = await ask("pack", { paths: [p], name: clean(path.basename(p), 100), stage }));
          }
          const ref = mode === "ref" && !folder && onNas(p);
          files.push(await ask("attach", { path: src, name, mode: ref ? "ref" : "copy", ...(versionOf ? { versionOf } : {}) }));
        } finally {
          if (stage) await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
        }
      });
    }
    return files;
  }
  /** A verified local copy of a shared file, which every preview and application may then read. */
  async function local({ message, file }) {
    const f = await ask("find", { message: uuid(message), file: uuid(file) });
    if (f.mode === "ref") access.assertRead(f.path); // The sender's path must also be allowed for this employee.
    const p = await tried("Open shared file", { file: f.name }, () => ask("fetch", { message, file }));
    access.grantFile(p);
    grant();
    return { path: p, name: f.name, size: f.size, ext: path.extname(p).slice(1).toLowerCase(), folder: false };
  }
  const job = (title, op, args, finish) => jobs.add({ app: "connect", title, owner: who().id, run: async (ctx) => {
    const id = crypto.randomUUID();
    working.set(id, ctx);
    ctx.stop(() => proc?.ask("stopJob", { job: id }).catch(() => {}));
    try {
      return finish(await ask(op, { ...args, job: id }));
    } finally {
      working.delete(id);
    }
  } });
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");
  async function activity(q = {}) {
    const c = config(),
      query = { q: opt(q.q, 200), app: opt(q.app, 40), result: opt(q.result, 20), from: day(q.from), to: day(q.to) };
    const root = path.join(c.workspace, "Reports", "Audit");
    const r = await ask("activity", { dir: root, query, limit: q.limit ? V.intRange(q.limit, "limit", 1, 20000) : 1000 });
    return { ...r, rows: r.rows.filter((x) => (!q.employee || x.employeeId === q.employee) && (!q.device || x.device === q.device) && (!q.ip || x.ip === q.ip)), on: c.sharedAudit };
  }
  /** Rules over recorded evidence. A result is an observation to check, not proof of misuse. */
  async function alerts() {
    const c = config(),
      since = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10),
      r = await activity({ from: since, limit: 20000 }),
      found = [];
    const bulk = (rule, limit, test, words) => {
      const by = new Map();
      for (const x of r.rows.filter(test)) { const k = x.employeeId + "|" + x.at.slice(0, 13); by.set(k, [...(by.get(k) || []), x]); }
      for (const list of by.values()) if (list.length >= limit) found.push({ rule, at: list[0].at, employee: list[0].employee || list[0].employeeId, device: list[0].device, detail: list.length + " " + words + " within one hour (limit " + limit + ")" });
    };
    bulk("Many removals", c.connect.removals, (x) => x.action === "Remove file" && x.result === "success", "files removed");
    bulk("Many moves or renames", c.connect.changes, (x) => ["Move file", "Rename file", "Replace file"].includes(x.action), "files changed");
    bulk("Repeated refused actions", c.connect.refused, (x) => ["RESTRICTED", "NOT_AUTHORISED", "NAS_READ_ONLY", "PERMISSION_REQUIRED", "OUTSIDE_WORKSPACE"].includes(x.errorCode), "actions refused");
    for (const x of r.rows) {
      const t = { BACKUP_MISMATCH: "Backup failed", INTEGRITY_FAILED: "File failed its integrity check", FILE_BLOCKED: "Program or script was blocked", LINK_REFUSED: "Link or junction was refused" }[x.errorCode];
      if (t) found.push({ rule: t, at: x.at, employee: x.employee || x.employeeId, device: x.device, detail: x.action + (x.file ? ": " + path.basename(x.file) : "") });
    }
    for (const b of r.broken) found.push({ rule: "Audit record changed", at: new Date().toISOString(), employee: "", device: b.computer, detail: "The integrity chain is broken in " + b.where });
    return { on: r.on, computers: r.computers, list: found.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 500) };
  }
  const removals = async () => (await (await vault()).operations({ limit: 5000 })).filter((o) => o.action === "remove").map((o) => ({ id: o.id, at: o.startedAt, employee: o.employee, employeeId: o.employeeId, device: o.device, ip: o.ip || "", name: o.name, folder: path.dirname(o.target), size: o.size || 0, hash: o.originalHash || "", backup: o.backup || "", status: o.status }));
  const time = (t) => (t ? new Date(t).toLocaleString("en-IN") : "");
  async function rows(kind, q) {
    const from = day(q.from) ? Date.parse(q.from + "T00:00:00") : 0,
      to = day(q.to) ? Date.parse(q.to + "T23:59:59") : Infinity,
      ok = (t) => { const x = typeof t === "number" ? t : Date.parse(t); return x >= from && x <= to; };
    if (kind === "tasks") return ["DataHub Connect events", ["Title", "Type", "Conversation", "Assigned to", "Created by", "Created", "Priority", "Due", "Status", "Completed", "Decision", "Description"], (await ask("tasks")).filter((t) => ok(t.at)).map((t) => [t.title, t.kind, t.place, t.assignee.name, t.by, time(t.at), t.priority, t.due, t.status, time(t.done), t.decisions.at(-1)?.decision || "", t.desc])];
    if (kind === "files") return ["DataHub Connect events", ["File", "Size (bytes)", "Shared by", "Conversation", "Date", "Type", "SHA-256", "Versions"], (await ask("files")).filter((f) => ok(f.at)).map((f) => [f.name, f.size, f.by, f.place, time(f.at), f.mode === "ref" ? "Reference to NAS file" : "Verified copy", f.sha, f.versions])];
    if (kind === "acknowledgements") {
      const s = await ask("state"), out = [];
      for (const c of s.conversations.filter((x) => x.kind === "announce")) {
        let before;
        for (;;) {
          const p = await ask("messages", { conv: c.id, before, limit: 200 });
          for (const m of p.messages.filter((x) => x.state !== "queued" && !x.removed && ok(x.at))) for (const e of s.people) if (e.id !== m.user) out.push([m.title || m.text.slice(0, 80), m.name, time(m.at), e.name, time(m.acks.find((a) => a.user === e.id)?.at) || "Not acknowledged"]);
          if (!p.more || out.length > 50000) break;
          before = { lam: p.messages[0].lam, id: p.messages[0].id };
        }
      }
      return ["DataHub Connect events. Lists employees who have opened Connect at least once.", ["Announcement", "Published by", "Published", "Employee", "Acknowledged"], out];
    }
    if (kind === "devices") return ["Reported by each computer", ["Employee", "Computer", "IP address", "Version", "Last seen", "Status"], (await ask("health")).devices.map((d) => [d.name, d.device, d.ip, d.version, time(d.at), d.state])];
    if (kind === "storage") return ["Measured by this computer when the health page was opened", ["Date", "Used (bytes)"], (await ask("health")).growth.map((g) => [g.day, g.used])];
    if (kind === "removals") return ["DataHub operation journal. Deletions made in File Explorer are not included.", ["Operation ID", "Date", "Employee", "Employee ID", "Computer", "IP address", "File", "Folder", "Size (bytes)", "SHA-256", "Backup", "Status"], (await removals()).filter((x) => ok(x.at)).map((x) => [x.id, time(x.at), x.employee, x.employeeId, x.device, x.ip, x.name, x.folder, x.size, x.hash, x.backup, x.status])];
    if (kind === "alerts") return ["Rules over audit records of the last 7 days. Observations, not confirmed incidents.", ["Date", "Rule", "Employee", "Computer", "Detail"], (await alerts()).list.map((a) => [time(a.at), a.rule, a.employee, a.device, a.detail])];
    return ["Audit records that computers wrote to the workspace. Reported by the client.", ["Date", "Employee", "Employee ID", "Computer", "IP address", "Application", "Action", "Result", "Error", "File", "Operation ID", "Details"], (await activity({ ...q, limit: 20000 })).rows.map((r) => [time(r.at), r.employee, r.employeeId, r.device, r.ip, r.app, r.action, r.result, r.errorCode, r.file, r.operationId, r.note])];
  }
  async function report({ kind, format = "xlsx", ...q }) {
    V.oneOf(kind, "report", Object.keys(REPORTS));
    V.oneOf(format, "format", ["xlsx", "csv", "pdf"]);
    if (["removals", "alerts", "activity", "devices", "storage"].includes(kind)) access.assertCan(who().role, "audit");
    const [source, head, list] = await rows(kind, q),
      title = REPORTS[kind] + " report",
      about = [["Report", title], ["Created", time(Date.now())], ["Created by", who().name], ["Period", (day(q.from) || "Start") + " to " + (day(q.to) || "today")], ["Rows", list.length], ["Evidence source", source]];
    const cell = (v) => { const s = String(v ?? ""); return '"' + (/^[=+\-@\t]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; },
      safe = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    let bytes;
    if (format === "csv") bytes = Buffer.from("\ufeff" + [...about, [], head, ...list].map((r) => r.map(cell).join(",")).join("\r\n"), "utf8");
    else if (format === "xlsx") bytes = await require("./pdfops.cjs").workbook([[REPORTS[kind].slice(0, 31), [head, ...list.map((r) => r.map((x) => x ?? ""))], true], ["About", about, false]]);
    else {
      if (list.length > 5000) throw fail("A PDF report is limited to 5,000 rows. Choose a shorter period or Excel.", "TOO_LARGE");
      const f = path.join(os.tmpdir(), "lotlens-report-" + crypto.randomUUID() + ".html");
      await fsp.writeFile(f, '<!doctype html><meta charset="utf-8"><style>body{font:10px "Segoe UI",Arial,sans-serif;color:#17212b}h1{font-size:18px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:4px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2f7}thead{display:table-header-group}dl{display:grid;grid-template-columns:110px 1fr;gap:2px}dd{margin:0}</style><h1>' + safe(title) + "</h1><dl>" + about.slice(1).map(([a, b]) => "<dt>" + safe(a) + "</dt><dd>" + safe(b) + "</dd>").join("") + "</dl><table><thead><tr>" + head.map((h) => "<th>" + safe(h) + "</th>").join("") + "</tr></thead>" + list.map((r) => "<tr>" + r.map((x) => "<td>" + safe(x) + "</td>").join("") + "</tr>").join("") + "</table>", "utf8");
      try {
        bytes = await ui.htmlPdf(f, { paper: "A4", landscape: true, background: true });
      } finally {
        await fsp.rm(f, { force: true });
      }
    }
    const f = await commit(output(), title + " " + new Date().toISOString().slice(0, 10), "." + format, bytes);
    log("Export report", { file: f, count: list.length, note: title });
    return f;
  }
  const ops = {
    // Computers and addresses of other employees are for people who may read the audit log.
    "connect.state": async () => { const s = await ask("state"), all = access.can(who().role, "audit"); return { ...s, people: s.people.map((p) => (all || p.id === s.me.id ? p : { ...p, devices: [] })) }; },
    "connect.messages": ({ conv: c, before, around, limit = 60 }) => ask("messages", { conv: conv(c), ...(before ? { before: { lam: V.intRange(before.lam, "position", 0, 2 ** 52), id: opt(before.id, 40) } } : {}), ...(around ? { around: uuid(around) } : {}), limit: V.intRange(limit, "limit", 1, 200) }),
    "connect.details": ({ conv: c }) => ask("details", { conv: conv(c) }),
    "connect.info": ({ id }) => ask("info", { id: uuid(id) }),
    "connect.search": ({ q, scope = "" }) => ask("search", { q: opt(q, 300), scope: V.oneOf(scope, "scope", ["", "messages", "files", "tasks"]) }),
    "connect.saved": () => ask("saved"),
    "connect.send": async (a) => {
      const files = a.paths?.length ? await attach(a.paths, a.mode, a.versionOf && uuid(a.versionOf)) : [],
        name = await place(conv(a.conv));
      const id = await tried("Send message", { note: name }, () => ask("send", { conv: a.conv, text: opt(a.text, 8000), reply: a.reply ? uuid(a.reply) : undefined, mentions: names(a.mentions), files, title: opt(a.title, 200), important: a.important === true, expires: day(a.expires), voice: a.voice === true }));
      log(a.title ? "Publish announcement" : files.length ? "Share files" : "Send message", { operationId: id, note: name, ...(files.length ? { count: files.length, file: files.map((f) => f.name).join(", ") } : {}) });
      return id;
    },
    /** Share from any application: the same files to several conversations, stored once. */
    "connect.share": async ({ paths, conversations, text, mode }) => {
      const to = V.arr(conversations, "conversations", 50).map(conv);
      if (!to.length) throw fail("Choose at least one conversation.", "INPUT");
      const files = await attach(paths, mode),
        sent = [];
      for (const c of to) {
        const id = await ask("send", { conv: c, text: opt(text, 8000), files: files.map((f) => ({ ...f, id: crypto.randomUUID() })) });
        sent.push({ conv: c, id });
        log("Share files", { operationId: id, count: files.length, file: files.map((f) => f.name).join(", "), note: await place(c) });
      }
      return sent;
    },
    "connect.forward": async ({ id, conversations, text }) => {
      const m = await ask("info", { id: uuid(id) }),
        to = V.arr(conversations, "conversations", 50).map(conv);
      if (m.removed) throw fail("This message was removed.", "NOT_FOUND");
      for (const c of to) {
        const n = await ask("send", { conv: c, text: opt(text, 2000) ? text + "\n\n" + m.text : m.text, files: m.files.map((f) => ({ ...f, id: crypto.randomUUID() })), forwarded: m.name });
        log("Forward message", { operationId: n, note: await place(c), count: m.files.length });
      }
    },
    "connect.act": async ({ id, type, text, emoji, on, file }) => {
      V.oneOf(type, "action", ["edit", "remove", "react", "pin", "ack", "comment"]);
      if (type === "remove") {
        const m = await ask("info", { id: uuid(id) });
        if (!(await ui.confirm({ message: "Remove this message?", detail: "Everyone sees that a message was removed. The original event stays in the company record.", action: "Remove message" }))) return null;
        const r = await ask("act", { id, type });
        log("Remove message", { operationId: r, note: "Message " + id + " by " + m.name, count: m.files.length });
        return r;
      }
      const r = await ask("act", { id: uuid(id), type, text: opt(text, 8000), emoji, on, file: file ? uuid(file) : undefined });
      if (r && type !== "react") log({ edit: "Edit message", pin: on ? "Pin message" : "Unpin message", ack: "Acknowledge announcement", comment: "Comment on file" }[type], { operationId: r, note: "Message " + id });
      return r;
    },
    "connect.create": async ({ name, desc, kind, members }) => { const id = await ask("create", { name: V.str(name, "Name", { max: 80, allowEmpty: false }), desc: opt(desc, 500), kind: V.oneOf(kind || "group", "type", ["group", "channel", "announce"]), members: names(members) }); log("Create conversation", { operationId: id, note: name, count: members?.length || 0 }); return id; },
    "connect.change": async (a) => {
      const patch = { conv: conv(a.conv) };
      for (const k of ["add", "remove", "admins", "demote"]) if (a[k]) patch[k] = names(a[k]);
      if (a.name !== undefined) patch.name = V.str(a.name, "Name", { max: 80, allowEmpty: false });
      if (a.desc !== undefined) patch.desc = opt(a.desc, 500);
      if (a.posting !== undefined) patch.posting = V.oneOf(a.posting, "posting", ["all", "admins"]);
      if (a.closed !== undefined) patch.closed = V.bool(a.closed, "closed");
      const note = await place(a.conv);
      if (patch.remove?.length && !(await ui.confirm({ message: patch.remove[0] === who().id ? "Leave " + note + "?" : "Remove this member from " + note + "?", detail: "The conversation is deleted from their computer the next time it connects.", action: patch.remove[0] === who().id ? "Leave group" : "Remove member" }))) return null;
      const id = await tried("Change conversation", { note }, () => ask("change", patch));
      log("Change conversation", { operationId: id, note: note + ": " + Object.keys(patch).filter((k) => k !== "conv").join(", ") });
      return id;
    },
    "connect.seen": ({ conv: c, from }) => ask("seen", { conv: conv(c), ...(from ? { from: uuid(from) } : {}) }),
    "connect.pref": ({ conv: c, mute, archive }) => ask("pref", { conv: conv(c), mute, archive }),
    "connect.save": ({ id, on }) => ask("save", { id: uuid(id), on: on === true }),
    "connect.draft": ({ conv: c, text }) => ask("draft", { conv: conv(c), text: opt(text, 8000) }),
    "connect.status": ({ status }) => ask("status", { status: V.oneOf(status, "status", ["available", "busy", "away", "dnd"]) }),
    "connect.notify": ({ desktop, preview, sound }) => ask("notify", { desktop, preview, sound }),
    "connect.retry": ({ id }) => ask("retry", { id: uuid(id) }),
    "connect.discard": ({ id }) => ask("discard", { id: uuid(id) }),
    "connect.sync": () => ask("sync"),
    "connect.tasks": () => ask("tasks"),
    "connect.task.add": async (a) => {
      let file;
      if (a.path) [file] = await attach([a.path], a.mode, a.versionOf && uuid(a.versionOf));
      else if (a.from) file = { ...(await ask("find", { message: uuid(a.from.message), file: uuid(a.from.file) })), id: crypto.randomUUID() };
      const id = await ask("addTask", { conv: conv(a.conv), title: V.str(a.title, "Title", { max: 200, allowEmpty: false }), desc: opt(a.desc, 4000), assignee: V.str(a.assignee, "Assigned employee", { max: 100, allowEmpty: false }), priority: V.oneOf(a.priority || "normal", "priority", ["low", "normal", "high", "urgent"]), start: day(a.start), due: day(a.due), kind: V.oneOf(a.kind || "task", "type", ["task", "review"]), source: a.source ? uuid(a.source) : undefined, file });
      log(a.kind === "review" ? "Request document review" : "Assign task", { operationId: id, note: a.title, ...(file ? { file: file.name } : {}) });
      return id;
    },
    "connect.task.set": async (a) => {
      const id = await ask("setTask", { id: uuid(a.id), status: a.status, assignee: a.assignee, due: a.due == null ? undefined : day(a.due), priority: a.priority, text: opt(a.text, 2000), decision: a.decision });
      log(a.decision ? "Review decision: " + a.decision : a.status ? "Task status: " + a.status : a.assignee ? "Reassign task" : a.text ? "Comment on task" : "Change task", { operationId: id, note: "Task " + a.id });
      return id;
    },
    "connect.files": () => ask("files"),
    "connect.inspect": ({ message, file }) => ask("inspect", { message: uuid(message), file: uuid(file) }),
    "connect.open": (a) => local(a),
    "connect.saveAs": async (a) => { const f = await local(a), to = await commit(output(), path.parse(f.name).name, path.extname(f.name), f.path); log("Save shared file", { file: to }); return to; },
    /** The original folder of a referenced NAS file, checked against this employee's access. */
    "connect.locate": async ({ message, file }) => { const f = await ask("find", { message: uuid(message), file: uuid(file) }); if (f.mode !== "ref") throw fail("This file is a verified copy inside Connect. Save it to choose a folder.", "INPUT"); return path.dirname(access.assertRead(f.path)); },
    "connect.cancel": ({ id }) => ask("cancel", { id: uuid(id) }),
    /** A pasted picture or a voice recording made in the application window. */
    "connect.blob": async ({ bytes, name }) => {
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 50 * 1048576) throw fail("This recording or picture is too large.", "TOO_LARGE");
      const type = bytes[0] === 0x89 && bytes[1] === 0x50 ? ".png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? ".jpg" : bytes[0] === 0x1a && bytes[1] === 0x45 ? ".webm" : "";
      if (!type) throw fail("This clipboard content is not supported.", "INPUT");
      const d = path.join(out, crypto.randomUUID()),
        f = path.join(d, clean(V.str(name, "name", { max: 100, allowEmpty: false }), 100) + type);
      await fsp.mkdir(d, { recursive: true });
      await fsp.writeFile(f, bytes, { mode: 0o600 });
      access.grantFile(f);
      grant();
      return { path: f, name: path.basename(f), size: bytes.length, ext: type.slice(1), folder: false };
    },
    /** Voice messages, audio and short videos play from memory, after the same integrity check. */
    "connect.play": async (a) => {
      const f = await local(a);
      if (!MEDIA.includes(f.ext)) throw fail("This file cannot be played here.", "INPUT");
      if (f.size > 100 * 1048576) throw fail("This file is over 100 MB. Open it in your media player.", "TOO_LARGE");
      return fsp.readFile(f.path);
    },
    "connect.link": async ({ url }) => {
      let u;
      try {
        u = new URL(V.str(url, "link", { max: 2000, allowEmpty: false }));
      } catch {
        throw fail("This link is not valid.", "INPUT");
      }
      if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) throw fail("Only web links can be opened.", "INPUT");
      if (await ui.confirm({ message: "Open this website?", detail: u.href, action: "Open website" })) await ui.link(u.href);
    },
    /** Files an application saved since this employee signed in, so they can be shared without searching for them. */
    "connect.results": async ({ app }) => {
      const found = [];
      const add = async (p, depth) => {
        if (found.length >= 500) return;
        try {
          const st = await fsp.stat(p);
          if (st.isDirectory()) {
            if (depth < 3) for (const e of await fsp.readdir(p, { withFileTypes: true })) if (!e.isSymbolicLink()) await add(path.join(p, e.name), depth + 1);
          } else if (st.mtimeMs >= results.since()) found.push({ path: p, name: path.basename(p), size: st.size, ext: path.extname(p).slice(1).toLowerCase(), at: st.mtimeMs, folder: false });
        } catch {
          /* Moved or not readable any more. */
        }
      };
      for (const p of results.places(V.str(app, "application", { max: 40, allowEmpty: false }))) if (!access.isRestricted(p)) await add(p, 0);
      for (const f of found) access.grantFile(f.path);
      grant();
      return found.sort((a, b) => b.at - a.at).slice(0, 200);
    },
    "connect.onNas": ({ paths }) => V.arr(paths, "files", 500).some((p) => onNas(V.absPath(p, "path"))),
    "connect.health": async () => {
      const [h, b] = await Promise.all([ask("health"), vault().then((v) => v.health()).then((x) => ({ backups: x.backups, bytes: x.bytes, failed: x.failed, incomplete: x.incomplete }), () => null)]);
      const all = access.can(who().role, "audit");
      return { ...h, devices: all ? h.devices : h.devices.filter((d) => d.name === who().name), backup: b, sharedAudit: config().sharedAudit, sharedError: audit.sharedError, serverAudit: false };
    },
    "connect.report": report,
    "connect.verify": () => job("Check and repair Connect storage", "verify", { repair: true }, (r) => { log("Check Connect storage", { count: r.events, note: r.missing + " missing, " + r.restored + " restored, " + r.damaged + " damaged, " + r.filesMissing.length + " files missing, " + r.filesDamaged.length + " files damaged" }); return { summary: r.events + " events and " + r.files + " files checked. " + r.restored + " restored, " + r.damaged + " damaged.", headers: ["Item", "Result"], rows: [["Missing events", r.missing], ["Restored events", r.restored], ["Damaged events", r.damaged], ...r.filesMissing.map((f) => [f, "File missing"]), ...r.filesDamaged.map((f) => [f, "File damaged"])] }; }),
    "connect.backup": async () => {
      const [d] = await ui.pick({ title: "Choose where to keep the backup", folder: true, create: true, kind: "output" });
      if (!d) return null;
      access.grantDir(d);
      access.assertWrite(d);
      if (inside(config().workspace, d)) throw fail("Choose another disk. A backup on the same NAS does not protect against losing the NAS.", "INPUT");
      return job("Back up Connect conversations", "backup", { dest: d }, (r) => { log("Back up Connect", { count: r.copied, file: r.root, note: r.failed.length + " failed" }); return { summary: r.copied + " copied and verified, " + r.same + " already current, " + r.failed.length + " failed. Contains the conversations you belong to.", headers: ["Item", "Problem"], rows: r.failed, stopped: false }; });
    },
  };
  const admin = {
    "connect.activity": async (q) => { const r = await activity(q); return { ...r, rows: r.rows.slice(0, 1000) }; },
    "connect.alerts": alerts,
    "connect.removals": removals,
  };
  return { ops: { ...Object.fromEntries(Object.entries(ops).map(([k, f]) => [k, ["connect", f]])), ...Object.fromEntries(Object.entries(admin).map(([k, f]) => [k, ["audit", f]])) }, stop, open, running: () => !!proc, sending: () => working.size > 0 };
}
module.exports = { createConnect, REPORTS };
