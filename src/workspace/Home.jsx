import React, { useEffect, useState } from "react";
import { Activity, ArrowRight, CheckCircle2, Copy, FolderInput, LayoutGrid, List, RefreshCw, Search, ShieldCheck, Sparkles, Star, X } from "lucide-react";
import { aliases, catalog, quick } from "./catalog.js";
import { Box, Drop, JobCard, Kind, Menu, useAction, useShell } from "./parts.jsx";
import { AppIcon, Scene } from "./art.jsx";
import { base, bytes, count, folder, isActive, useWorkspace, when, ws } from "./ws.js";
import { filterCatalog, workspaceMetrics } from "./dashboard-metrics.js";
const WORDS = { ok: "OK", error: "Problem", warning: "Attention", busy: "Busy", off: "Not available" };
export function useAvailability() {
  const [w] = useWorkspace(),
    [online, set] = useState(navigator.onLine);
  useEffect(() => {
    const f = () => set(navigator.onLine);
    window.addEventListener("online", f);
    window.addEventListener("offline", f);
    return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); };
  }, []);
  const can = w.boot?.permissions,
    nas = w.health?.checks.find((c) => c.id === "nas");
  return (id) => {
    const need = { compress: "compress", studio: "studio", datahub: "hubRead", sync: "sync" }[id];
    if (need && w.error) return ["error", "Not available", w.error];
    if (need && !w.boot) return ["busy", "Checking", ""];
    if (need && !can[need]) return ["error", "No permission", "Ask an administrator for access."];
    if (["bulk-mail", "sidh"].includes(id) && !online) return ["warning", "Offline", "Connect to the internet to use this application."];
    if (id === "datahub" && nas && nas.state !== "ok") return ["warning", nas.state === "off" ? "NAS not set" : "NAS offline", nas.detail];
    return ["ok", "Ready", ""];
  };
}
export function Health() {
  const [w, store] = useWorkspace(),
    [busy, set] = useState(false);
  if (w.error) return <p className="w-muted">{w.error}</p>;
  if (!w.health) return <p className="w-muted">Checking this computer</p>;
  return (
    <>
      <dl className="w-health">{w.health.checks.map((c) => <div key={c.id} className={c.state}><dt><i />{c.name}</dt><dd title={c.detail}>{c.detail || WORDS[c.state]}</dd></div>)}</dl>
      <div className="w-row"><small className="w-muted">Checked {when(w.health.at).toLowerCase()}</small><button className="ctl quiet w-push" disabled={busy} onClick={async () => { set(true); await store.check(); set(false); }}><RefreshCw className={busy ? "spin" : ""} />Check now</button></div>
    </>
  );
}
function Card({ app, starred, star, go, aura = false }) {
  const [id, name, tone, desc, Icon] = app,
    [menu, show] = useState(null),
    [state, word, why] = useAvailability()(id);
  const { notify } = useShell();
  return (
    <article className="w-card" data-tone={tone} onContextMenu={(e) => { e.preventDefault(); show({ x: e.clientX || e.currentTarget.getBoundingClientRect().left + 40, y: e.clientY || e.currentTarget.getBoundingClientRect().top + 40 }); }}>
      <button className="w-enter" data-app={id} onClick={() => go(id)}>
        {aura ? <span className="aura-app-icon"><Icon size={24} strokeWidth={1.8} aria-hidden="true" /></span> : <AppIcon id={id} size={76} />}
        <b>{name}</b>
        <span className="w-desc">{desc}</span>
      </button>
      <footer>
        {state === "ok" ? <span className="w-sr">Ready</span> : <span className={"w-avail " + state} title={why || word}><i />{word}</span>}
      </footer>
      <button className="w-star" aria-label={"Favourite " + name} aria-pressed={starred} title={starred ? "Remove from favourites" : "Add to favourites"} onClick={() => star(id)}><Star size={15} fill={starred ? "currentColor" : "none"} /></button>
      {menu && <Menu at={menu} close={() => show(null)} items={[["Open", ArrowRight, () => go(id)], [starred ? "Remove from favourites" : "Add to favourites", Star, () => star(id)], ...(quick[id] || []).map(([t, o]) => [t, ArrowRight, () => go(id, o)]), ["Copy name", Copy, () => navigator.clipboard.writeText(name).then(() => notify("Name copied"), () => notify("The name could not be copied."))]]} />}
    </article>
  );
}
export function RecentFiles({ files, onOpen, limit = 8 }) {
  const list = files.get().slice(0, limit);
  if (!list.length) return <p className="w-muted">Documents you open in DataHub and files you create appear here.</p>;
  return <ul className="w-recent">{list.map((f) => <li key={f.path}><button title={f.path} onClick={() => onOpen(f.path)}><Kind ext={f.path.split(".").pop().toLowerCase()} /><span className="w-name"><b>{base(f.path)}</b><small>{folder(f.path)}</small></span><time>{when(f.at)}</time></button></li>)}</ul>;
}
let visited = false;
/** The application grid arrives once per session, then stays still. */
function useFirstVisit() {
  const [first] = useState(!visited);
  useEffect(() => { visited = true; }, []);
  return first;
}
const PICTURES = /^(jpe?g|png|webp|tiff?|bmp|gif|avif)$/;
/** What the selected files can be used for. Only applications this employee may open are offered. */
function uses(files, can) {
  const all = (f) => files.every((x) => !x.folder && f(x.ext)),
    pdf = all((e) => e === "pdf"),
    pictures = all((e) => PICTURES.test(e || ""));
  return [
    pdf && ["Verify against Excel", "checker", "handoff"],
    pdf && ["Extract to Excel", "extraction", "handoff"],
    can?.compress && ["Reduce size", "compress"],
    can?.studio && pdf && files.length > 1 && ["Merge", "studio", "merge"],
    can?.studio && (pdf || pictures) && ["Make searchable", "studio", "ocr"],
    pdf && ["Split", "split", "handoff"],
    can?.studio && pdf && files.length === 1 && ["Edit", "studio", "annotate"],
    can?.studio && pictures && ["Convert to PDF", "studio", "images-pdf"],
  ].filter(Boolean);
}
const START = [["Merge PDFs", "studio", { tool: "merge" }], ["Compress files", "compress"], ["Make a scan searchable", "studio", { tool: "ocr" }], ["Find a document", "datahub", { tab: "search" }]];
/** Start with a name or number, or start with the files themselves. */
function Desk({ files, setFiles, search, go, handoff }) {
  const [w] = useWorkspace(),
    [busy, act] = useAction(),
    choose = () => act("pick", async () => { const list = await ws("pick", { kind: "any", multiple: true }); if (list.length) setFiles(list); });
  if (files.length)
    return (
      <div className="w-desk" role="region" aria-label="Selected files">
        <div className="w-stack">
          <Kind ext={files[0].ext} size={22} />
          <span className="w-name"><b>{files.length === 1 ? files[0].name : count(files.length, "file")}</b><small>{files.length === 1 ? bytes(files[0].size) : files.slice(0, 3).map((f) => f.name).join(", ") + (files.length > 3 ? " and " + (files.length - 3) + " more" : "") + ", " + bytes(files.reduce((n, f) => n + f.size, 0))}</small></span>
          <button className="ctl quiet" aria-label="Clear selected files" onClick={() => setFiles([])}><X /></button>
        </div>
        <div className="w-start" role="group" aria-label="Use these files">{uses(files, w.boot?.permissions).map(([text, app, tool]) => <button key={text} className="ctl" onClick={() => (tool === "handoff" ? handoff(app, files.map((f) => f.path)) : go(app, { files, ...(tool ? { tool } : {}) }))}>{text}</button>)}</div>
      </div>
    );
  return (
    <div className="w-desk">
      <button className="w-search" onClick={search}><Search size={20} /><span>Enrollment number, student, document or tool</span><kbd>Ctrl K</kbd></button>
      <div className="w-start">
        {START.map(([text, app, o]) => <button key={text} className="ctl quiet" onClick={() => go(app, o)}>{text}</button>)}
        <button className="ctl w-push" disabled={!w.boot || !!busy} onClick={choose}><FolderInput />Choose or drop files</button>
      </div>
    </div>
  );
}
function Pulse({ showActivity, extra }) {
  const [w] = useWorkspace(),
    [open, set] = useState(false),
    live = w.jobs.filter(isActive),
    checks = (w.health?.checks || []).filter((c) => ["nas", "workspace", "index", "disk"].includes(c.id));
  return (
    <section className="w-pulse" aria-label="Workspace status">
      <h2>{live.length ? count(live.length, "live job") : "No jobs are running"}</h2>
      {live.slice(0, 2).map((j) => <JobCard key={j.id} job={j} compact />)}
      {live.length > 2 && <button className="ctl quiet" onClick={showActivity}>Show all {live.length}</button>}
      {open ? <Health /> : w.error ? <p className="w-muted">{w.error}</p> : (
        <ul className="w-states" aria-label="System health">{checks.map((c) => <li key={c.id} className={"w-avail " + c.state} title={c.detail}><i />{c.name}{c.state !== "ok" && <span>{c.state === "error" && ["nas", "workspace"].includes(c.id) ? "Not connected" : WORDS[c.state]}</span>}</li>)}</ul>
      )}
      <span className="w-row w-push"><button className="ctl quiet" aria-expanded={open} onClick={() => set(!open)}>{open ? "Hide details" : "Health details"}</button>{extra}</span>
    </section>
  );
}
function Metric({ icon: Icon, label, value, detail, tone }) {
  return <section className="wc-metric" data-metric={tone}><div><span>{label}</span><Icon size={18} aria-hidden="true" /></div><strong>{value}</strong><small>{detail}</small></section>;
}
export default function Home({ name, favs, star, recent, look, go, handoff, search, listMode, setListMode, only, files, openFile, showActivity }) {
  const [w] = useWorkspace(),
    [tray, setTray] = useState([]),
    [query, setQuery] = useState(""),
    done = w.jobs.filter((j) => !isActive(j)).slice(0, 4),
    hour = new Date().getHours(),
    pick = (ids) => ids.map((id) => catalog.find((t) => t[0] === id)).filter(Boolean),
    fresh = useFirstVisit(),
    others = pick(recent.filter((id) => !favs.includes(id))).slice(0, 5);
  const collection = ["forest", "emerald", "slate", "aura"].includes(look);
  const aura = look === "aura";
  const visible = collection ? filterCatalog(catalog, aliases, query) : catalog;
  const all = <div className={"w-cards" + (listMode ? " rows" : "")}>{visible.map((a) => <Card key={a[0]} app={a} starred={favs.includes(a[0])} star={star} go={go} aura={aura} />)}</div>;
  const layout = (
    <div className="w-switch" role="group" aria-label="Application layout">
      <button aria-pressed={!listMode} title="Grid view" aria-label="Grid view" onClick={() => setListMode(false)}><LayoutGrid size={15} /></button>
      <button aria-pressed={listMode} title="List view" aria-label="List view" onClick={() => setListMode(true)}><List size={16} /></button>
    </div>
  );
  const shortcuts = (label, list) => list.length > 0 && <section aria-label={label}><h2>{label}</h2>{list.map(([id, n]) => <button key={id} data-app={id} onClick={() => go(id)}><AppIcon id={id} size={24} />{n}</button>)}</section>;
  if (collection) {
    const metrics = workspaceMetrics(w.jobs, w.health, catalog.length, isActive);
    const catalogPanel = <div className="w-main wc-library"><div className="wc-library-head"><h2 className="w-group">Applications <small>{visible.length} of {catalog.length}</small></h2><div className="wc-library-controls"><label className="wc-filter"><Search size={16} /><input aria-label="Filter applications" placeholder="Find an application" value={query} onChange={(e) => setQuery(e.target.value)} />{query && <button className="ctl quiet" aria-label="Clear filter" onClick={() => setQuery("")}><X size={14} /></button>}</label>{layout}</div></div>{visible.length ? all : <p className="wc-empty">No applications match your search.</p>}</div>;
    if (only) return <section className={"w-page wc-dashboard" + (aura ? " aura-dashboard" : "")}>{catalogPanel}</section>;
    return (
      <Drop onFiles={(l) => l.length && setTray(l)} kind="any" disabled={!w.boot} className="w-home">
        <section className={"w-page wc-dashboard" + (aura ? " aura-dashboard" : "")}>
          <header className="wc-heading"><div><h1>{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, {name.split("@")[0]}</h1><p>{new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date())}</p></div><button className="ctl" onClick={showActivity}><Activity size={16} />Activity</button></header>
          <div className={aura ? "aura-bento" : "wc-overview"}>
          <div className="wc-metrics" aria-label="Workspace overview">
            <Metric icon={LayoutGrid} tone="apps" label="Applications" value={metrics.apps} detail="Tools in your workspace" />
            <Metric icon={Activity} tone="active" label="Active jobs" value={metrics.active} detail="Queued or processing" />
            <Metric icon={CheckCircle2} tone="done" label="Completed jobs" value={metrics.completed} detail="Recorded by this workspace" />
            <Metric icon={ShieldCheck} tone="health" label="System checks" value={metrics.health} detail={metrics.healthDetail} />
          </div>
          <div className="wc-workbench">
            <section className="wc-task"><h2>Start working</h2><Desk {...{ files: tray, setFiles: setTray, search, go, handoff }} /></section>
            <section className="wc-feature"><div className="wc-feature-icon"><Sparkles size={22} /></div><div><h2>MasterSync AI</h2><p>Combine Excel masters with local AI-assisted mapping and quality review.</p></div>{aura && <div className="aura-art" aria-hidden="true"><span className="aura-art-source"><AppIcon id="extraction" size={66} /></span><span className="aura-art-result"><AppIcon id="sync" size={94} /></span></div>}<button className="ctl" onClick={() => go("sync")}>Open MasterSync <ArrowRight size={16} /></button></section>
          </div>
          </div>
          <Pulse showActivity={showActivity} />
          {favs.length + others.length > 0 && <div className="w-shortcuts">{shortcuts("Favourites", pick(favs))}{shortcuts("Recent applications", others)}</div>}
          {catalogPanel}
          <div className="w-after"><Box title="Recent jobs" actions={<button className="ctl quiet" onClick={showActivity}>View activity</button>}>{done.length ? <div className="w-jobs">{done.map((j) => <JobCard key={j.id} job={j} compact />)}</div> : <p className="w-muted">Results from this workspace appear here.</p>}</Box><Box title="Recent files"><RecentFiles files={files} onOpen={openFile} limit={5} /></Box></div>
        </section>
      </Drop>
    );
  }
  if (only) return <section className="w-page"><header className="w-head"><div><h1>Applications</h1></div><div className="w-actions">{layout}</div></header><div className="w-main">{all}</div></section>;
  return (
    <Drop onFiles={(l) => l.length && setTray(l)} kind="any" disabled={!w.boot} className="w-home">
      <section className="w-page">
        <header className="w-hello">
          <div className="w-greet"><h1>{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, {name.split("@")[0]}</h1><Desk {...{ files: tray, setFiles: setTray, search, go, handoff }} /></div>
          <Scene />
        </header>
        <Pulse showActivity={showActivity} extra={layout} />
        {favs.length + others.length > 0 && <div className="w-shortcuts">{shortcuts("Favourites", pick(favs))}{shortcuts("Recent applications", others)}</div>}
        <div className={"w-main" + (fresh ? " w-arrive" : "")}><h2 className="w-group">Applications</h2>{all}</div>
        <div className="w-after">
          <Box title="Recently completed" actions={<button className="ctl quiet" onClick={showActivity}>View activity</button>}>{done.length ? <div className="w-jobs">{done.map((j) => <JobCard key={j.id} job={j} compact />)}</div> : <p className="w-muted">Results from this session appear here.</p>}</Box>
          <Box title="Recent files"><RecentFiles files={files} onOpen={openFile} limit={5} /></Box>
        </div>
      </section>
    </Drop>
  );
}
