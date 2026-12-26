import React, { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleAlert, FileSpreadsheet, Folder, FolderOpen, FolderPlus, Hand, Import, Info, Layers, Play, Plus, Radio, Save, ScanSearch, Timer, Trash2 } from "lucide-react";
import { Blank, Box, Dialog, Loading, Problem, useAction, useShell } from "../parts.jsx";
import { base, count, useWorkspace, ws } from "../ws.js";
import { Choice, Chips, Field, Kind, Pick, Tick, colsOf, paths, sheetNames } from "./common.jsx";
import { RulesStep, SchemaStep, SheetTabs } from "./Schema.jsx";
import { CombinePreview } from "./Combine.jsx";

export const STEPS = [["start", "Name and template"], ["sources", "Source folders"], ["dest", "Destination workbook"], ["schema", "Sheets and columns"], ["rules", "Rules"], ["keys", "Keys and policies"], ["schedule", "Schedule"], ["preview", "Preview and start"]];
/** "Combine as they are" needs no sheets, columns, rules or keys: the sources' own layout is kept. */
export const COMBINE_STEPS = [["start", "Name and template"], ["sources", "Source folders"], ["dest", "Combined workbook"], ["schedule", "Schedule"], ["preview", "Preview and start"]];
const ALL_STEPS = STEPS;
const KINDS = [["combine", "Combine as they are", "Every sheet keeps its own columns and data. Sheets with the same name are added one below the other. Nothing is changed.", Layers], ["master", "Keyed master (SD and ASD)", "Records are matched by a key such as Maxess Code, checked with rules and sorted into fixed sheets.", FileSpreadsheet]];
/** create may answer with the project, or with { project, note } when it had to fall back from the DataHub workspace. */
export const unwrap = (r) => (r && r.project && !r.id ? { project: r.project, note: r.note || r.project.note || "" } : { project: r, note: r?.note || "" });

/* ---- Steps ---- */
function Start({ p, set, edit, templates, template, setTemplate }) {
  const word = (id) => (id === "combine" ? "Recommended. Every sheet keeps its own columns and data; sheets with the same name are added one below the other. Nothing to set up." : id === "blank" ? "Start with no sheet and add your own." : "SD and ASD sheets with the usual columns, keys and Aadhaar rules.");
  const list = (templates?.length ? templates : [{ id: "combine", title: "Combine as they are" }, { id: "sd-asd", title: "SD and ASD" }, { id: "blank", title: "Blank" }]).map((t) => [t.id, t.title, word(t.id), t.id === "combine" ? Layers : t.id === "blank" ? Plus : FileSpreadsheet]);
  return (
    <Box title="Project">
      <Field label="Project name" hint="For example the batch or the academic year."><input autoFocus value={p.name || ""} maxLength={80} onChange={(e) => set((x) => ({ ...x, name: e.target.value }))} /></Field>
      {!edit && !p.id && <div className="w-field"><span>Start from</span><Choice label="Template" value={template} onChange={setTemplate} list={list} /></div>}
      {p.id && <div className="w-field"><span>How to combine</span><Choice label="How to combine" value={p.kind === "combine" ? "combine" : "master"} onChange={(v) => set((x) => ({ ...x, kind: v }))} list={KINDS} />
        {p.kind !== "combine" && !(p.sheets || []).length && <small>A keyed master needs at least one sheet with columns. Add them in the next steps.</small>}</div>}
    </Box>
  );
}
const PathRow = ({ path, icon: Icon = Folder, children }) => <li><Icon size={17} className="is-dir" /><span className="w-name" title={path}><b>{base(path) || path}</b><small>{path}</small></span>{children}</li>;
function Sources({ p, set, act, busy, reveal }) {
  const [w] = useWorkspace(), [typed, type] = useState(""), list = p.sources || [];
  const add = (more) => set((x) => { const have = new Set((x.sources || []).map((s) => s.path.toLowerCase())); return { ...x, sources: [...(x.sources || []), ...more.filter((y) => !have.has(y.toLowerCase())).map((y) => ({ path: y, recursive: true }))] }; });
  const put = (i, patch) => set((x) => ({ ...x, sources: x.sources.map((s, k) => (k === i ? { ...s, ...patch } : s)) }));
  return (
    <Box title="Folders to watch" actions={<button className="ctl" disabled={!!busy} onClick={() => act("pick", async () => add(paths(await ws("sync.pick", { kind: "folder" }))))}><FolderPlus />Add folder</button>}>
      <p className="w-muted">Every Excel workbook in these folders is read, on this computer or on the NAS. Source files are only read, never changed.{w.boot?.config.workspace ? " DataHub workspace: " + w.boot.config.workspace : ""}</p>
      {!list.length ? <Blank icon={Folder} title="No folder yet">Add a folder, or type a NAS path below.</Blank> : (
        <ul className="w-files sy-paths">{list.map((s, i) => (
          <PathRow key={s.path + i} path={s.path}>
            <Tick label="Include subfolders" checked={s.recursive !== false} onChange={(e) => put(i, { recursive: e.target.checked })} />
            <button className="ctl quiet" disabled={!!busy} onClick={() => act("pick", async () => { const [x] = paths(await ws("sync.pick", { kind: "folder" })); if (x) put(i, { path: x }); })}>Change</button>
            <button className="ctl quiet" disabled={!!busy || !p.id} onClick={() => reveal(s.path)}><FolderOpen />Open folder</button>
            <button className="ctl quiet" aria-label={"Remove " + s.path} onClick={() => set((x) => ({ ...x, sources: x.sources.filter((_, k) => k !== i) }))}><Trash2 /></button>
          </PathRow>
        ))}</ul>
      )}
      <form className="w-row" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { add([typed.trim()]); type(""); } }}>
        <input className="w-grow" aria-label="Folder path" placeholder="\\NAS\Share\Batch 2026 or Z:\Folder" value={typed} onChange={(e) => type(e.target.value)} spellCheck={false} />
        <button className="ctl" disabled={!typed.trim()}><Plus />Add path</button>
      </form>
    </Box>
  );
}
function Destination({ p, set, act, busy, reveal, save }) {
  const { notify } = useShell(), pick = () => act("pick", async () => { const [x] = paths(await ws("sync.pick", { kind: "destination" })); if (x) set((y) => ({ ...y, destination: x })); });
  return (
    <div className="sy-stack">
      <Box title="Master workbook">
        <p className="w-muted">{p.kind === "combine" ? "The combined workbook, with one worksheet for each sheet name found in the sources and a Source Files sheet." : "The combined workbook, with one worksheet for each destination."} It is written to a temporary file, checked, and only then replaces the old one. Earlier versions are kept.</p>
        {p.destination ? <ul className="w-files sy-paths"><PathRow path={p.destination} icon={FileSpreadsheet}>
          <button className="ctl quiet" disabled={!!busy} onClick={pick}>Change</button>
          <button className="ctl quiet" disabled={!!busy || !p.id} onClick={() => reveal(p.destination)}><FolderOpen />Open folder</button>
        </PathRow></ul> : <button className="ctl primary" disabled={!!busy} onClick={pick}><FileSpreadsheet />Choose where to save</button>}
      </Box>
      {p.kind !== "combine" && <Box title="Template workbook (optional)">
        <p className="w-muted">A workbook with the headings, column widths and formats you want. Its columns can be imported into the sheets.</p>
        <div className="w-row">
          {p.template ? <span className="w-name" title={p.template}><b>{base(p.template)}</b><small>{p.template}</small></span> : <span className="w-muted w-grow">No template</span>}
          <button className="ctl" disabled={!!busy} onClick={() => act("pick", async () => { const [x] = paths(await ws("sync.pick", { kind: "workbook" })); if (x) set((y) => ({ ...y, template: x })); })}><FileSpreadsheet />{p.template ? "Change" : "Choose template"}</button>
          {p.template && <button className="ctl" disabled={!!busy} onClick={() => act("import", async () => { await save(); const r = unwrap(await ws("sync.schema.import", { id: p.id, file: p.template })); set(() => r.project); notify("Columns imported from " + base(p.template) + ". Check them in the next step.", { tone: "success" }); })}><Import />Import columns</button>}
          {p.template && <button className="ctl quiet" onClick={() => set((y) => ({ ...y, template: "" }))}>Remove</button>}
        </div>
      </Box>}
    </div>
  );
}
function Keys({ p, set }) {
  const [at, show] = useState(0), sheets = p.sheets || [], i = Math.max(0, Math.min(at, sheets.length - 1)), s = sheets[i];
  const putKey = (name, on) => set((x) => ({ ...x, sheets: x.sheets.map((y, k) => (k === i ? { ...y, key: on ? [...(y.key || []), name] : (y.key || []).filter((n) => n !== name) } : y)) }));
  return (
    <div className="sy-stack">
      <Box title="Business key">
        <p className="w-muted">The column or columns that identify one student in a sheet, for example Maxess Code. Records with the same key are one record.</p>
        {!s ? <p className="w-muted">Add a destination sheet first.</p> : <><SheetTabs p={p} at={i} show={show} />
          <div className="w-checks">{(s.columns || []).map((c) => <Tick key={c.name} label={c.name} checked={(s.key || []).includes(c.name)} onChange={(e) => putKey(c.name, e.target.checked)} />)}</div>
          {!(s.key || []).length && <p className="w-wait">Without a key every row is added as new, and duplicates cannot be found.</p>}</>}
        <Field label="Columns that tell the sheets apart in a mixed sheet" hint="For example Program or Course."><Chips label="Program columns" value={p.programColumn || []} onChange={(v) => set((x) => ({ ...x, programColumn: v }))} /></Field>
      </Box>
      <Box title="How the master is updated">
        <Choice label="Update mode" value={p.mode || "upsert"} onChange={(v) => set((x) => ({ ...x, mode: v }))} list={[["upsert", "Add and update", "New keys are added, known keys are updated. Recommended."], ["append", "Add only", "Only new keys are added; existing records never change."], ["update", "Update only", "Only known keys are updated; new keys are reported."], ["full", "Rebuild every time", "The master is built again from the sources on each sync."]]} />
      </Box>
      <Box title="Policies">
        <div className="w-params">
          <Field label="Same key in two sources"><Pick value={p.duplicates || "flag"} list={[["flag", "Show for review"], ["first", "Keep the first found"], ["latest", "Keep the newest file"], ["priority", "Use the folder priority"]]} onChange={(v) => set((x) => ({ ...x, duplicates: v }))} /></Field>
          <Field label="Invalid rows"><Pick value={p.invalid || "quarantine"} list={[["quarantine", "Keep them out and list them"], ["block", "Stop publishing until fixed"], ["approve", "Publish them, marked"]]} onChange={(v) => set((x) => ({ ...x, invalid: v }))} /></Field>
          <Field label="Rows that disappear from a source"><Pick value={p.deletion || "review"} list={[["review", "Ask before removing"], ["remove", "Remove from the master"], ["keep", "Keep in the master"]]} onChange={(v) => set((x) => ({ ...x, deletion: v }))} /></Field>
        </div>
        {p.duplicates === "priority" && <Field label="Folder priority" hint="One path or part of a path per line. Earlier lines win."><textarea rows={4} value={(p.priority || []).join("\n")} onChange={(e) => set((x) => ({ ...x, priority: e.target.value.split("\n") }))} onBlur={() => set((x) => ({ ...x, priority: (x.priority || []).map((y) => y.trim()).filter(Boolean) }))} spellCheck={false} /></Field>}
        <p className="w-muted">A missing file while its folder or the NAS cannot be reached counts as offline, never as deleted.</p>
      </Box>
    </div>
  );
}
function Schedule({ p, set }) {
  const s = p.schedule || {}, put = (patch) => set((x) => ({ ...x, schedule: { ...x.schedule, ...patch } }));
  return (
    <Box title="When to sync">
      <Choice label="Schedule" value={s.mode || "live"} onChange={(v) => put({ mode: v })} list={[["live", "Live", "Changes are picked up as soon as a file is saved and stable.", Radio], ["interval", "Every few minutes", "Look for changes at a fixed interval.", Timer], ["manual", "Only when I ask", "Nothing runs until you select Sync now.", Hand]]} />
      <div className="w-params">
        {s.mode === "interval" && <Field label="Every" hint="Minutes"><input type="number" min={1} max={1440} value={s.minutes ?? 15} onChange={(e) => put({ minutes: Number(e.target.value) || 1 })} /></Field>}
        {s.mode !== "manual" && <Field label="Check NAS folders every" hint="Seconds. NAS shares do not always report changes, so they are also checked regularly."><input type="number" min={5} max={3600} value={s.poll ?? 30} onChange={(e) => put({ poll: Number(e.target.value) || 30 })} /></Field>}
      </div>
    </Box>
  );
}
function Preview({ p, act, busy, save, run, setRun }) {
  const names = sheetNames(p), [scan, setScan] = useState(null), [error, fail] = useState(""), [dest, choose] = useState(names[0] || ""), [rows, setRows] = useState(null);
  const go = () => act("scan", async () => { fail(""); setRows(null); try { await save(); setScan(await ws("sync.scan", { id: p.id })); } catch (e) { fail(e.message); } });
  useEffect(() => { if (!scan || !dest) return; let live = true; setRows(null); ws("sync.preview", { id: p.id, dest, at: 0, n: 20, filter: "all", search: "" }).then((r) => live && setRows(r), (e) => live && setRows({ error: e.message })); return () => { live = false; }; }, [scan, dest]);
  const files = scan?.files || [], sheets = files.flatMap((f) => f.sheets || []), by = sheets.reduce((m, s) => ({ ...m, [s.kind || "review"]: (m[s.kind || "review"] || 0) + 1 }), {});
  return (
    <div className="sy-stack">
      <Box title="Preview" actions={<button className="ctl" disabled={!!busy} onClick={go}><ScanSearch />{scan ? "Scan again" : "Scan the sources"}</button>}>
        {error ? <Problem text={error} retry={go} /> : busy === "scan" ? <Loading rows={3} label="Reading the workbooks" /> : !scan ? <p className="w-muted">The project is saved, then the source folders are read to show how sheets are recognised and how the first records will look. Nothing is written yet.</p> : <>
          <p>{count(files.length, "workbook")} with {count(sheets.length, "sheet")}.</p>
          <div className="w-row">{Object.entries(by).map(([k, n]) => <span key={k} className="w-row"><Kind kind={k} /><span className="w-num">{n}</span></span>)}</div>
          {by.review > 0 && <p className="w-wait">{count(by.review, "sheet")} could not be recognised with certainty. You can decide in Workbooks after saving.</p>}
        </>}
      </Box>
      {scan && names.length > 0 && <Box title="First records">
        <SheetTabs p={p} at={names.indexOf(dest)} show={(i) => choose(names[i])} />
        {!rows ? <Loading rows={3} /> : rows.error ? <Problem text={rows.error} /> : !rows.total ? <p className="w-muted">No record for {dest} yet.</p> : (
          <div className="w-table sy-mini"><table aria-label={"First records of " + dest}><thead><tr>{colsOf(rows.columns).map((c) => <th key={c.name}>{c.name}</th>)}</tr></thead>
            <tbody>{(rows.rows || []).map((r, i) => <tr key={i}>{(Array.isArray(r) ? r : r.v || r.values || colsOf(rows.columns).map((c) => r[c.name])).map((v, k) => <td key={k}>{v == null ? "" : String(v)}</td>)}</tr>)}</tbody></table></div>
        )}
      </Box>}
      <Box title="Start"><Tick label="Run the first sync as soon as the project is saved" checked={run} onChange={(e) => setRun(e.target.checked)} /></Box>
    </div>
  );
}

/* ---- The wizard ---- */
/**
 * New project or project settings. A new project is created on the first step; after that every Next saves, so the desktop
 * validates the project step by step. In settings any step can be opened directly.
 */
export default function Wizard({ start, edit, templates, back, done, removed, first = 0 }) {
  const [p, put] = useState(start || { name: "" }), [step, go] = useState(first), [dirty, mark] = useState(false), [template, setTemplate] = useState(templates?.[0]?.id || "sd-asd"), [note, setNote] = useState(start?.note || ""), [run, setRun] = useState(true), [asking, ask] = useState(false), [busy, act] = useAction(), { notify, guard } = useShell();
  const set = (f) => { put(f); mark(true); };
  useEffect(() => { guard.current = dirty ? () => window.confirm("Leave without saving the project changes?") : null; return () => { guard.current = null; }; }, [dirty]);
  const save = async (extra = {}) => { if (!p.id) return p; const r = unwrap(await ws("sync.project.save", { project: { ...p, ...extra } })); put(r.project); mark(false); if (r.note) setNote(r.note); return r.project; };
  const reveal = (path) => act("reveal", () => ws("sync.reveal", { id: p.id, file: path }));
  const next = () => act("next", async () => {
    if (!p.id) { const r = unwrap(await ws("sync.project.create", { name: p.name.trim(), template })); put(r.project); setNote(r.note); mark(false); go(1); return; }
    await save(); go(step + 1);
  });
  const combining = (p.id ? p.kind : template) === "combine", STEPS = combining ? COMBINE_STEPS : ALL_STEPS;
  useEffect(() => { if (step >= STEPS.length) go(STEPS.length - 1); }, [STEPS.length]); // the kind changed to one with fewer steps
  const ready = p.destination && (p.sources || []).length && (combining || (p.sheets || []).length);
  const finish = () => act("finish", async () => { const x = await save({ active: true }); guard.current = null; if (run) await ws("sync.run", { id: x.id }); notify(run ? "Project saved. The first sync has started." : "Project saved.", { tone: "success" }); done(x, run); });
  const pr = { p, set, act, busy, reveal, save }, name = STEPS[Math.min(step, STEPS.length - 1)][0], can = name !== "start" || (p.name || "").trim();
  return (
    <div className="c-page c-library sy-wizard">
      <nav className="c-rail" aria-label="Steps">
        <button onClick={back}><span className="w-row"><ArrowLeft size={15} />{edit ? "Back to project" : "All projects"}</span></button>
        {STEPS.map(([id, t], i) => <button key={id} aria-current={step === i ? "step" : undefined} disabled={(!p.id && i > 0) || !!busy} onClick={() => act("go", async () => { if (dirty) await save(); go(i); })}><span className="w-row"><i className="w-step">{i < step ? <Check size={11} /> : i + 1}</i>{t}</span></button>)}
      </nav>
      <div className="c-main sy-stack">
        <header className="w-row sy-head"><div><h2>{edit ? "Project settings" : "New Excel Sync project"}</h2><p className="w-muted">Step {step + 1} of {STEPS.length}: {STEPS[step][1]}</p></div>{dirty && <span className="w-status warn w-push">Not saved</span>}</header>
        {note && <p className="w-note"><Info size={15} />{note}</p>}
        {name === "start" && <Start {...pr} edit={edit} templates={templates} template={template} setTemplate={setTemplate} />}
        {name === "sources" && <Sources {...pr} />}
        {name === "dest" && <Destination {...pr} />}
        {name === "schema" && <SchemaStep {...pr} />}
        {name === "rules" && <RulesStep {...pr} />}
        {name === "keys" && <Keys {...pr} />}
        {name === "schedule" && <Schedule {...pr} />}
        {name === "preview" && (combining ? <><CombinePreview {...pr} /><Box title="Start"><Tick label="Combine the workbooks as soon as the project is saved" checked={run} onChange={(e) => setRun(e.target.checked)} /></Box></> : <Preview {...pr} run={run} setRun={setRun} />)}
        {step === STEPS.length - 1 && !ready && <p className="w-wait"><CircleAlert size={13} /> {combining ? "A source folder and a combined workbook are needed." : "A source folder, a destination workbook and at least one sheet are needed."}</p>}
        <footer className="w-row sy-foot">
          {step > 0 && <button className="ctl" disabled={!!busy} onClick={() => go(step - 1)}><ArrowLeft />Back</button>}
          {edit && <button className="ctl quiet danger" disabled={!!busy} onClick={() => ask(true)}><Trash2 />Delete project</button>}
          <span className="w-push w-row">
            {edit && p.id && <button className="ctl" disabled={!dirty || !!busy} onClick={() => act("save", async () => { await save(); notify("Project saved.", { tone: "success" }); })}><Save />Save changes</button>}
            {step < STEPS.length - 1 ? <button className="ctl primary" disabled={!can || !!busy} onClick={next}>{!p.id ? "Create and continue" : "Save and continue"}<ArrowRight /></button>
              : <button className="ctl primary" disabled={!!busy || !ready} onClick={finish}><Play />{edit ? "Save and activate" : "Save and start"}</button>}
          </span>
        </footer>
      </div>
      {asking && <Dialog title="Delete this project?" close={() => ask(false)} footer={<><button className="ctl" onClick={() => ask(false)}>Cancel</button><button className="ctl primary danger" disabled={!!busy} onClick={() => act("remove", async () => { await ws("sync.project.remove", { id: p.id }); guard.current = null; ask(false); notify("Project deleted. The master workbook and its versions stay where they are.", { tone: "success" }); removed(); })}><Trash2 />Delete</button></>}>
        <p>{p.name} stops syncing and its settings and history are removed. Source workbooks and the master workbook are not deleted.</p>
      </Dialog>}
    </div>
  );
}
