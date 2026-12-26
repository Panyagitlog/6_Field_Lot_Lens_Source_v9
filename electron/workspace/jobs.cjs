"use strict";
// Background job queue. Heavy work runs in child processes; at most `slots` run together, the rest wait in order.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { runJob } = require("./child.cjs");
const PREFIX = "lotlens-job-";
class Jobs {
  constructor({ emit, finished, temp, slots }) {
    this.emit = emit;
    this.finished = finished || (() => {});
    this.temp = temp || (() => os.tmpdir());
    this.slots = slots || Math.max(1, Math.min(3, Math.floor(os.cpus().length / 3)));
    this.list = [];
    this.timers = new Map();
  }
  /** Remove folders that a previous crash left behind. */
  sweep(age = 86400000) {
    let n = 0;
    try {
      for (const f of fs.readdirSync(this.temp())) {
        const p = path.join(this.temp(), f);
        if (f.startsWith(PREFIX) && Date.now() - fs.lstatSync(p).mtimeMs > age) fs.rmSync(p, { recursive: true, force: true }), n++;
      }
    } catch {
      /* The temporary folder is not reachable now. */
    }
    return n;
  }
  view(j, full = false) {
    const { id, app, title, status, created, started, ended, progress, error, code, count, outputs, owner, resumable, retryable, transcripts } = j;
    const r = j.result && { ...j.result, rows: j.result.rows?.slice(0, full ? 5000 : 0), items: j.result.items?.slice(0, full ? 5000 : 0) };
    return { id, app, title, status, created, started, ended, progress, error, code, count, ...(transcripts ? { transcripts } : {}), outputs: (outputs || []).slice(0, full ? 5000 : 1), made: outputs?.length || 0, owner, resumable: !!resumable, retryable: !!retryable, ...(full ? { log: j.log, result: r } : { summary: j.result?.summary || "" }) };
  }
  push(j, now) {
    if (!now && this.timers.has(j.id)) return;
    clearTimeout(this.timers.get(j.id));
    const go = () => {
      this.timers.delete(j.id);
      this.emit("job", this.view(j));
    };
    now ? go() : this.timers.set(j.id, setTimeout(go, 120));
  }
  /** spec: {app, title, count, data} for a child process, or {run(ctx)} for coordinated file operations. */
  add(spec) {
    const j = { id: crypto.randomUUID(), status: "queued", created: Date.now(), progress: { stage: "Waiting" }, log: [], outputs: [], retryable: true, ...spec };
    this.list.unshift(j);
    for (const old of this.list.slice(60).filter((x) => !this.active(x))) this.remove(old.id);
    this.push(j, true);
    this.next();
    return this.view(j);
  }
  active(j) {
    return ["queued", "running", "stopping"].includes(j.status);
  }
  busy() {
    return this.list.some((j) => this.active(j));
  }
  next() {
    while (this.list.filter((j) => j.status === "running" || j.status === "stopping").length < this.slots) {
      const j = this.list.findLast((x) => x.status === "queued");
      if (!j) return;
      this.start(j);
    }
  }
  log(j, text, level = "info") {
    j.log.push({ at: Date.now(), text: String(text).slice(0, 400), level });
    if (j.log.length > 1500) j.log.splice(0, 500);
  }
  async start(j) {
    Object.assign(j, { status: "running", started: Date.now(), error: "", code: "" });
    this.push(j, true);
    let stage;
    try {
      const note = (m) => {
        if (m.progress) j.progress = { ...j.progress, ...m.progress };
        if (m.log) this.log(j, m.log.text, m.log.level);
        if (m.checkpoint) j.state = m.checkpoint;
        this.push(j);
      };
      let result;
      if (j.run) {
        result = await j.run({ stopped: () => j.status === "stopping", progress: (p) => note({ progress: p }), log: (text, level) => note({ log: { text, level } }), stop: (fn) => (j.stop = fn) });
      } else {
        fs.mkdirSync(this.temp(), { recursive: true });
        stage = fs.mkdtempSync(path.join(this.temp(), PREFIX));
        // A workflow keeps its folder after a failure, so it can continue from the last finished step.
        if (j.data.type === "workflow") j.keep ??= stage;
        const p = runJob({ ...j.data, stage, keep: j.keep || stage, state: j.state }, note);
        j.stop = () => p.stop();
        j.kill = () => p.kill();
        result = await p.promise;
      }
      j.result = result;
      j.outputs = result.outputs || [];
      j.status = result.stopped || j.status === "stopping" ? "cancelled" : "done";
    } catch (e) {
      if (e.state) j.state = e.state;
      j.outputs = e.outputs || j.outputs;
      j.status = j.status === "stopping" || e.code === "CANCELLED" ? "cancelled" : "failed";
      j.error = j.status === "failed" ? e.message : "";
      j.code = e.code || "ERROR";
      this.log(j, e.message, j.status === "failed" ? "error" : "warning");
    }
    j.ended = Date.now();
    j.stop = j.kill = null;
    j.resumable = j.data?.type === "workflow" && j.status !== "done" && !!j.state;
    if (stage && stage !== (j.resumable ? j.keep : null)) fs.rmSync(stage, { recursive: true, force: true });
    if (!j.resumable && j.keep) fs.rmSync(j.keep, { recursive: true, force: true }), (j.keep = null);
    this.push(j, true);
    this.finished(j);
    this.next();
  }
  get(id) {
    const j = this.list.find((x) => x.id === id);
    if (!j) throw Object.assign(Error("This job is no longer in the list."), { code: "JOB_UNKNOWN" });
    return j;
  }
  cancel(id) {
    const j = this.get(id);
    if (j.status === "queued") Object.assign(j, { status: "cancelled", ended: Date.now() });
    else if (j.status === "running") {
      j.status = "stopping";
      j.progress = { ...j.progress, stage: "Stopping after the current step" };
      j.stop?.();
    }
    this.push(j, true);
  }
  retry(id, resume = false) {
    const j = this.get(id);
    if (this.active(j)) throw Error("This job is still running.");
    if (!j.retryable) throw Error("Start this action again from its screen.");
    if (!resume) {
      j.state = null;
      if (j.keep) fs.rmSync(j.keep, { recursive: true, force: true }), (j.keep = null);
    }
    Object.assign(j, { status: "queued", result: null, outputs: [], log: resume ? j.log : [], progress: { stage: "Waiting" }, ended: 0, resumable: false });
    this.push(j, true);
    this.next();
  }
  remove(id) {
    const j = this.get(id);
    if (this.active(j)) throw Error("Stop the job first.");
    if (j.keep) fs.rmSync(j.keep, { recursive: true, force: true });
    this.list = this.list.filter((x) => x !== j);
    this.emit("job-removed", { id });
  }
  stopAll() {
    for (const j of this.list) {
      if (j.status === "queued") j.status = "cancelled";
      if (j.status === "running") j.status = "stopping";
      j.kill ? j.kill() : j.stop?.();
    }
  }
  clear() {
    this.stopAll();
    for (const j of this.list) if (j.keep && !j.kill) fs.rmSync(j.keep, { recursive: true, force: true });
    this.list = [];
  }
}
module.exports = { Jobs };
