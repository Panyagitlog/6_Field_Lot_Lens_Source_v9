import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, FileSpreadsheet, GitCompareArrows, History as HistoryIcon, House, Plus, Radio, RefreshCw, Send, Settings2, Sheet, TriangleAlert } from "lucide-react";
import { Blank, Dialog, Loading, Problem, useAction, useShell } from "./parts.jsx";
import { Art } from "./art.jsx";
import { base, useLoad, useWorkspace, ws } from "./ws.js";
import { num, pairs, stamp, State, useSaved } from "./sync/common.jsx";
import Wizard from "./sync/Wizard.jsx";
import Preview from "./sync/Preview.jsx";
import { Exceptions, History, Mapping, Monitor, Overview, Workbooks } from "./sync/Views.jsx";
import { CombineOverview } from "./sync/Combine.jsx";
import { Setup, Unified } from "./sync/Unify.jsx";
import "./sync.css";

/**
 * Excel Sync (Master Sync Studio) inside DataHub Connect: many workbooks become one master workbook with one sheet per
 * destination (SD and ASD by default) that stays up to date. Every figure comes from the desktop service ops "sync.*".
 */
const VIEWS = [["overview", "Overview", House], ["workbooks", "Workbooks", FileSpreadsheet], ["mapping", "Column mapping", GitCompareArrows], ["data", "Data", Sheet], ["live", "Live monitor", Radio], ["issues", "Exceptions", TriangleAlert], ["history", "History", HistoryIcon], ["settings", "Settings", Settings2]];
/** A "Combine as they are" project has no records to check: no workbooks, mapping, data or exceptions views. */
const COMBINE_VIEWS = VIEWS.filter(([k]) => ["overview", "live", "history", "settings"].includes(k));
const viewsOf = (p) => (p?.kind === "combine" ? COMBINE_VIEWS : VIEWS);
const KEY = "ll.sync.at";
const remembered = () => { try { return JSON.parse(window.sessionStorage.getItem(KEY) || window.localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const keep = (project, view = "overview") => { try { window.sessionStorage.setItem(KEY, JSON.stringify({ project, view })); window.localStorage.setItem(KEY, JSON.stringify({ project })); } catch { /* Optional. */ } };
/** The tab and the Data Collection entry in Chats show the same place: it is kept for this window, and the last project also for the next start. */
function usePlace() {
  const [at, set] = useState(() => ({ project: "", view: "overview", mode: "", ...remembered() }));
  useEffect(() => keep(at.project, at.view), [at.project, at.view, at.mode]);
  return [at, set];
}
const NAMES = { review: "To decide", invalid: "Invalid", conflicts: "Conflicts", duplicates: "Duplicates" };
const sumCounts = (c) => pairs(c).filter(([, v]) => typeof v === "number").slice(0, 4);

function Projects({ s, create, open }) {
  return (
    <div className="c-page sy-home">
      <header className="sy-hero">
        <div><h2>MasterSync AI</h2><p>Set up once: choose a folder, upload your Excel template and start. All workbooks in the folder become one checked SD and ASD workbook that stays up to date by itself. Your workbooks are only read.</p>
          <div className="w-row"><button className="ctl primary" onClick={create}><Plus />New project</button></div></div>
        <Art name="sync-hero" width={300} />
      </header>
      {!s.projects.length ? <Blank art="sync-empty" title="No project yet" action={<button className="ctl primary" onClick={create}><Plus />New project</button>}>A project watches one folder, finds the SD and ASD sheets, checks every row against your template and keeps Combined_Master.xlsx up to date.</Blank> : (
        <ul className="sy-projects" aria-label="Projects">{s.projects.map((p) => (
          <li key={p.id}><button onClick={() => open(p.id)}>
            <span className="w-row"><b className="w-ellipsis">{p.name}</b><State status={p.status} /></span>
            <small>Last sync {stamp(p.last).toLowerCase()}</small>
            {sumCounts(p.counts).length > 0 && <dl>{sumCounts(p.counts).map(([k, v]) => <div key={k}><dt>{NAMES[k] || k}</dt><dd>{num(v)}</dd></div>)}</dl>}
          </button></li>
        ))}</ul>
      )}
    </div>
  );
}

function Project({ id, view, go, s, back, edit }) {
  const [w] = useWorkspace(), r = useLoad(() => ws("sync.project.get", { id }), [id, w.sync]), [scan, setScan] = useState({ data: null, error: "", loading: false }), [busy, act] = useAction(), [force, ask] = useState(null), saved = useSaved(), { notify } = useShell(), keys = useRef(null);
  const rescan = () => { setScan((x) => ({ ...x, loading: true, error: "" })); ws("sync.scan", { id }).then((d) => setScan({ data: d, error: "", loading: false }), (e) => setScan({ data: null, error: e.message, loading: false })); };
  useEffect(() => { setScan({ data: null, error: "", loading: false }); }, [id]);
  useEffect(() => { if ((view === "workbooks" || view === "mapping") && !scan.data && !scan.loading && !scan.error) rescan(); }, [view, id]);
  const patchSheet = (file, sheet, f) => setScan((x) => !x.data ? x : ({ ...x, data: { ...x.data, files: x.data.files.map((y) => (y.path !== file ? y : { ...y, sheets: y.sheets.map((z) => (z.name === sheet ? f(z) : z)) })) } }));
  const publish = (yes) => act("publish", async () => {
    try { const x = await ws("sync.publish", { id, ...(yes ? { force: true } : {}) }); ask(null); saved(x, "Published version " + (x?.version ?? "") + ": " + base(x?.file)); }
    catch (e) { if (e.code === "edited" || /edited|changed by hand/i.test(e.message)) ask(e.message); else throw e; }
  });
  keys.current = (e) => {
    if (document.querySelector("dialog[open]")) return;
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k === "r") { e.preventDefault(); act("run", () => ws("sync.run", { id, ...(e.shiftKey ? { full: true } : {}) })).then(() => notify(e.shiftKey ? "Full rescan started." : "Sync started.")); }
    else if (ctrl && e.shiftKey && k === "p" && r.data?.project?.kind !== "template") { e.preventDefault(); publish(); }
    else if (e.altKey && !ctrl && /^[1-8]$/.test(e.key)) { if (r.data?.project?.kind === "template") return; const l = viewsOf(r.data?.project), v = l[Number(e.key) - 1]; if (v) { e.preventDefault(); go(v[0]); } }
  };
  useEffect(() => { const f = (e) => keys.current(e); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);
  if (r.error && !r.data) return <div className="c-page"><Problem text={r.error} retry={r.reload} /><button className="ctl" onClick={back}><ArrowLeft />All projects</button></div>;
  if (!r.data) return <div className="c-page"><Loading rows={6} label="Opening the project" /></div>;
  if (r.data.project.kind === "template") return <Unified project={r.data.project} status={r.data.status} s={s} view={view} go={go} back={back} edit={edit} reload={r.reload} />;
  const { project: p, status } = r.data, rev = w.sync || 0, views = viewsOf(p), combine = p.kind === "combine";
  if (!views.some(([k]) => k === view)) view = "overview"; // a remembered view that this kind of project does not have
  if (view === "settings") return <Wizard key={p.id} start={p} edit templates={s.templates} back={() => go("overview")} done={() => { r.reload(); go("live"); }} removed={back} />;
  return (
    <div className="c-page c-library">
      <nav className="c-rail" aria-label="Project views">
        <button onClick={back}><span className="w-row"><ArrowLeft size={15} />All projects</span></button>
        {views.map(([k, t, I], i) => <button key={k} aria-current={view === k ? "true" : undefined} aria-keyshortcuts={"Alt+" + (i + 1)} onClick={() => go(k)}><span className="w-row"><I size={15} />{t}</span></button>)}
      </nav>
      <div className="c-main sy-stack">
        <div className="w-row c-bar">
          <select aria-label="Project" value={id} onChange={(e) => edit(e.target.value)}>{s.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <State status={status} />
          <small className="w-muted" title={p.destination}>{p.destination ? base(p.destination) : "No destination yet"}</small>
          <span className="w-push w-row">
            <button className="ctl" disabled={!!busy} title="Ctrl+R" aria-keyshortcuts="Control+R" onClick={() => act("run", () => ws("sync.run", { id }))}><RefreshCw className={busy === "run" ? "spin" : ""} />Sync now</button>
            <button className="ctl primary" disabled={!!busy} title="Ctrl+Shift+P" aria-keyshortcuts="Control+Shift+P" onClick={() => publish()}><Send />Publish</button>
          </span>
        </div>
        <div key={view} className="sy-view">
          {view === "overview" && (combine ? <CombineOverview id={id} p={p} rev={rev} /> : <Overview id={id} rev={rev} go={go} />)}
          {view === "workbooks" && <Workbooks p={p} scan={scan} rescan={rescan} patch={(f, sh, x) => patchSheet(f, sh, (z) => ({ ...z, ...x }))} />}
          {view === "mapping" && <Mapping p={p} scan={scan} rescan={rescan} patchMap={(f, sh, dest, src, x) => patchSheet(f, sh, (z) => ({ ...z, mapping: (z.mapping || []).map((m) => m.dest === dest ? { ...m, columns: (m.columns || []).map(c => c.source === src ? { ...c, ...x } : c) } : m) }))} />}
          {view === "data" && <Preview p={p} rev={rev} />}
          {view === "live" && <Monitor id={id} project={p} status={status} publish={publish} busy={busy} act={act} />}
          {view === "issues" && <Exceptions id={id} rev={rev} />}
          {view === "history" && <History id={id} rev={rev} />}
        </div>
      </div>
      {force && <Dialog title="The master workbook was changed by hand" close={() => ask(null)} footer={<><button className="ctl" onClick={() => ask(null)}>Cancel</button><button className="ctl primary" disabled={!!busy} onClick={() => publish(true)}><Send />Keep a copy and publish</button></>}>
        <p>{force}</p><p className="w-muted">Publishing keeps a copy of the edited workbook next to it, then writes the new master. Nothing is lost.</p>
      </Dialog>}
    </div>
  );
}

/** Excel Sync screens. Used by the Connect tab and by the Data Collection entry in Chats; both share one place. */
export default function SyncStudio({ target }) {
  const [w] = useWorkspace(), r = useLoad(() => ws("sync.state"), [w.sync]), [at, set] = usePlace(), last = useRef(null), seen = useRef(null);
  if (r.data) last.current = r.data;
  const s = last.current;
  useEffect(() => {
    if (!target || target === seen.current) return;
    seen.current = target;
    if (target.create) set({ project: "", view: "overview", mode: "new" });
    else if (target.project) set({ project: target.project, view: target.view || "overview", mode: "" });
    else if (target.view) set((x) => ({ ...x, view: target.view, mode: "" }));
  }, [target]);
  if (w.boot && !w.boot.permissions.sync) return <div className="c-page"><Blank art="offline" title="MasterSync AI is not available">You do not have permission to use MasterSync AI. Ask an administrator.</Blank></div>;
  if (!s) return <div className="c-page">{r.error ? <Problem text={r.error} retry={r.reload} /> : <Loading rows={6} label="Opening MasterSync AI" />}</div>;
  // A deep link to a view without a project opens the first project.
  const project = s.projects.some((x) => x.id === at.project) ? at.project : !at.project && at.view !== "overview" && s.projects[0] ? s.projects[0].id : "";
  const home = () => { set({ project: "", view: "overview", mode: "" }); r.reload(); };
  if (at.mode === "new") return <Setup made={keep} back={home} removed={home} other={() => set({ project: "", view: "overview", mode: "other" })} done={(p) => { r.reload(); set({ project: p.id, view: "overview", mode: "" }); }} />;
  if (at.mode === "other") return <Wizard templates={s.templates.filter((t) => t.id !== "template")} back={home} done={(p) => { r.reload(); set({ project: p.id, view: "live", mode: "" }); }} removed={home} />;
  if (project) return <Project id={project} view={at.view} s={s} go={(view) => set((x) => ({ ...x, view }))} back={home} edit={(id) => set((x) => ({ ...x, project: id }))} />;
  return <>{r.error && <div className="c-page"><Problem text={r.error} retry={r.reload} /></div>}<Projects s={s} create={() => set({ project: "", view: "overview", mode: "new" })} open={(id) => set({ project: id, view: "overview", mode: "" })} /></>;
}
