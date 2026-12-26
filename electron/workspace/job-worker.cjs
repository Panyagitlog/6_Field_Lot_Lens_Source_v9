"use strict";
// One process per job. The UI never blocks, a job can be stopped, and memory is returned when it ends.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { commit } = require("./commit.cjs");
const { clean } = require("../modules/common.cjs");
let stopped = false,
  job;
const port = { postMessage: (m) => process.connected && process.send(m) };
process.on("message", (m) => {
  if (m.stop) {
    stopped = true;
    require("./engines.cjs").killAll();
  }
  if (m.job && !job) {
    job = m.job;
    ctx.stageDir = job.stage;
    main();
  }
});
process.on("disconnect", () => {
  require("./engines.cjs").killAll();
  process.exit(0); // The job is finished or the desktop closed.
});
const outputs = [];
const ctx = {
  stageDir: "",
  stopped: () => stopped,
  progress: (p) => port.postMessage({ progress: p }),
  stage: (stage) => port.postMessage({ progress: { stage } }),
  log: (text, level = "info") => port.postMessage({ log: { text, level } }),
  async emit(name, ext, source, dir = job.output) {
    const dest = await commit(dir, name, ext, source);
    outputs.push(dest);
    return dest;
  },
};
const mb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : Math.max(0.1, n / 1024).toFixed(1) + " KB");
async function compress({ files, options: o }) {
  const { compressFile, archive } = require("./compress.cjs");
  if (o.mode === "archive") {
    ctx.progress({ done: 0, total: 1, file: files.length + " items", stage: "Packing and verifying" });
    const a = await archive(files, o.format, ctx.stageDir, clean(o.name || "Archive", 100));
    if (a.checks.some((c) => !c.ok)) throw Object.assign(Error("The archive failed its extraction check and was not saved."), { code: "INTEGRITY_FAILED" });
    const dest = await ctx.emit(o.name || "Archive", a.ext, a.file);
    let before = 0;
    const size = async (f) => {
      const st = await fsp.lstat(f);
      if (st.isDirectory()) for (const n of await fsp.readdir(f)) await size(path.join(f, n));
      else if (st.isFile()) before += st.size;
    };
    for (const f of files) await size(f);
    return { summary: "Archive created, " + mb(before) + " to " + mb(a.size), items: [{ name: path.basename(dest), before, after: a.size, status: "optimised", method: a.method, checks: a.checks, lossy: false, out: dest, note: "Verified lossless.", ms: 0, kind: o.format }], before, after: a.size };
  }
  const items = [];
  let budgets = null;
  const each = async (f, i, opts, phase = "") => {
    ctx.progress({ done: i, total: files.length, file: path.basename(f), stage: phase });
    try {
      return await compressFile(f, opts, ctx);
    } catch (e) {
      if (stopped || e.code === "CANCELLED") return { file: f, name: path.basename(f), before: 0, after: 0, status: "cancelled", checks: [], note: "Cancelled" };
      ctx.log(path.basename(f) + ": " + e.message, "error");
      const st = await fsp.stat(f).catch(() => ({ size: 0 }));
      return { file: f, name: path.basename(f), before: st.size, after: st.size, status: "failed", note: e.message, code: e.code, checks: [] };
    }
  };
  if (o.mode === "target" && o.scope === "combined") {
    // First find the lossless floor of every file, then share the remaining budget in proportion.
    const first = [];
    for (const [i, f] of files.entries()) if (!stopped) first.push(await each(f, i, { mode: "lossless" }, "Measuring lossless size"));
    const sum = first.reduce((n, r) => n + r.after, 0);
    if (sum <= o.target || !o.approveLossy) {
      for (const r of first) {
        if (["optimised", "no-gain"].includes(r.status)) r.status = sum <= o.target ? "target-met" : "target-missed";
        items.push(r);
      }
      if (sum > o.target) ctx.log("The combined lossless size is " + mb(sum) + ". The target needs a quality reduction.", "warning");
    } else budgets = first.map((r) => Math.floor((r.after * o.target) / sum));
  }
  if (!items.length)
    for (const [i, f] of files.entries()) {
      if (stopped) break;
      items.push(await each(f, i, budgets ? { ...o, target: budgets[i] } : o));
    }
  for (const [i, r] of items.entries()) {
    if (r.output) {
      try {
        r.out = await ctx.emit(path.parse(r.name).name + "_compressed", r.ext, r.output.bytes || r.output.file);
      } catch (e) {
        Object.assign(r, { status: "failed", note: e.message, after: r.before });
      }
      if (r.output.file) await fsp.rm(r.output.file, { force: true });
      delete r.output;
    }
    ctx.log(r.name + ": " + (r.out ? mb(r.before) + " to " + mb(r.after) : r.note), r.status === "failed" ? "error" : r.out ? "success" : "info");
    ctx.progress({ done: i + 1, total: items.length, file: r.name });
  }
  const before = items.reduce((n, r) => n + r.before, 0),
    after = items.reduce((n, r) => n + r.after, 0),
    made = items.filter((r) => r.out).length;
  return { items, before, after, summary: made ? made + " of " + items.length + " made smaller, " + mb(before) + " to " + mb(after) : "No file could be made smaller safely" };
}
function handler(id) {
  const o = id.startsWith("img-") ? require("./imageops.cjs").ops : require("./pdfops.cjs").ops;
  if (!Object.hasOwn(o, id)) throw Error("Unknown tool.");
  return o[id];
}
/** Run steps in order. Each step reads the files produced by the previous one. State is saved after each step. */
async function workflow({ files, steps, state }) {
  const { byId } = require("./tools.cjs");
  let current = state?.files || files;
  const history = state?.history || [];
  for (let i = state?.next || 0; i < steps.length; i++) {
    const s = steps[i],
      last = i === steps.length - 1,
      dir = last ? job.output : path.join(job.keep, "step-" + (i + 1));
    ctx.log("Step " + (i + 1) + " of " + steps.length + ": " + s.title);
    if (stopped) break;
    const accept = byId.get(s.tool)?.accept || ["*"];
    let input = current.filter((f) => accept.includes("*") || accept.includes(path.extname(f).slice(1).toLowerCase()));
    // Conditions send only matching files through the step. The rest continue unchanged.
    if (s.when === "larger") input = input.filter((f) => fs.statSync(f).size > s.limit * 1024);
    if (s.when === "name") input = input.filter((f) => path.basename(f).toLowerCase().includes(s.match.toLowerCase()));
    const rest = current.filter((f) => !input.includes(f));
    const start = outputs.length;
    let summary = "No matching files. Step skipped.";
    if (input.length) {
      if (!last) await fsp.rm(dir, { recursive: true, force: true });
      if (s.tool === "compress") {
        const saved = job.output;
        job.output = dir;
        const r = await compress({ files: input, options: { mode: "lossless" } });
        job.output = saved;
        rest.push(...r.items.filter((x) => !x.out).map((x) => x.file));
        summary = r.items.filter((x) => x.out).length + " of " + input.length + " files made smaller";
      } else {
        const sub = { ...ctx, emit: (n, e, b) => ctx.emit(n, e, b, dir) };
        // A single failed file is reported as a row, the same as in a batch.
        const r = await handler(s.tool)({ files: input, p: s.params, ctx: sub }).catch((e) => ({ summary: e.message, rows: input.map((f) => [path.basename(f), "Failed", e.message]) }));
        summary = r.summary;
        const failed = (r.rows || []).filter((x) => x[1] === "Failed");
        if (failed.length && s.onError !== "continue") throw Object.assign(Error("Step " + (i + 1) + " failed for " + failed.length + " files: " + failed[0][2]), { state: { files: current, next: i, history } });
        if (failed.length) rest.push(...input.filter((f) => failed.some((x) => x[0] === path.basename(f))));
      }
    }
    if (stopped) break;
    const made = outputs.slice(start);
    history.push([i + 1, s.title, input.length, made.length, summary]);
    current = [...made, ...rest];
    if (last) for (const f of rest) await ctx.emit(path.parse(f).name, path.extname(f), f);
    port.postMessage({ checkpoint: { files: current, next: i + 1, history } });
    ctx.progress({ done: i + 1, total: steps.length, file: s.title });
  }
  return { summary: stopped ? "Stopped. You can resume from the last completed step." : steps.length + " steps completed", headers: ["Step", "Tool", "Files in", "Files out", "Result"], rows: history };
}
/** Resolves once the message has left this process. Closing the channel earlier can lose it on Windows. */
const deliver = (m) => new Promise((resolve) => (process.connected ? process.send(m, () => resolve()) : resolve()));
async function main() {
  try {
    let result;
    if (job.type === "compress") result = await compress(job);
    else if (job.type === "workflow") result = await workflow(job);
    else result = await handler(job.tool)({ files: job.files, p: job.params, ctx });
    result = { ...result, outputs: job.type === "workflow" ? outputs.filter((f) => path.dirname(f) === job.output) : outputs, stopped };
    await deliver({ result });
  } catch (e) {
    await deliver({ error: { message: e.message || String(e), code: e.code || "ERROR", state: e.state }, outputs });
  }
  await require("./engines.cjs").closeOcr().catch(() => {});
  process.disconnect?.();
}
