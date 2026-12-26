import React, { useEffect, useRef, useState } from "react";
import { Archive, ArrowUp, ChevronRight, Copy, Database, Download, ExternalLink, FileSearch, FolderInput, FolderOpen, FolderPlus, FolderTree, HardDrive, History, Layers3, LayoutGrid, List, Lock, MessagesSquare, PenLine, RefreshCw, Replace, RotateCcw, Scissors, Search, ShieldCheck, Sheet, Square, Trash2, Undo2, Users2, X } from "lucide-react";
import { AppJobs, Blank, Box, Dialog, Drop, JobCard, Kind, Loading, Menu, Page, PageImage, Pager, Problem, Progress, Status, Table, Tabs, Thumb, useAction, useShell } from "./parts.jsx";
import { base, bytes, count, folder, isActive, useLoad, useWorkspace, when, ws } from "./ws.js";
const TABS = [["browse", "Browse", FolderTree], ["search", "Search", Search], ["duplicates", "Duplicates", Copy], ["analytics", "Overview", Database], ["recovery", "Recovery Center", History]];
const IDS = { enrollment: "Enrollment number", maxess: "Maxess code", registration: "JU registration", aadhaar: "Aadhaar" };
/** Matched words are marked with control characters by the index, never with HTML. */
const Snippet = ({ text }) => <small className="w-snippet">{text.split("\u0001").map((p, i) => { const [a, b] = p.split("\u0002"); return b === undefined ? p : <React.Fragment key={i}><mark>{a}</mark>{b}</React.Fragment>; })}</small>;
function NameDialog({ title, value = "", label, action, close, run }) {
  const [v, set] = useState(value),
    [busy, act] = useAction();
  const go = () => act("x", async () => { await run(v.trim()); close(); });
  return <Dialog title={title} close={close} footer={<><button className="ctl" onClick={close}>Cancel</button><button className="ctl primary" disabled={!v.trim() || !!busy} onClick={go}>{action}</button></>}><label className="w-field"><span>{label}</span><input autoFocus value={v} maxLength={180} onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.key === "Enter" && v.trim() && go()} /></label></Dialog>;
}
/** The content of one file: rendered pages, pictures, stored cell values, text or an archive list. Nothing in the file runs. */
export function FileView({ path, view: p, page }) {
  const [sheet, setSheet] = useState(0),
    v = p.data;
  useEffect(() => setSheet(0), [path]);
  return (
    p.loading ? <Loading label="Opening preview" /> : p.error ? <Problem text={p.error} retry={p.reload} />
          : v.kind === "pdf" ? <PageImage path={path} page={page} width={1100} /> : v.kind === "image" ? <PageImage path={path} width={1400} alt={base(path)} />
          : v.kind === "table" ? <>{v.sheets.length > 1 && <div className="w-pills">{v.sheets.map((s, k) => <button key={k} aria-pressed={k === sheet} onClick={() => setSheet(k)}>{s.name}</button>)}</div>}<Table label={v.sheets[sheet]?.name} headers={v.sheets[sheet]?.rows[0]?.length ? Array.from({ length: Math.max(...v.sheets[sheet].rows.map((r) => r.length)) }, (_, k) => v.sheets[sheet].rows[0][k] ?? "") : ["Empty sheet"]} rows={v.sheets[sheet]?.rows.slice(1) || []} /><p className="w-muted">First 200 rows. Stored values only.</p></>
          : v.kind === "text" ? <><pre>{v.text || "This document contains no text."}</pre>{v.note && <p className="w-muted">{v.note}</p>}</>
          : v.kind === "list" ? <Table headers={["Files in this archive"]} rows={v.rows.map((r) => [String(r.name ?? r)])} /> : <Blank title="No preview">{v.note}</Blank>
  );
}
export function Preview({ path, close, onSend, change }) {
  const { notify, seen } = useShell(),
    [w] = useWorkspace(),
    [page, setPage] = useState(1),
    [, act] = useAction(),
    d = useLoad(() => ws("hub.details", { path }), [path, w.revision]),
    p = useLoad(() => ws("hub.preview", { path }), [path, w.revision]);
  useEffect(() => { setPage(1); }, [path]);
  useEffect(() => { if (d.data) seen(path); }, [path, !!d.data]);
  const f = d.data, i = f?.info, v = p.data,
    ext = path.split(".").pop().toLowerCase();
  return (
    <aside className="w-preview" aria-label={"Preview of " + base(path)}>
      <header><Kind ext={ext} /><b title={path}>{base(path)}</b><button className="ctl quiet" aria-label="Close preview" onClick={close}><X /></button></header>
      <div className="w-row w-toolbar">
        <button className="ctl" onClick={() => act("o", () => ws("open", { path }))}><ExternalLink />Open</button>
        <button className="ctl" onClick={() => act("r", () => ws("reveal", { path }))}><FolderOpen />Show in folder</button>
        {v?.kind === "pdf" && v.pages > 1 && <Pager page={page} pages={v.pages} onPage={setPage} />}
      </div>
      <div className="w-view">
        <FileView {...{ path, view: p, page }} />
      </div>
      <div className="w-meta">
        {d.error ? <Problem text={d.error} /> : f && <dl>
          <dt>Folder</dt><dd>{f.dir || folder(f.path || path)}</dd><dt>Size</dt><dd>{bytes(f.size)}</dd><dt>Modified</dt><dd>{when(f.modified)}</dd>
          {i && <><dt>Type</dt><dd>{i.categoryName}{i.category !== "unknown" && " (" + Math.round(i.confidence * (i.confidence <= 1 ? 100 : 1)) + "% match)"}</dd>{i.student && <><dt>Student</dt><dd>{i.student}</dd></>}{i.company && <><dt>Company</dt><dd>{i.company}</dd></>}{i.program && <><dt>Program</dt><dd>{i.program}</dd></>}{i.ids.map((x) => <React.Fragment key={x.kind + x.value}><dt>{IDS[x.kind] || x.kind}</dt><dd className="w-num">{x.value}</dd></React.Fragment>)}</>}
        </dl>}
        {f && !i && <p className="w-muted">Not indexed yet. Scan the folder to search inside it.</p>}
        {f?.versions?.length > 0 && <><h3>History in the workspace</h3><ul className="w-versions">{f.versions.map((o) => <li key={o.id}><span>{o.action} · {when(o.startedAt)} · {o.employee || ""}</span>{o.backup && <button className="ctl quiet" onClick={() => act("v", async () => { await ws("hub.restore", { id: o.id }); notify("Restored as a new copy", { tone: "success" }); })}><RotateCcw />Restore copy</button>}</li>)}</ul></>}
      </div>
      <footer className="w-row">{onSend && <Send files={[{ path, ext, name: base(path), size: f?.size || 0 }]} onSend={onSend} />}{f?.writable && change && <Change file={{ path, name: base(path) }} done={close} />}</footer>
    </aside>
  );
}
function Send({ files, onSend }) {
  const { share } = useShell();
  const [at, show] = useState(null),
    pdf = files.some((f) => f.ext === "pdf");
  return <>{share && <button className="ctl" disabled={!files.length} onClick={() => share(files)}><MessagesSquare />Share</button>}<button className="ctl" disabled={!files.length} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); show({ x: r.left, y: r.bottom + 4 }); }}><ExternalLink />Use in application</button>
    {at && <Menu at={at} close={() => show(null)} items={[["Enrollment Verify", FileSearch, () => onSend("checker", files), { disabled: !pdf }], ["Enrollment Extract", Sheet, () => onSend("extraction", files), { disabled: !pdf }], ["PDF Split", Scissors, () => onSend("split", files), { disabled: !pdf }], ["Precision Compress", Archive, () => onSend("compress", files)], ["Document Studio", Layers3, () => onSend("studio", files)]]} />}</>;
}
function Change({ file, done }) {
  const [dialog, show] = useState(""),
    [, act] = useAction(),
    { notify } = useShell();
  return <>
    <button className="ctl" onClick={() => show("name")}><PenLine />Rename</button>
    <button className="ctl" onClick={() => act("p", async () => { if (await ws("hub.replace", { path: file.path })) notify("File replaced. The old version is in the Recovery Center.", { tone: "success" }); })}><Replace />Replace</button>
    <button className="ctl danger" onClick={() => act("d", async () => { const r = await ws("hub.remove", { path: file.path }); if (r) { done?.(); notify("File removed", { action: "Undo", run: () => ws("hub.restore", { id: r.id }).then(() => notify("File restored"), (e) => notify(e.message, { tone: "error" })) }); } })}><Trash2 />Remove</button>
    {dialog && <NameDialog title={"Rename " + file.name} label="New name" value={file.name.replace(/\.[^.]+$/, "")} action="Rename" close={() => show("")} run={async (name) => { await ws("hub.rename", { path: file.path, name }); done?.(); notify("File renamed"); }} />}
  </>;
}
function OrganizeDialog({ paths, close }) {
  const [rows, set] = useState(null),
    [error, fail] = useState(""),
    [busy, act] = useAction(),
    { notify } = useShell();
  useEffect(() => { ws("hub.suggest", { paths }).then((r) => set(r.map((x) => ({ ...x, on: !!x.dest, dest: x.dest || "Workspace/" + x.name }))), (e) => fail(e.message)); }, []);
  const on = rows?.filter((r) => r.on && r.dest) || [];
  return (
    <Dialog wide title="Copy to the DataHub workspace" close={close} footer={<><button className="ctl" onClick={close}>Cancel</button><button className="ctl primary" disabled={!on.length || !!busy} onClick={() => act("c", async () => { await ws("hub.copy", { items: on.map((r) => ({ path: r.path, dest: r.dest })) }); close(); notify("Copy started. Originals stay where they are."); })}>Copy {count(on.length, "file")}</button></>}>
      <p>Review each destination. Files are copied and verified with SHA-256. Originals are never moved.</p>
      {error ? <Problem text={error} /> : !rows ? <Loading /> : <ul className="w-suggest">{rows.map((r, i) => <li key={r.path}><label className="w-check"><input type="checkbox" checked={r.on} onChange={(e) => set(rows.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} /><span><b>{r.name}</b><small>{r.reason || r.categoryName}</small></span></label><input aria-label={"Destination of " + r.name} value={r.dest} onChange={(e) => set(rows.map((x, k) => (k === i ? { ...x, dest: e.target.value } : x)))} /></li>)}</ul>}
    </Dialog>
  );
}
function useSelection(items) {
  const [sel, set] = useState([]),
    last = useRef(0);
  return {
    sel, set, on: (p) => sel.includes(p),
    click(e, i) {
      const p = items[i].path;
      if (e.shiftKey) { const [a, b] = [last.current, i].sort((x, y) => x - y); set(items.slice(a, b + 1).filter((x) => !x.folder).map((x) => x.path)); }
      else { set(e.ctrlKey || e.metaKey || e.box ? (sel.includes(p) ? sel.filter((x) => x !== p) : [...sel, p]) : [p]); last.current = i; }
    },
  };
}
const SORT = { name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), newest: (a, b) => b.modified - a.modified, largest: (a, b) => b.size - a.size };
function Browse({ dir, setDir, setView, send, can }) {
  const [w] = useWorkspace(),
    roots = useLoad(() => ws("hub.roots"), []),
    list = useLoad(() => (dir ? ws("hub.browse", { dir }) : Promise.resolve(null)), [dir, w.revision]),
    [grid, setGrid] = useState(false),
    [sort, setSort] = useState("name"),
    [q, setQ] = useState(""),
    [shown, more] = useState(200),
    [menu, showMenu] = useState(null),
    [dialog, show] = useState(""),
    [, act] = useAction(),
    { notify, share } = useShell();
  const items = (list.data?.items || []).filter((f) => f.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => (b.folder ? 1 : 0) - (a.folder ? 1 : 0) || SORT[sort](a, b)),
    s = useSelection(items),
    chosen = items.filter((f) => s.on(f.path) && !f.folder);
  useEffect(() => { s.set([]); setQ(""); more(200); }, [dir]);
  if (roots.error) return <Problem text={roots.error} retry={roots.reload} />;
  if (!dir) return roots.loading ? <Loading /> : roots.data.length ? <div className="w-roots">{roots.data.map((r) => <button key={r.path} disabled={!r.online} onClick={() => setDir(r.path)}><HardDrive size={20} /><span className="w-name"><b>{r.name}</b><small>{r.path}</small></span><span className={"w-avail " + (r.online ? "ok" : "warning")}><i />{r.online ? (r.writable ? "Workspace" : "Read-only") : "Offline"}</span></button>)}</div> : <Blank icon={HardDrive} title="No locations">An administrator can add the NAS in DataHub settings.</Blank>;
  const root = (roots.data || []).filter((r) => dir.toLowerCase().startsWith(r.path.toLowerCase())).sort((a, b) => b.path.length - a.path.length)[0],
    sep = dir.includes("\\") ? "\\" : "/",
    parts = root ? dir.slice(root.path.length).split(/[\\/]/).filter(Boolean) : [];
  const enter = (f) => (f.folder ? setDir(f.path) : setView(f.path));
  const ctx = (e, f, i) => { e.preventDefault(); if (!f.folder && !s.on(f.path)) s.click({}, i); const r = e.currentTarget.getBoundingClientRect(); showMenu({ x: e.clientX || r.left + 60, y: e.clientY || r.top + 20, f }); };
  return (
    <div className="w-browse">
      <div className="w-row w-toolbar">
        <nav className="w-path-bar" aria-label="Folder path"><button onClick={() => setDir("")}>Locations</button>{root && <><ChevronRight size={13} /><button onClick={() => setDir(root.path)}>{root.name}</button></>}{parts.map((p, i) => <React.Fragment key={i}><ChevronRight size={13} /><button aria-current={i === parts.length - 1 ? "page" : undefined} onClick={() => setDir(root.path.replace(/[\\/]$/, "") + sep + parts.slice(0, i + 1).join(sep))}>{p}</button></React.Fragment>)}</nav>
        <span className="w-push w-row">
          <label className="w-find small"><Search size={14} /><input type="search" aria-label="Filter this folder" placeholder="Filter this folder" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="name">Name</option><option value="newest">Newest</option><option value="largest">Largest</option></select>
          <button className="ctl quiet" title={grid ? "List view" : "Thumbnail view"} aria-label={grid ? "List view" : "Thumbnail view"} onClick={() => setGrid(!grid)}>{grid ? <List /> : <LayoutGrid />}</button>
          <button className="ctl quiet" title="Refresh" aria-label="Refresh" onClick={list.reload}><RefreshCw /></button>
          <button className="ctl" disabled={!!w.scan} onClick={() => act("s", () => ws("hub.scan", { root: dir }))}><Database />Index this folder</button>
          {list.data?.writable && can.hubWrite && <><button className="ctl" onClick={() => show("folder")}><FolderPlus />New folder</button><button className="ctl" onClick={() => act("i", async () => { const f = await ws("pick", { kind: "any" }); if (f.length) await ws("hub.import", { paths: f.map((x) => x.path), dir }); })}><FolderInput />Copy files here</button></>}
        </span>
      </div>
      {chosen.length > 0 && <div className="w-row w-toolbar w-selection"><b>{count(chosen.length, "file")} selected</b><span className="w-muted">{bytes(chosen.reduce((n, f) => n + f.size, 0))}</span><Send files={chosen} onSend={send} />{can.hubWrite && <button className="ctl" onClick={() => show("organize")}><FolderInput />Copy to workspace</button>}<button className="ctl quiet" onClick={() => s.set([])}>Clear</button></div>}
      {list.error ? <Problem text={list.error} retry={list.reload} /> : !list.data ? <Loading rows={8} /> : (
        <Drop kind="any" disabled={!list.data.writable || !can.hubWrite} onFiles={(f) => act("i", () => ws("hub.import", { paths: f.map((x) => x.path), dir }))}>
          {!list.data.writable && <p className="w-readonly"><Lock size={13} />Read-only. Files here are never changed by this application.</p>}
          {!items.length ? <Blank art="empty" title={q ? "No matching files" : "This folder is empty"} /> : (
            <ul className={"w-list" + (grid ? " grid" : "")} role="listbox" aria-multiselectable="true" aria-label="Files">
              {list.data.parent && !q && <li><button className="w-item" onClick={() => setDir(list.data.parent)}><ArrowUp size={16} /><span className="w-name"><b>Parent folder</b></span></button></li>}
              {items.slice(0, shown).map((f, i) => (
                <li key={f.path} role="option" aria-selected={s.on(f.path)} onContextMenu={(e) => ctx(e, f, i)}>
                  {!f.folder && <input type="checkbox" aria-label={"Select " + f.name} checked={s.on(f.path)} onChange={() => s.click({ box: true }, i)} />}
                  <button className="w-item" title={f.name} onClick={(e) => { if (f.folder) return enter(f); s.click(e, i); if (!e.shiftKey && !e.ctrlKey && !e.metaKey) setView(f.path); }} onDoubleClick={() => !f.folder && act("o", () => ws("open", { path: f.path }))}>
                    {grid && !f.folder ? <Thumb file={f} size={260} /> : <Kind ext={f.ext} dir={f.folder} />}
                    <span className="w-name"><b>{f.name}</b>{f.info && <small>{[f.info.categoryName, f.info.student].filter(Boolean).join(" · ")}</small>}</span>
                    {!grid && <><time>{when(f.modified)}</time><small className="w-num">{f.folder ? "" : bytes(f.size)}</small></>}
                  </button>
                </li>))}
            </ul>)}
          {items.length > shown && <button className="ctl" onClick={() => more(shown + 500)}>Show more ({(items.length - shown).toLocaleString("en-IN")} left)</button>}
          {list.data.truncated && <p className="w-muted">The first 5,000 of {list.data.total.toLocaleString("en-IN")} items are listed. Use Search to find others.</p>}
        </Drop>)}
      {menu && <Menu at={menu} close={() => showMenu(null)} items={menu.f.folder ? [["Open", FolderOpen, () => setDir(menu.f.path)], share && ["Share via DataHub Connect", MessagesSquare, () => share([menu.f])], ["Index this folder", Database, () => act("s", () => ws("hub.scan", { root: menu.f.path })), { disabled: !!w.scan }], ["Show in Windows", ExternalLink, () => act("r", () => ws("reveal", { path: menu.f.path }))]] : [["Preview", FileSearch, () => setView(menu.f.path)], ["Open", ExternalLink, () => act("o", () => ws("open", { path: menu.f.path }))], ["Show in folder", FolderOpen, () => act("r", () => ws("reveal", { path: menu.f.path }))], can.hubWrite && ["Copy to workspace", FolderInput, () => show("organize")], share && ["Share via DataHub Connect", MessagesSquare, () => share(chosen.some((f) => f.path === menu.f.path) ? chosen : [menu.f])], ["Compress a copy", Archive, () => send("compress", [menu.f])], ["Open in Document Studio", Layers3, () => send("studio", [menu.f])], ["Copy path", Copy, () => navigator.clipboard.writeText(menu.f.path).then(() => notify("Path copied"), () => {})]]} />}
      {dialog === "folder" && <NameDialog title="New folder" label="Folder name" action="Create folder" close={() => show("")} run={async (name) => { await ws("hub.mkdir", { dir, name }); list.reload(); }} />}
      {dialog === "organize" && <OrganizeDialog paths={chosen.map((f) => f.path)} close={() => show("")} />}
    </div>
  );
}
function Find({ first, view, setView }) {
  const [w] = useWorkspace(),
    [q, set] = useState({ q: first || "", category: "", type: "", sort: "relevance", from: "", to: "" }),
    [rows, setRows] = useState([]),
    [next, setNext] = useState(null),
    [state, setState] = useState("loading"),
    ticket = useRef(0);
  const ask = async (offset = 0) => {
    const t = ++ticket.current;
    setState("loading");
    try {
      const r = await ws("hub.search", { ...q, from: q.from ? +new Date(q.from + "T00:00:00") : 0, to: q.to ? +new Date(q.to + "T00:00:00") + 864e5 : 0, offset });
      if (t !== ticket.current) return;
      setRows((x) => (offset ? [...x, ...r.items] : r.items));
      setNext(r.next);
      setState("");
    } catch (e) { if (t === ticket.current) setState(e.message); }
  };
  useEffect(() => { const t = setTimeout(ask, 180); return () => clearTimeout(t); }, [JSON.stringify(q), w.revision]);
  useEffect(() => { if (first != null) set((x) => ({ ...x, q: first })); }, [first]);
  return (
    <>
      <div className="w-filters">
        <label className="w-find"><Search size={15} /><input type="search" autoFocus aria-label="Search documents" placeholder="Student, enrollment number, Maxess code, registration number or words in a document" value={q.q} onChange={(e) => set({ ...q, q: e.target.value })} /></label>
        <select aria-label="Document type" value={q.category} onChange={(e) => set({ ...q, category: e.target.value })}><option value="">All document types</option>{Object.entries(w.boot.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="File format" value={q.type} onChange={(e) => set({ ...q, type: e.target.value })}><option value="">All formats</option>{w.boot.types.map((t) => <option key={t} value={t}>{t === "pdf" ? "PDF" : t[0].toUpperCase() + t.slice(1)}</option>)}</select>
        <select aria-label="Sort results" value={q.sort} onChange={(e) => set({ ...q, sort: e.target.value })}>{[["relevance", "Best match"], ["newest", "Newest"], ["oldest", "Oldest"], ["name", "Name"], ["largest", "Largest"]].map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
        <label>From <input type="date" value={q.from} onChange={(e) => set({ ...q, from: e.target.value })} /></label><label>To <input type="date" value={q.to} onChange={(e) => set({ ...q, to: e.target.value })} /></label>
      </div>
      {state && state !== "loading" && <Problem text={state} retry={() => ask()} />}
      {!rows.length && state === "loading" ? <Loading rows={6} /> : !rows.length && !state ? <Blank art="empty" title="No documents found">{q.q || q.category || q.type || q.from || q.to ? "Try fewer words or clear the filters. Only indexed folders are searched." : "Index a folder from Browse to search it."}</Blank> : (
        <ul className="w-results">{rows.map((f) => <li key={f.path} aria-current={view === f.path}><button className="w-item" onClick={() => setView(f.path)}><Kind ext={f.ext} size={19} /><span className="w-name"><b>{f.name}</b><small title={f.path}>{f.dir}</small>{f.snippet && <Snippet text={f.snippet} />}<span className="w-tags">{[f.categoryName, f.student, f.company, ...f.ids.map((i) => i.value)].filter(Boolean).slice(0, 6).map((t, i) => <i key={i}>{t}</i>)}</span></span><span className="w-side-text"><time>{when(f.modified)}</time><small>{bytes(f.size)}</small></span></button></li>)}</ul>)}
      {next != null && <button className="ctl" disabled={state === "loading"} onClick={() => ask(next)}>Show more</button>}
    </>
  );
}
function Duplicates({ setView }) {
  const [w] = useWorkspace(),
    [, act] = useAction(),
    jobs = w.jobs.filter((j) => j.title === "Find duplicates"),
    done = jobs.find((j) => j.status === "done"),
    groups = useLoad(() => (done ? ws("hub.groups", { id: done.id }) : Promise.resolve([])), [done?.id]),
    list = groups.data || [];
  return (
    <>
      <Box title="Find duplicates" actions={<button className="ctl primary" disabled={jobs.some(isActive)} onClick={() => act("d", () => ws("hub.duplicates"))}><Copy />Compare indexed files</button>}><p>Exact copies are confirmed with SHA-256. Similar documents share most of their text and the same identifiers. Nothing is deleted.</p>{jobs[0] && <JobCard job={jobs[0]} />}</Box>
      {list.map((g, i) => <Box key={i} title={g.kind === "exact" ? count(g.items.length, "exact copy", "exact copies") : count(g.items.length, "similar document")} actions={g.waste > 0 && <small className="w-muted">{bytes(g.waste)} in extra copies</small>}><ul className="w-results">{g.items.map((f, k) => <li key={f.path}><button className="w-item" onClick={() => setView(f.path)}><Kind ext={f.ext} /><span className="w-name"><b>{f.name}</b><small>{f.dir}</small></span><span className="w-side-text"><time>{k === 0 ? "Oldest · " : ""}{when(f.modified)}</time><small>{bytes(f.size)}</small></span></button></li>)}</ul></Box>)}
      {done && !groups.loading && !list.length && <Blank art="calm" title="No duplicates found">Only indexed folders were compared.</Blank>}
    </>
  );
}
const Bars = ({ rows, value, label, text }) => { const max = Math.max(1, ...rows.map(value)); return <ul className="w-bars">{rows.map((r, i) => <li key={i}><span title={label(r)}>{label(r)}</span><i><b style={{ width: (value(r) / max) * 100 + "%" }} /></i><small className="w-num">{text(r)}</small></li>)}</ul>; };
function Overview({ setView }) {
  const [w] = useWorkspace(),
    a = useLoad(() => ws("hub.analytics"), [w.revision]),
    [busy, act] = useAction(),
    { notify, seen } = useShell(),
    d = a.data;
  if (a.error) return <Problem text={a.error} retry={a.reload} />;
  if (!d) return <Loading rows={6} />;
  if (!d.total.n) return <Blank art="empty" title="Nothing is indexed yet">Open a folder in Browse and choose Index this folder.</Blank>;
  return (
    <>
      <div className="w-row"><p className="w-lead"><b>{count(d.total.n, "file")}</b>, {bytes(d.total.bytes)}. Last updated {when(d.total.last).toLowerCase()}.</p><span className="w-push w-row"><button className="ctl" disabled={!!busy} onClick={() => act("c", async () => { const r = await ws("hub.index.check"); notify(r.ok ? "The index passed its integrity check" : "The index is damaged. Ask an administrator to rebuild it.", { tone: r.ok ? "success" : "error" }); })}><ShieldCheck />Check index</button>{w.boot.role === "SUPER_ADMIN" && <button className="ctl" disabled={!!busy || !!w.scan} onClick={() => window.confirm("Clear the search index on this computer? Documents are not changed. Index the folders again afterwards.") && act("b", async () => { await ws("hub.index.rebuild"); a.reload(); notify("The index was cleared. Index the folders again.", { tone: "success" }); })}><RefreshCw />Rebuild index</button>}<button className="ctl" disabled={!!busy || !w.output} title={w.output ? "" : "Choose an output folder in Precision Compress or Document Studio first"} onClick={() => act("r", async () => { const f = await ws("hub.report"); seen(f); notify("Report saved", { tone: "success", action: "Show", run: () => ws("reveal", { path: f }) }); })}><Download />Export Excel</button></span></div>
      <div className="w-grid2">
        <Box title="Document types"><Bars rows={d.categories} value={(r) => r.n} label={(r) => r.name} text={(r) => r.n.toLocaleString("en-IN")} /></Box>
        <Box title="Storage by folder"><Bars rows={d.folders} value={(r) => r.bytes} label={(r) => r.folder} text={(r) => bytes(r.bytes)} /></Box>
        <Box title="Files by month modified"><Bars rows={d.months} value={(r) => r.n} label={(r) => r.month} text={(r) => r.n.toLocaleString("en-IN")} /></Box>
        <Box title="Largest files"><ul className="w-results">{d.largest.map((f) => <li key={f.path}><button className="w-item" onClick={() => setView(f.path)}><Kind ext={f.ext} /><span className="w-name"><b>{f.name}</b><small>{f.dir}</small></span><small className="w-num">{bytes(f.size)}</small></button></li>)}</ul></Box>
      </div>
      {d.attention.length > 0 && <Box title="Files that could not be read"><Table headers={["File", "Folder", "Reason"]} rows={d.attention.map((f) => [f.name, f.dir, f.error || f.status])} /></Box>}
    </>
  );
}
const DONE = { committed: "done", completed: "done", failed: "failed" };
function Recovery({ can }) {
  const [w] = useWorkspace(),
    h = useLoad(() => ws("hub.recovery"), [w.revision]),
    ops = useLoad(() => ws("hub.operations", { limit: 500 }), [w.revision]),
    [q, setQ] = useState(""),
    [ask, confirm] = useState(null),
    [busy, act] = useAction(),
    { notify } = useShell(),
    days = w.boot.config.retentionDays;
  if (h.error) return <Problem text={h.error} retry={h.reload} />;
  const rows = (ops.data || []).filter((o) => (o.name + o.target + o.employee + o.action).toLowerCase().includes(q.toLowerCase()));
  const restore = (o, asNew) => act("r", async () => { const r = await ws("hub.restore", { id: o.id, asNew }); if (r) notify(asNew ? "Restored as a new copy" : "File restored. The replaced version was backed up.", { tone: "success" }); });
  return (
    <>
      <Box title="Backup status" actions={<span className="w-row">{can.restore && <button className="ctl" onClick={() => act("v", () => ws("hub.verify"))}><ShieldCheck />Verify every backup</button>}{w.boot.role === "SUPER_ADMIN" && <button className="ctl" disabled={!days || !!busy} title={days ? "" : "Set an approved retention in DataHub settings first"} onClick={() => act("p", async () => { const r = await ws("hub.purge"); if (r) notify(count(r.removed, "old backup") + " deleted"); })}><Trash2 />Delete old backups</button>}</span>}>
        {!h.data ? <Loading rows={2} /> : <p>{count(h.data.health.backups, "backup")}, {bytes(h.data.health.bytes)}. {days ? "Retention is " + days + " days, applied only when an administrator starts it." : "Backups are kept until an administrator sets a retention period."}{h.data.health.failed > 0 && " " + count(h.data.health.failed, "operation") + " failed without changing a file."}</p>}
        <p className="w-note">These backups are on the same NAS as the workspace. Keep an independent backup and NAS snapshots as well.</p>
        {h.data?.incomplete.length > 0 && <Problem text={count(h.data.incomplete.length, "operation") + " did not finish. Undo them below to return to the previous state."} />}
      </Box>
      <Box title="Operations" actions={<label className="w-find small"><Search size={14} /><input type="search" aria-label="Search operations" placeholder="Search operations" value={q} onChange={(e) => setQ(e.target.value)} /></label>}>
        {ops.error ? <Problem text={ops.error} retry={ops.reload} /> : !ops.data ? <Loading /> : !rows.length ? <Blank art="calm" title="No operations">Copies, renames, replacements and removals in the workspace appear here.</Blank> : (
          <div className="w-table"><table><thead><tr><th>File</th><th>Action</th><th>Date</th><th>Employee</th><th>Status</th><th /></tr></thead><tbody>{rows.slice(0, 300).map((o) => <tr key={o.id}><td title={o.target}><b>{o.name}</b><small className="w-block">{folder(o.target)}</small></td><td>{o.action}</td><td className="w-num">{o.startedAt ? when(o.startedAt) : ""}</td><td>{o.employee || ""}</td><td>{DONE[o.status] ? <Status status={DONE[o.status]} /> : o.status === "rolled-back" ? "Undone" : o.status}</td><td className="w-row">{o.backup && <button className="ctl quiet" disabled={!!busy} onClick={() => restore(o, true)}><RotateCcw />Restore copy</button>}{o.backup && can.restore && <button className="ctl quiet" disabled={!!busy} onClick={() => confirm({ o, kind: "restore" })}>Restore in place</button>}{can.restore && o.status !== "rolled-back" && <button className="ctl quiet" disabled={!!busy} onClick={() => confirm({ o, kind: "undo" })}><Undo2 />Undo</button>}</td></tr>)}</tbody></table></div>)}
      </Box>
      {ask && <Dialog title={ask.kind === "undo" ? "Undo this operation?" : "Replace the current file?"} close={() => confirm(null)} footer={<><button className="ctl" onClick={() => confirm(null)}>Cancel</button><button className="ctl danger" onClick={() => { const { o, kind } = ask; confirm(null); kind === "restore" ? restore(o, false) : act("u", async () => { if (await ws("hub.rollback", { id: o.id })) notify("Operation undone", { tone: "success" }); }); }}>Continue</button></>}><p>{ask.kind === "undo" ? "The " + ask.o.action + " of " + ask.o.name + " will be reversed." : ask.o.name + " will return to the version from " + when(ask.o.startedAt) + ". The current version is backed up first."} Windows will ask you to confirm once more.</p></Dialog>}
    </>
  );
}
export default function DataHub({ input, go, handoff, crumb, settings }) {
  const [w] = useWorkspace(),
    [tab, setTab] = useState(input?.tab || (input?.q ? "search" : "browse")),
    [dir, setDir] = useState(input?.path ? folder(input.path) : ""),
    [view, setView] = useState(input?.path || ""),
    [, act] = useAction();
  useEffect(() => { if (!input) return; if (input.tab) setTab(input.tab); if (input.q != null) setTab("search"); if (input.path) { setView(input.path); } }, [input]);
  useEffect(() => { crumb?.(TABS.find((t) => t[0] === tab)[1]); return () => crumb?.(""); }, [tab]);
  if (w.error) return <Page title="DataHub"><Problem text={w.error} /></Page>;
  if (!w.boot) return <Loading />;
  const can = w.boot.permissions,
    send = (app, files) => (["checker", "extraction", "split"].includes(app) ? handoff(app, files.filter((f) => f.ext === "pdf").map((f) => f.path)) : go(app, { files: files.map((f) => ({ path: f.path, name: f.name, size: f.size, ext: f.ext, folder: false })) }));
  return (
    <Page className="w-hub" title="DataHub" desc="Company documents on the NAS. Original folders are read-only." art="datahub" actions={w.boot.role === "SUPER_ADMIN" && <button className="ctl" onClick={settings}><Users2 />Access settings</button>}>
      <Tabs label="DataHub sections" value={tab} onChange={(t) => { setTab(t); if (t === "analytics" || t === "recovery") setView(""); }} items={TABS} />
      {w.scan && <div className="w-scan"><Progress p={w.scan} live /><span className="w-muted">{count(w.scan.found, "file")} found</span><button className="ctl" onClick={() => act("x", () => ws("hub.scan.stop"))}><Square />Stop scan</button></div>}
      <div className={"w-hub-body" + (view ? " open" : "")}>
        <div className="w-main">
          {tab === "browse" && <Browse {...{ dir, setDir, setView, send, can }} />}
          {tab === "search" && <Find first={input?.q} {...{ view, setView }} />}
          {tab === "duplicates" && <Duplicates setView={setView} />}
          {tab === "analytics" && <Overview setView={(p) => setView(p)} />}
          {tab === "recovery" && <Recovery can={can} />}
          {["browse", "recovery"].includes(tab) && <AppJobs app="datahub" title="DataHub jobs" limit={3} />}
        </div>
        {view && <Preview key={view} path={view} close={() => setView("")} onSend={send} change={can.hubWrite} />}
      </div>
    </Page>
  );
}
