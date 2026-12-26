"use strict";
// Permission-checked operations of AI Legal Agent. Reports are stored encrypted for each employee on this computer.
const fs = require("node:fs"), fsp = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const V = require("../validators.cjs");
const { commit } = require("./commit.cjs");
const { analyse, ollama, KINDS, LANGUAGES } = require("./legal-engine.cjs");
const { createLocal, MODEL } = require("./legal-local.cjs");
const { start } = require("./child.cjs");
const TYPES = ["pdf", "docx", "odt", "txt"], KEEP = 100;
const fail = (m, code = "INPUT") => Object.assign(Error(m), { code });
const BUILTIN = "builtin";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const NOTE = "Prepared by a local AI model as help for reading. It is not legal advice. Have important contracts checked by a lawyer.";
function html(r) {
  const li = (l) => "<ul>" + l.map((x) => "<li>" + esc(x.text) + (x.odd ? " <em>(contains a figure that was not found in the contract)</em>" : "") + "</li>").join("") + "</ul>";
  return "<!doctype html><meta charset=utf-8><title>" + esc(r.name) + "</title><style>@page{margin:16mm}body{font:11pt/1.5 'Segoe UI','Nirmala UI','Noto Sans','Noto Sans Devanagari',sans-serif;color:#17212b}h1{font-size:18pt;margin:0}h2{font-size:13pt;margin:18pt 0 6pt}small,.m{color:#55616d}article{border-top:1px solid #ccd5dc;padding:7pt 0;break-inside:avoid}blockquote{margin:4pt 0 0;padding-left:9pt;border-left:3px solid #9fb0bd;white-space:pre-wrap}td{padding:2pt 14pt 2pt 0}b.high{color:#b42318}b.medium{color:#8f5a00}</style>" +
    "<h1>" + esc(KINDS[r.kind].title) + "</h1><p class=m>" + esc(r.name) + "<br>" + new Date(r.at).toLocaleString("en-IN") + (r.model ? ", model " + esc(r.model) : "") + "</p><p><small>" + NOTE + "</small></p>" + (r.question ? "<h2>Question</h2><p>" + esc(r.question) + "</p>" : "") +
    (r.summary ? "<h2>" + (r.kind === "question" ? "Answer" : "Summary") + "</h2>" + li([r.summary]) : "") + (r.keyPoints.length ? "<h2>Key points</h2>" + li(r.keyPoints) : "") + (r.recommendations.length ? "<h2>Recommendations</h2>" + li(r.recommendations) : "") +
    (r.model ? "<h2>Findings with proof (" + r.findings.length + ")</h2>" + (r.findings.map((f) => "<article><b class=" + f.risk + ">" + f.risk.toUpperCase() + "</b> <b>" + esc(f.topic) + "</b> <small>page " + f.page + "</small><br>" + esc(f.explanation) + "<blockquote>" + esc(f.quote) + "</blockquote></article>").join("") || "<p>None.</p>") : "") +
    (r.read ? "<p>Fast mode read only the pages that match the question: " + r.read.join(", ") + ".</p>" : "") +
    (r.unread.length ? "<p>Not reviewed: " + r.unread.map((u) => "pages " + u.from + " to " + u.to + " (" + esc(u.agent) + ")").join(", ") + "</p>" : "") +
    (r.doubtful.length ? "<p>" + r.doubtful.length + " more findings were left out, because their quote is not in the contract.</p>" : "") +
    (r.checklist ? "<h2>Clause checklist (word search)</h2><table>" + r.checklist.map((c) => "<tr><td>" + c.name + "<td>" + (c.page ? "page " + c.page : "not found") ).join("") + "</table>" : "");
}
function createLegal({ dir, protect, access, jobs, ui, audit, emit, who, open, output }) {
  const ai = ollama(ui.test ? { port: () => Number(process.env.LOTLENS_TEST_OLLAMA) || 9 } : {});
  // The model is large, so it is not stored in the part of the Windows profile that can be copied between computers.
  let made;
  const local = () => (made ||= createLocal({ folder: path.join(ui.local || dir, "legal-ai"), fetch: ui.fetch, ...(ui.test && process.env.LOTLENS_TEST_NODE ? { worker: () => start("legal-ai-worker.cjs", { exec: process.env.LOTLENS_TEST_NODE }) } : {}), ...(ui.test && process.env.LOTLENS_TEST_MODEL ? { model: { ...MODEL, ...JSON.parse(process.env.LOTLENS_TEST_MODEL) } } : {}) }));
  // Electron for Linux refuses the large memory blocks of the engine, so the built-in AI is offered on Windows only.
  const offered = process.platform !== "linux" || !!ui.test;
  const home = () => path.join(dir, "legal", crypto.createHash("sha256").update(who().id).digest("hex").slice(0, 24));
  const uuid = (id) => { if (!/^[0-9a-f-]{36}$/.test(V.str(id, "report", { max: 36 }))) throw fail("Invalid report."); return id; };
  async function load(f) { const b = await fsp.readFile(f); return JSON.parse(protect ? protect.open(b) : b.toString("utf8")); }
  const report = (id) => load(path.join(home(), uuid(id) + ".bin")).catch(() => { throw fail("This report could not be opened. It may have been deleted.", "NOT_FOUND"); });
  async function list() {
    const names = (await fsp.readdir(home()).catch(() => [])).filter((n) => /^[0-9a-f-]{36}\.bin$/.test(n)),
      all = await Promise.all(names.map((n) => load(path.join(home(), n)).then(({ id, name, kind, at, model, findings, question }) => ({ id, name, kind, at, model, question, high: findings.filter((f) => f.risk === "high").length, count: findings.length }), () => null)));
    return all.filter(Boolean).sort((a, b) => b.at - a.at);
  }
  async function store(folder, r) {
    await fsp.mkdir(folder, { recursive: true });
    const f = path.join(folder, r.id + ".bin"), text = JSON.stringify(r);
    await fsp.writeFile(f + ".tmp", protect ? protect.seal(text) : text, { mode: 0o600 });
    await fsp.rename(f + ".tmp", f);
  }
  async function pages(file, scan, ctx) {
    const p = open((x) => ctx.progress(x));
    ctx.stop(() => p.kill("SIGKILL"));
    try { return await p.ask("contract", { path: file, langs: scan }); }
    catch (e) { if (ctx.stopped()) throw fail("Stopped.", "CANCELLED"); throw e; }
    finally { p.removeAllListeners("message"); if (p.connected) p.disconnect(); }
  }
  // The text of the last documents stays in memory only, so a second question does not read or scan again.
  const texts = new Map();
  async function textOf(file, scan, ctx) {
    const st = await fsp.stat(file), k = [who().id, file, st.mtimeMs, st.size, scan].join("|");
    if (!texts.has(k)) { const t = await pages(file, scan, ctx); if (texts.size >= 5) texts.delete(texts.keys().next().value); texts.set(k, t); }
    return texts.get(k);
  }
  const ready = async (model) => {
    if (model === BUILTIN) { if (!local().installed()) throw fail("Download the AI first."); return; }
    const s = await ai.status();
    if (!s.online) throw fail("Ollama is not running on this computer. Start Ollama, then try again.", "OLLAMA_OFF");
    if (!s.models.some((m) => m.name === model)) throw fail("Choose a model that is installed on this computer.");
  };
  const ops = {
    "legal.state": async () => {
      const o = await ai.status(), memory = os.totalmem() / 2 ** 30, installed = local().installed();
      return { offered, installed, size: local().model.show, memory: Math.round(memory), fits: memory > 7, hidden: o.hidden, models: [...(installed ? [{ name: BUILTIN, label: local().model.name + ", built in" }] : []), ...o.models.map((m) => ({ name: m.name, label: m.name + ", Ollama" }))], reports: await list() };
    },
    "legal.report": ({ id }) => report(id),
    "legal.warm": async ({ model }) => { if (model === BUILTIN) return local().warm(); if ((await ai.status()).models.some((m) => m.name === model)) ai.warm(model); },
    "legal.download": async () => {
      if (!offered) throw fail("The built-in AI is available for Windows.");
      if (local().installed()) return null;
      if (jobs.list.some((j) => j.pull && jobs.active(j))) throw fail("The AI is already being downloaded.");
      if (!(await ui.confirm({ message: "Download the free AI?", detail: local().model.name + " by Google, an open model. " + local().model.show + " GB are downloaded from Docker Hub and stored on this computer. This is needed once. No account and no key are needed, and no contract is sent.", action: "Download" }))) return null;
      return jobs.add({ app: "legal", title: "Download the AI", owner: who().id, pull: true, run: async (ctx) => {
        const stop = new AbortController(); ctx.stop(() => stop.abort());
        await local().download({ signal: stop.signal, progress: (x) => ctx.progress(x) });
        return { summary: "The AI is ready" };
      } });
    },
    "legal.forget": async () => {
      if (jobs.list.some((j) => j.app === "legal" && jobs.active(j))) throw fail("Wait until the AI has finished.");
      if (!(await ui.confirm({ message: "Delete the AI from this computer?", detail: local().model.show + " GB become free. Your reports stay. You can download the AI again.", action: "Delete" }))) return false;
      await local().remove();
      return true;
    },
    "legal.run": async ({ file, kind, question = "", model = "", fast = true, language = "en", scan = "eng" }) => {
      const f = access.assertRead(V.absPath(file, "file")), ext = path.extname(f).slice(1).toLowerCase();
      if (ext === "doc" || ext === "rtf") throw fail("Save this document as .docx or PDF first.");
      if (!TYPES.includes(ext)) throw fail("Choose a PDF, Word (.docx), ODT or text file.");
      V.oneOf(kind, "analysis", Object.keys(KINDS)); V.oneOf(language, "language", Object.keys(LANGUAGES)); V.oneOf(scan, "scan language", ["eng", "eng+hin", "eng+mar"]);
      question = V.str(question, "Question", { max: 1000 }).trim();
      if (kind === "question" && !question) throw fail("Write your question.");
      if (kind === "checklist") model = ""; else await ready(V.str(model, "model", { max: 120 }));
      const id = crypto.randomUUID(), folder = home(), name = path.basename(f);
      const job = jobs.add({ app: "legal", title: KINDS[kind].title + ": " + name, owner: who().id, run: async (ctx) => {
        ctx.progress({ stage: "Reading the document" });
        const text = await textOf(f, scan, ctx), stop = new AbortController();
        ctx.stop(() => stop.abort());
        if (ctx.stopped()) throw fail("Stopped.", "CANCELLED");
        const r = await analyse({ pages: text.pages, kind, question, model, language, fast: fast !== false, ai: model === BUILTIN ? local() : ai, signal: stop.signal, progress: ctx.progress, log: ctx.log, found: (list) => emit("legal-live", { id, findings: list }) });
        if (ctx.stopped()) throw fail("Stopped.", "CANCELLED");
        await store(folder, { id, name, path: f, pdf: ext === "pdf", kind, question, model: model === BUILTIN ? local().model.name : model, fast: fast !== false, at: Date.now(), pages: text.pages.length, scanned: text.scanned, ...r });
        for (const old of (await fsp.readdir(folder)).filter((n) => n.endsWith(".bin")).map((n) => ({ n, t: fs.statSync(path.join(folder, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(KEEP)) await fsp.rm(path.join(folder, old.n));
        emit("legal", {});
        const bad = r.unread.length ? ", some pages were not reviewed" : "";
        return { summary: kind === "checklist" ? "Checklist ready" : r.findings.length + " findings with proof" + bad };
      } });
      return { job: job.id, report: id };
    },
    "legal.remove": async ({ id }) => { const r = await report(id); if (!(await ui.confirm({ message: "Delete this report?", detail: KINDS[r.kind].title + ": " + r.name + "\nThe contract itself is not touched.", action: "Delete" }))) return false; await fsp.rm(path.join(home(), id + ".bin")); return true; },
    "legal.pdf": async ({ id }) => {
      const r = await report(id), dest = output(), tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "lotlens-legal-"));
      try {
        const f = path.join(tmp, "report.html");
        await fsp.writeFile(f, html(r));
        const out = await commit(dest, path.parse(r.name).name + " - " + KINDS[r.kind].title, ".pdf", await ui.htmlPdf(f, { paper: "A4", landscape: false, background: true }));
        audit.write({ app: "legal", action: "Save report as PDF", file: out, result: "success" });
        ui.reveal(out);
        return out;
      } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
    },
  };
  return { ai: () => (offered ? local() : null), ops: Object.fromEntries(Object.entries(ops).map(([k, f]) => [k, ["legal", f]])) };
}
module.exports = { createLegal, html };
