import React, { useEffect, useState } from "react";
import { BookOpenCheck, CircleHelp, Cpu, Download, FileDown, ListChecks, Play, Scale, ScanSearch, ShieldAlert, Square, Trash2 } from "lucide-react";
import { Blank, Box, Dialog, Files, Loading, Page, PageImage, Pager, Problem, Progress, useAction } from "./parts.jsx";
import { Choice } from "./Settings.jsx";
import { count, isActive, span, useLoad, useWorkspace, when, ws } from "./ws.js";
import "./legal.css";
const KINDS = [
  ["review", "Contract review", "Key terms, duties and problems", BookOpenCheck], ["risk", "Risk assessment", "Liability, penalties, termination", ShieldAlert], ["compliance", "Compliance check", "Clauses that may conflict with rules", Scale],
  ["topics", "Topics for a lawyer", "What a lawyer should check", ScanSearch], ["question", "Ask a question", "An answer with proof from the contract", CircleHelp], ["checklist", "Clause checklist", "Instant word search, without AI", ListChecks],
];
const TITLE = Object.fromEntries(KINDS.map(([id, t]) => [id, t])),
  RISK = { high: "High", medium: "Medium", low: "Low", info: "Info" };
const saved = () => { try { return JSON.parse(localStorage.getItem("lotlens.legal")) || {}; } catch { return {}; } };

function Setup({ s, act, busy, reload, jobs }) {
  const load = jobs.find((j) => j.app === "legal" && j.title === "Download the AI" && isActive(j)), last = jobs.find((j) => j.app === "legal" && j.title === "Download the AI");
  if (load) return <Box title="Downloading the AI"><Progress p={load.progress} live /><p>This is needed once. You can use other applications while it runs.</p><div className="w-row"><button className="ctl" onClick={() => act("x", () => ws("jobs.cancel", { id: load.id }))}><Square />Cancel</button></div></Box>;
  if (!s.offered) return s.models.length ? null : <Box title="AI"><p>The built-in AI is available for Windows. On Linux, start Ollama with a local model, then open this page again. The clause checklist works without it.</p></Box>;
  if (s.installed) return <details className="w-box lg-more"><summary>About the AI</summary><p>Gemma 4 E2B by Google, an open model under the Apache License 2.0. It uses {s.size} GB of disk space on this computer and works without internet.</p><div className="w-row"><button className="ctl" disabled={!!busy} onClick={() => act("forget", async () => { if (await ws("legal.forget")) reload(); })}><Trash2 />Delete the AI</button></div></details>;
  return (
    <Box title="Get the free AI" className="lg-setup">
      <p>One download, then it works on this computer without internet. No account, no key and no cost.</p>
      {!s.fits && <p className="w-note">This computer has {s.memory} GB memory. The AI needs 8 GB, so it can be very slow or fail.</p>}
      {last?.status === "failed" && <Problem text={last.error} />}
      <div className="w-row"><button className="ctl primary" disabled={!!busy} onClick={() => act("load", () => ws("legal.download"))}><Download />Download, {s.size} GB</button></div>
      <p>The clause checklist works without it.</p>
    </Box>
  );
}
const Lines = ({ list }) => <ul className={list.length === 1 ? "one" : ""}>{list.map((x, i) => <li key={i}>{x.text}{x.odd && <em>Check this: it contains a figure that was not found in the contract.</em>}</li>)}</ul>;
function Findings({ list, open }) {
  return <ul className="lg-findings">{list.map((f, i) => <li key={i} data-risk={f.risk}><header><em>{RISK[f.risk]}</em><b>{f.topic}</b>{f.page > 0 && (open ? <button className="ctl quiet" onClick={() => open(f)}>Page {f.page}</button> : <small>Page {f.page}</small>)}</header><p>{f.explanation}</p><blockquote>{f.quote}</blockquote><small>{f.agent}</small></li>)}</ul>;
}
function Viewer({ r, at, close }) {
  const [page, go] = useState(at.page);
  return <Dialog wide title={r.name} close={close} footer={<Pager page={page} pages={r.pages} onPage={go} />}><blockquote className="lg-quote">{at.quote}</blockquote><div className="w-canvas"><PageImage path={r.path} page={page} width={1300} /></div></Dialog>;
}
function Report({ id, removed }) {
  const { data: r, error } = useLoad(() => ws("legal.report", { id }), [id]),
    [busy, act] = useAction(),
    [at, view] = useState(null);
  if (error) return <Problem text={error} />;
  if (!r) return <Loading />;
  const open = r.pdf ? view : null;
  return (
    <article className="w-box lg-report">
      <header><div><h2>{TITLE[r.kind]}</h2><small>{r.name}, {count(r.pages, "page")}{r.scanned > 0 && ", " + r.scanned + " scanned"}{r.model && ", " + r.model + (r.fast ? ", fast" : ", thorough")}, {when(r.at)}</small></div>
        <div className="w-row"><button className="ctl" disabled={!!busy} onClick={() => act("pdf", () => ws("legal.pdf", { id }))}><FileDown />Save as PDF</button><button className="ctl quiet" aria-label="Delete this report" title="Delete" onClick={() => act("d", async () => { if (await ws("legal.remove", { id })) removed(); })}><Trash2 /></button></div></header>
      {r.question && <p><b>{r.question}</b></p>}
      {r.summary?.text && <section><h3>{r.kind === "question" ? "Answer" : "Summary"}</h3><Lines list={[r.summary]} /></section>}
      {r.model && !r.findings.length && <p>No finding could be proved with a quote from the contract. This does not mean that the contract has no risks. Try Thorough, and read it yourself.</p>}
      {r.noLead && <p className="w-note">The summary could not be written. The findings below are complete.</p>}
      {r.keyPoints.length > 0 && <section><h3>Key points</h3><Lines list={r.keyPoints} /></section>}
      {r.recommendations.length > 0 && <section><h3>Recommendations</h3><Lines list={r.recommendations} /></section>}
      {r.read && <p className="w-note">Fast mode read only the pages that match your question: {r.read.join(", ")} of {r.pages}. Use Thorough to read everything.</p>}
      {r.unread.length > 0 && <Problem text={"Not reviewed: " + r.unread.map((u) => "pages " + u.from + " to " + u.to).join(", ") + ". Read these pages yourself."} />}
      {r.findings.length > 0 && <section><h3>Findings with proof ({r.findings.length})</h3><Findings list={r.findings} open={open} /></section>}
      {r.doubtful.length > 0 && <details><summary>{count(r.doubtful.length, "finding")} without proof</summary><p>The quote is not in the contract, so the AI may have invented these. They are not part of the summary.</p><Findings list={r.doubtful} /></details>}
      {r.checklist && <details open={r.kind === "checklist"}><summary>Clause checklist</summary><p>A word search. A clause marked “not found” may exist in other words.</p><ul className="lg-check">{r.checklist.map((c) => <li key={c.name} className={c.page ? "ok" : ""}><span>{c.name}</span>{c.page ? (open ? <button className="ctl quiet" onClick={() => view({ page: c.page, quote: c.name })}>Page {c.page}</button> : <small>Found</small>) : <small>Not found</small>}</li>)}</ul></details>}
      {r.kind === "checklist" && !r.checklist && <p>The checklist works only for contracts in English.</p>}
      {at && <Viewer r={r} at={at} close={() => view(null)} />}
    </article>
  );
}
export default function Legal({ input }) {
  const [w] = useWorkspace(),
    ended = w.jobs.filter((j) => j.app === "legal" && !isActive(j)).length,
    { data: s, error, reload } = useLoad(() => ws("legal.state"), [w.legal, ended]),
    [files, setFiles] = useState(input?.files || []),
    [f, set] = useState(() => ({ kind: "review", question: "", language: "en", scan: "eng", fast: true, model: "", ...saved() })),
    [run, start] = useState(null),
    [shown, open] = useState(""),
    [busy, act] = useAction(),
    put = (k) => (v) => set((x) => ({ ...x, [k]: v?.target ? v.target.value : v })),
    model = s?.models.some((m) => m.name === f.model) ? f.model : s?.models[0]?.name || "",
    ai = f.kind !== "checklist",
    job = run && w.jobs.find((j) => j.id === run.job),
    live = job && isActive(job),
    partial = live && w.legalLive?.id === run.report ? w.legalLive.findings : [];
  useEffect(() => { try { localStorage.setItem("lotlens.legal", JSON.stringify({ ...f, question: "" })); } catch { /* The choice is optional. */ } }, [f]);
  // Load the model as soon as a contract is chosen, so the first answer comes sooner.
  useEffect(() => { if (files.length && ai && model) ws("legal.warm", { model }).catch(() => {}); }, [files.length > 0, ai, model]);
  useEffect(() => { if (job?.status === "done") open(run.report); }, [job?.status]);
  if (!s) return <Page title="AI Legal Agent" art="legal">{error ? <Problem text={error} retry={reload} /> : <Loading />}</Page>;
  // Without an AI, getting it is the first step, so it comes before the reports.
  const first = !s.installed && !s.models.length, setup = ai && <Setup {...{ s, act, busy, reload }} jobs={w.jobs} />;
  const go = () => act("run", async () => { open(""); start(await ws("legal.run", { file: files[0].path, kind: f.kind, question: f.question, model, fast: f.fast, language: f.language, scan: f.scan })); });
  return (
    <Page className="lg" title="AI Legal Agent" art="legal" desc="Review contracts with an AI that runs only on this computer. It helps you read; it does not replace a lawyer.">
      <div className="lg-cols">
        <div className="lg-side">
          <Box title="Contract"><Files files={files} setFiles={setFiles} kind="contract" multiple={false} disabled={live} hint="PDF, Word (.docx), ODT or text." /></Box>
          <Box title="What do you need?">
            <div className="lg-kinds" role="radiogroup" aria-label="Analysis">{KINDS.map(([id, t, d, Icon]) => <button key={id} role="radio" aria-checked={f.kind === id} disabled={live} onClick={() => put("kind")(id)}><Icon size={18} /><span><b>{t}</b><small>{d}</small></span></button>)}</div>
            {ai && <label className="w-field"><span>{f.kind === "question" ? "Your question" : "Anything special to look for?"}</span><textarea rows={2} maxLength={1000} value={f.question} onChange={put("question")} placeholder={f.kind === "question" ? "How can this contract be ended early?" : "Optional"} /></label>}
            {ai && s.models.length > 0 && <>
              <Choice label="Speed" value={f.fast ? "fast" : "full"} onChange={(v) => put("fast")(v === "fast")} items={[["fast", "Fast"], ["full", "Thorough"]]} />
              <p>{f.fast ? "The most important points, in one reading." : "Every reviewer reads the whole contract. This takes much longer."}</p>
              <div className="w-params">
                {s.models.length > 1 && <label className="w-field"><span>AI</span><select value={model} onChange={put("model")}>{s.models.map((m) => <option key={m.name} value={m.name}>{m.label}</option>)}</select></label>}
                <label className="w-field"><span>Answer in</span><select value={f.language} onChange={put("language")}><option value="en">English</option><option value="hi">Hindi</option><option value="mr">Marathi</option></select></label>
              </div>
            </>}
            <label className="w-field"><span>Language of scanned pages</span><select value={f.scan} onChange={put("scan")}><option value="eng">English</option><option value="eng+hin">English and Hindi</option><option value="eng+mar">English and Marathi</option></select></label>
            <button className="ctl primary" disabled={!files.length || live || !!busy || (ai && !model) || (f.kind === "question" && !f.question.trim())} onClick={go}><Play />Start</button>
          </Box>
          {!first && setup}
          {s.hidden > 0 && <p className="w-muted">{count(s.hidden, "model")} not offered: cloud models would send the contract away, and search models cannot review.</p>}
        </div>
        <div className="lg-main">
          {first && setup}
          {live ? <Box title={job.title} actions={<button className="ctl" onClick={() => act("x", () => ws("jobs.cancel", { id: job.id }))}><Square />Cancel</button>}><Progress p={job.progress} live />{partial.length > 0 && <><h3>Found so far ({partial.length})</h3><Findings list={partial} /></>}</Box>
            : job?.status === "failed" && !shown ? <Problem text={job.error} />
            : shown ? <Report id={shown} removed={() => { open(""); reload(); }} />
            : !s.reports.length && <Blank art="lg-empty" title="No report yet">Choose a contract, choose what you need, then select Start.</Blank>}
          {job?.status === "done" && shown === run.report && <p className="w-muted"><Cpu size={13} /> Took {span(job.ended - job.started)}</p>}
          {s.reports.length > 0 && <Box title="Earlier reports"><ul className="lg-list">{s.reports.map((r) => <li key={r.id}><button aria-current={shown === r.id || undefined} onClick={() => open(r.id)}><span><b>{r.name}</b><small>{TITLE[r.kind]}{r.question && ": " + r.question}</small></span><small>{r.model ? count(r.count, "finding") + (r.high ? ", " + r.high + " high" : "") : ""}<br />{when(r.at)}</small></button></li>)}</ul></Box>}
        </div>
      </div>
    </Page>
  );
}
