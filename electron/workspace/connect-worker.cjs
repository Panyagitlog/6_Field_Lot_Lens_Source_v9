"use strict";
// Runs DataHub Connect in its own process, so a slow or disconnected NAS never freezes the application.
const path = require("node:path");
const fsp = require("node:fs/promises");
const { Connect } = require("./connect-engine.cjs");
let engine,
  jobs = new Map();
const send = (m) => process.connected && process.send(m);
const E = (name) => (args) => engine[name](args);
const ops = {
  state: E("state"), messages: E("messages"), details: ({ conv }) => engine.details(conv), info: ({ id }) => engine.info(id), search: E("search"), saved: () => engine.savedMessages(),
  send: E("send"), act: E("act"), create: E("create"), change: E("change"), seen: E("seen"), pref: E("pref"), save: E("save"), draft: ({ conv, text }) => { engine.mine(conv); engine.draft(conv, text); }, status: ({ status }) => engine.setStatus(status), notify: E("setNotify"),
  retry: ({ id }) => engine.retry(id), discard: ({ id }) => engine.discard(id), sync: () => engine.sync({ full: true }),
  tasks: E("tasks"), addTask: E("addTask"), setTask: E("setTask"),
  files: E("files"), find: E("find"), inspect: E("inspect"), fetch: E("fetch"), attach: E("attach"), cancel: ({ id }) => engine.cancelMove(id),
  health: () => engine.health(),
  verify: ({ repair, job }) => engine.verify({ repair, progress: (p) => send({ event: "progress", data: { job, ...p } }) }),
  backup: ({ dest, job }) => { jobs.set(job, false); return engine.backup({ dest, progress: (p) => send({ event: "progress", data: { job, ...p } }), stopped: () => jobs.get(job) }).finally(() => jobs.delete(job)); },
  stopJob: ({ job }) => void jobs.set(job, true),
  /** Pack folders into one verified ZIP before sharing. */
  async pack({ paths, name, stage }) {
    await fsp.mkdir(stage, { recursive: true });
    const r = await require("./compress.cjs").archive(paths, "zip", stage, name);
    if (r.checks.some((c) => !c.ok)) throw Object.assign(Error("The package failed its extraction check."), { code: "INTEGRITY_FAILED" });
    return { path: r.file, name: name + r.ext };
  },
  /** Audit records that every computer writes to the workspace. */
  async activity({ dir, query, limit = 1000 }) {
    const { Audit } = require("./audit.cjs"),
      rows = [], broken = [], computers = [];
    for (const d of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!d.isDirectory()) continue;
      const a = new Audit({ dir: path.join(dir, d.name), identity: () => null }),
        v = a.verify({ restarts: true });
      computers.push(d.name);
      if (!v.ok) broken.push({ computer: d.name, where: v.bad.join(", ") });
      rows.push(...a.query({ ...query, limit }));
    }
    return { rows: rows.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit), broken, computers };
  },
};
process.on("message", async (m) => {
  if (m.setup) {
    engine = new Connect({ ...m.setup, key: m.setup.key && Buffer.from(m.setup.key), emit: (event, data) => send({ event, data }) });
    engine.start();
    return;
  }
  if (m.stop) {
    await engine?.stop().catch(() => {});
    process.disconnect?.();
    return;
  }
  try {
    if (!Object.hasOwn(ops, m.op)) throw Error("Unknown operation.");
    send({ id: m.id, result: (await ops[m.op](m.args || {})) ?? null });
  } catch (e) {
    send({ id: m.id, error: { message: e.message, code: e.code || "ERROR" } });
  }
});
process.on("disconnect", () => process.exit(0));
