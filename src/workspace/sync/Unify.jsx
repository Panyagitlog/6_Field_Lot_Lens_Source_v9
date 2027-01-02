import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronDown, CircleAlert, FileSpreadsheet, FileText, FileWarning, Folder, FolderOpen, FolderPlus, History as HistoryIcon, House, Layers, Play, Plus, RefreshCw, Save, Settings2, SlidersHorizontal, Sparkles, OctagonX, Trash2, X } from "lucide-react";
import { Box, Dialog, Loading, Problem, Tabs, useAction, useShell } from "../parts.jsx";
import { base, count, useLoad, useWorkspace, ws } from "../ws.js";
import { Chips, Field, Pick, State, Tick, num, paths, stamp } from "./common.jsx";
import { History } from "./Views.jsx";

/**
 * Template projects (desktop: sync/unify.cjs), made for employees who only know basic Excel. One page sets everything up
 * and saves by itself; afterwards one page shows the state, what needs a decision, and opens the combined workbook.
 */
const TYPES = [["text", "Text"], ["number", "Number"], ["decimal", "Decimal"], ["date", "Date"], ["aadhaar", "Aadhaar number"], ["mobile", "Mobile number"], ["email", "Email"], ["currency", "Currency"], ["percentage", "Percentage"], ["alphanumeric", "Alphanumeric"], ["custom", "Custom format"]];
const DATES = ["DD/MM/YYYY", "DD-MM-YYYY", "DD.MM.YYYY", "DD-MMM-YYYY", "MM/DD/YYYY", "YYYY-MM-DD"];
const CASES = [["", "Keep as typed"], ["upper", "UPPER CASE"], ["lower", "lower case"], ["title", "Title Case"]];
const TESTS = [["", "No extra check"], ["starts", "Starts with"], ["ends", "Ends with"], ["contains", "Contains"], ["oneof", "Is one of (a, b, c)"], ["mask", "Has the format"], ["min", "Is at least"], ["max", "Is at most"]];
const CHECKS = [["duplicates", "Highlight duplicate rows", "duplicate"], ["missing", "Highlight missing mandatory data", "missing"], ["aadhaar", "Highlight invalid Aadhaar numbers", "invalid"], ["date", "Highlight incorrect date formats", "invalid"], ["mobile", "Highlight invalid mobile numbers", "invalid"], ["invalid", "Highlight other invalid values", "invalid"], ["conflicts", "Detect conflicting records", "conflict"], ["spaces", "Remove extra spaces automatically", ""]];
const COLOURS = [["duplicate", "Duplicate", "Yellow"], ["invalid", "Invalid data", "Red"], ["missing", "Missing mandatory data", "Orange"], ["conflict", "Conflicting data", "Purple"]];
const Swatch = ({ kind }) => <i className={"su-swatch " + kind} aria-hidden />;
const MASK = "# is a digit, @ is a letter, * is a letter or a digit. Example: AB#### accepts AB1234.";

/** The columns of both output sheets as one list. A rule that is changed here holds for both sheets. */
const columnsOf = (p) => [...new Map((p.sheets || []).flatMap((s) => s.columns.map((c) => [c.name, c]))).values()];
const onlyIn = (p, name) => { const l = p.sheets.filter((s) => s.columns.some((c) => c.name === name)); return l.length === p.sheets.length ? "" : l.map((s) => s.name).join(", "); };
const patchColumn = (p, name, patch) => ({ ...p, sheets: p.sheets.map((s) => ({ ...s, columns: s.columns.map((c) => (c.name === name ? { ...c, ...patch, by: patch.by || "you" } : c)) })) });

function More({ c, set, close }) {
  const [d, put] = useState(c), up = (x) => put((o) => ({ ...o, ...x })), low = d.min && d.max && Number(d.min) > Number(d.max);
  return (
    <Dialog title={"More rules: " + c.name} close={close} footer={<><button className="ctl" onClick={close}>Cancel</button><button className="ctl primary" disabled={!!low} onClick={() => { set({ min: Number(d.min) || 0, max: Number(d.max) || 0, default: d.default, test: d.test, verhoeff: d.verhoeff, aliases: d.aliases }); close(); }}><Check />Use these rules</button></>}>
      <div className="sy-stack">
        <div className="sy-grid3">
          <Field label="Shortest length" hint="Characters. Empty means no limit."><input type="number" min="0" value={d.min || ""} onChange={(e) => up({ min: e.target.value })} /></Field>
          <Field label="Longest length" hint={low ? "Must not be smaller than the shortest length." : "Characters. Empty means no limit."}><input type="number" min="0" value={d.max || ""} onChange={(e) => up({ max: e.target.value })} /></Field>
          {d.type !== "aadhaar" && <Field label="Default value" hint="Filled in when the cell is empty."><input value={d.default} maxLength={500} onChange={(e) => up({ default: e.target.value })} /></Field>}
        </div>
        <div className="sy-grid3">
          <Field label="Extra check"><Pick value={d.test.op} list={TESTS} onChange={(op) => up({ test: { ...d.test, op } })} /></Field>
          {d.test.op && <Field label="Value" hint={d.test.op === "mask" ? MASK : ""}><input value={d.test.value} onChange={(e) => up({ test: { ...d.test, value: e.target.value } })} /></Field>}
        </div>
        {d.type === "aadhaar" && <Tick label="Also check the last digit (Verhoeff)" hint="Finds typing mistakes in Aadhaar numbers. The check runs on this computer." checked={d.verhoeff} onChange={(e) => up({ verhoeff: e.target.checked })} />}
        <div className="w-field"><span>Other names of this column in the input workbooks</span><Chips label="Other names" value={d.aliases} onChange={(aliases) => up({ aliases })} /></div>
      </div>
    </Dialog>
  );
}
const extras = (c) => [c.min && c.max && c.min === c.max ? c.min + " characters" : c.min && c.max ? c.min + " to " + c.max + " characters" : c.min ? "at least " + c.min : c.max ? "at most " + c.max : "", c.default ? "default " + c.default : "", c.test.op ? "extra check" : "", c.verhoeff ? "last digit checked" : ""].filter(Boolean).join(", ");

/** Step 3: one line per template column, with the suggested rules ready to change. */
function Rules({ p, set, thinking, note }) {
  const [more, open] = useState(""), l = columnsOf(p), c = l.find((x) => x.name === more), put = (name, patch) => set((x) => patchColumn(x, name, patch));
  return (
    <>
      <p className="w-muted">The rules were suggested from the column names. Change anything that is not right. {thinking && <span className="su-think" role="status"><Sparkles size={13} />The local AI is looking at the names it can help with</span>}{note && !thinking && <small role="status">The local AI could not help this time, so columns with unknown names are set to Text. {note}</small>}</p>
      <div className="w-table su-rules"><table aria-label="Column rules">
        <thead><tr><th>Column</th><th>Data type</th><th>Format</th><th>Mandatory</th><th title="Together, these columns identify one student. Used to find duplicates and conflicting data.">Unique ID</th><th title="Highlight rows that repeat a value of this column">Find duplicates</th><th>Remove spaces</th><th>Letters</th><th>More</th></tr></thead>
        <tbody>{l.map((x) => { const n = x.name, box = (k, label) => <input type="checkbox" aria-label={label + ": " + n} checked={x[k]} onChange={(e) => put(n, { [k]: e.target.checked })} />, only = onlyIn(p, n); return (
          <tr key={n}><th scope="row"><b>{n}</b>{only && <small>Only in {only}</small>}{x.by === "ai" && <small className="su-ai"><Sparkles size={11} />Suggested by the local AI</small>}</th>
            {x.serial ? <td colSpan={8} className="w-muted">Numbered automatically: 1, 2, 3 …</td> : <>
              <td><Pick aria-label={"Data type: " + n} value={x.type} list={TYPES} onChange={(type) => put(n, { type, ...(type === "custom" && !x.mask ? { mask: "####" } : {}), ...(type === "aadhaar" ? { default: "" } : {}) })} /></td>
              <td>{x.type === "date" ? <Pick aria-label={"Date format: " + n} value={x.date} list={DATES} onChange={(date) => put(n, { date })} /> : x.type === "custom" ? <input aria-label={"Custom format: " + n} title={MASK} value={x.mask} onChange={(e) => put(n, { mask: e.target.value })} /> : <small className="w-muted">{x.type === "aadhaar" ? "12 digits, kept as text" : x.type === "mobile" ? "10 digits" : x.type === "percentage" ? "85%" : x.type === "number" ? "Whole number" : "–"}</small>}</td>
              <td className="su-tick">{box("required", "Mandatory")}</td><td className="su-tick">{box("unique", "Unique ID")}</td><td className="su-tick">{box("duplicate", "Find duplicates")}</td><td className="su-tick">{box("spaces", "Remove spaces")}</td>
              <td><Pick aria-label={"Letters: " + n} value={x.case} list={CASES} onChange={(v) => put(n, { case: v })} /></td>
              <td><button className="ctl quiet" aria-label={"More rules: " + n} title={extras(x) || "Length, default value and extra checks"} onClick={() => open(n)}><SlidersHorizontal />{extras(x) ? "Set" : ""}</button></td>
            </>}</tr>); })}</tbody>
      </table></div>
      {c && <More c={c} set={(patch) => put(c.name, patch)} close={() => open("")} />}
    </>
  );
}

/** Groups of columns that together make a duplicate, for example Company Name + Enrollment Number. */
function Combos({ p, set }) {
  const [pick, put] = useState([]), names = columnsOf(p).filter((c) => !c.serial).map((c) => c.name), list = p.combos || [], left = names.filter((n) => !pick.includes(n));
  return (
    <div className="su-combos">
      <span>Also a duplicate when all of these are the same:</span>
      {list.length > 0 && <ul>{list.map((g, i) => <li key={i} className="sy-chip">{g.join(" + ")}<button type="button" aria-label={"Remove " + g.join(" + ")} onClick={() => set((x) => ({ ...x, combos: x.combos.filter((_, k) => k !== i) }))}><X size={12} /></button></li>)}</ul>}
      <div className="w-row">{pick.map((n) => <span key={n} className="sy-chip">{n}<button type="button" aria-label={"Take out " + n} onClick={() => put(pick.filter((y) => y !== n))}><X size={12} /></button></span>)}
        <Pick aria-label="Add a column to the combination" value="" empty={pick.length ? "+ another column" : "Choose a column"} list={left} disabled={pick.length >= 6} onChange={(n) => n && put([...pick, n])} />
        <button className="ctl" disabled={!pick.length} onClick={() => { const k = [...pick].sort().join("|"); if (!list.some((g) => [...g].sort().join("|") === k)) set((x) => ({ ...x, combos: [...(x.combos || []), pick] })); put([]); }}><Plus />Add</button></div>
    </div>
  );
}
function Advanced({ p, set, remove }) {
  const word = (name, k, v) => set((x) => ({ ...x, sheets: x.sheets.map((s) => (s.name === name ? { ...s, match: { ...s.match, [k]: v } } : s)) })), src = p.sources?.[0], [busy, act] = useAction();
  return (
    <details className="w-box su-more"><summary><ChevronDown size={16} />Advanced Settings<small>Optional. Most projects do not need them.</small></summary>
      <div className="sy-stack">
        <div className="sy-grid3">
          <Field label="Project name"><input value={p.name} maxLength={80} onChange={(e) => set((x) => ({ ...x, name: e.target.value }))} /></Field>
          <Field label="Look for changes every" hint="Changes on this computer are noticed at once. This covers network folders."><Pick value={String(p.schedule?.poll || 30)} list={[["10", "10 seconds"], ["30", "30 seconds"], ["60", "1 minute"], ["300", "5 minutes"], ["900", "15 minutes"]]} onChange={(v) => set((x) => ({ ...x, schedule: { ...x.schedule, poll: Number(v) } }))} /></Field>
        </div>
        {src && <Tick label="Include subfolders of the input folder" checked={src.recursive !== false} onChange={(e) => set((x) => ({ ...x, sources: x.sources.map((s) => ({ ...s, recursive: e.target.checked })) }))} />}
        <Tick label="Find rows that are completely the same" checked={p.wholeRow !== false} onChange={(e) => set((x) => ({ ...x, wholeRow: e.target.checked }))} />
        <Tick label="Leave out exact copies of a row" hint="Off: copies stay in the combined workbook and are highlighted. On: only the first of completely identical rows is kept, and the others are listed in the error report." checked={p.dropCopies === true} onChange={(e) => set((x) => ({ ...x, dropCopies: e.target.checked }))} />
        {(p.sheets || []).map((s) => <div key={s.name} className="sy-two"><div className="w-field"><span>Sheet and file names that mean {s.name}</span><Chips label={"Names that mean " + s.name} value={s.match.names} onChange={(v) => word(s.name, "names", v)} /></div><div className="w-field"><span>Program values that mean {s.name}</span><Chips label={"Programs that mean " + s.name} value={s.match.programs} onChange={(v) => word(s.name, "programs", v)} /></div></div>)}
        <div className="w-field"><span>Folder for earlier versions</span><span className="w-row"><small>{p.backups || "Beside the combined workbook"}</small><button className="ctl" disabled={!!busy} onClick={() => act("b", async () => { const [f] = paths(await ws("sync.pick", { kind: "folder" })); if (f) set((x) => ({ ...x, backups: f })); })}><FolderOpen />Choose</button>{p.backups && <button className="ctl quiet" onClick={() => set((x) => ({ ...x, backups: "" }))}><X />Use the usual place</button>}</span></div>
        {p.id && <div><button className="ctl quiet danger" onClick={remove}><Trash2 />Remove this project</button></div>}
      </div>
    </details>
  );
}

const Step = ({ n, done, title, hint, children, action }) => <section className="w-box su-step" aria-label={title} data-done={done || undefined}><i className="su-n">{done ? <Check size={15} /> : n}</i><div><header><div><h2>{title}</h2>{hint && <p className="w-muted">{hint}</p>}</div>{action}</header>{children}</div></section>;
const Place = ({ path, icon: Icon = Folder, note }) => <p className="su-place" title={path}><Icon size={17} className="is-dir" /><span className="w-name"><b>{base(path) || path}</b><small>{path}</small></span>{note}</p>;

/** The whole setup on one page. A project that has not started yet saves itself; a running one is changed with Save changes. */
function ProjectViews({ value, onChange }) {
  const moveFocus = event => {
    const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    const next = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 }[event.key];
    if (next === undefined || index < 0) return;
    event.preventDefault();
    tabs[next].focus();
  };
  return <div className="su-views" onKeyDown={moveFocus}>
    <Tabs label="Project views" value={value} onChange={key => key !== value && onChange(key)}
      items={[["overview", "Overview", House], ["history", "History", HistoryIcon], ["settings", "Settings", Settings2]]} />
  </div>;
}

export function Setup({ start, back, done, removed, other, made, go }) {
  const [p, put] = useState(start || null), [busy, act] = useAction(), [files, setFiles] = useState(null), [thinking, think] = useState(false), [aiNote, setAi] = useState(""), [state, tell] = useState({ text: "", bad: false }), [dirty, mark] = useState(false), { notify, guard } = useShell(), now = useRef(p), timer = useRef(null), version = useRef(0), alive = useRef(true);
  now.current = p; const running = !!start?.active;
  const set = (f) => { version.current++; mark(true); put((now.current = typeof f === "function" ? f(now.current) : f)); }; // At once, so that a save in the same step has it.
  const accept = (x) => { version.current++; now.current = x; put(x); mark(false); };
  const store = async (patch = {}) => { clearTimeout(timer.current); const v = version.current, x = await ws("sync.project.save", { project: { ...now.current, ...patch } }); if (v === version.current) { mark(false); if (Object.keys(patch).length) { now.current = x; put(x); } } return x; };
  const ensure = async () => { if (now.current) return now.current; const r = await ws("sync.project.create", { name: "Combined Master", template: "template" }); accept(r.project); made?.(r.project.id); return r.project; }; // Remembered at once: opening the page again returns to this draft.
  const look = (id) => ws("sync.files", { id }).then((r) => alive.current && setFiles(r), () => {});
  useEffect(() => { alive.current = true; if (start?.sources?.length) look(start.id); return () => { alive.current = false; }; }, []);
  // Saved by itself shortly after the last change, while nothing runs yet.
  useEffect(() => {
    if (!dirty || running || !p?.id) return undefined;
    timer.current = setTimeout(() => store().then(() => alive.current && tell({ text: "Saved", bad: false }), (e) => alive.current && tell({ text: e.message, bad: true })), 700); return () => clearTimeout(timer.current);
  }, [p, dirty]);
  useEffect(() => { guard.current = dirty && running ? () => window.confirm("Leave without saving the changes?") : null; return () => { guard.current = null; }; }, [dirty]);
  const leave = async () => { if (dirty && running && !window.confirm("Leave without saving the changes?")) return; if (dirty && !running && p?.id) { try { await store(); } catch (e) { if (!window.confirm(e.message + "\n\nLeave anyway? The last change is not saved.")) return; } } back(); };
  const pickFolder = () => act("input", async () => { const [f] = paths(await ws("sync.pick", { kind: "input" })); if (!f) return; await ensure(); set((x) => ({ ...x, sources: [{ path: f, recursive: x.sources?.[0]?.recursive !== false }] })); if (running) return setFiles(null); const x = await store(); look(x.id); });
  const suggest = async (id) => {
    think(true); setAi(""); try { const r = await ws("sync.ai.rules", { id }), names = Object.keys(r.types); if (names.length && alive.current) set((x) => names.reduce((y, n) => (columnsOf(y).find((c) => c.name === n)?.by === "" ? patchColumn(y, n, { type: r.types[n], by: "ai" }) : y), x)); } catch (e) { if (alive.current) setAi(e.message); } finally { if (alive.current) think(false); }
  };
  const pickTemplate = () => act("template", async () => { const [f] = paths(await ws("sync.pick", { kind: "template" })); if (!f) return; const x = await ensure(); if (dirty) await store(); const r = await ws("sync.template.load", { id: x.id, file: f }); accept(r.project); notify(count(columnsOf(r.project).length, "column") + " found in row " + r.header + " of " + r.sheet + ".", { tone: "success" }); suggest(x.id); });
  const pickDocuments = () => act("documents", async () => {
    const [folder] = paths(await ws("sync.pick", { kind: "documentFolder" }));
    if (!folder) return;
    await ensure();
    set(x => ({ ...x, documentFolder: folder }));
  });
  const pickOutput = () => act("output", async () => { const [f] = paths(await ws("sync.pick", { kind: "destination" })); if (!f) return; await ensure(); set((x) => ({ ...x, destination: f })); });
  const updateExcel = () => act("updateExcel", async () => {
    const project = running && !dirty ? now.current : await store({ active: true });
    await ws("sync.run", { id: project.id });
    guard.current = null;
    notify("Combined Excel update queued. Check the overview for progress.", { tone: "success" });
    done(project);
  });
  const begin = () => act("start", async () => { const x = await store({ active: true }); if (x.schedule.mode === "manual") await ws("sync.run", { id: x.id }); guard.current = null; notify(running ? "Changes saved. The combined workbook is being updated." : "Sync started.", { tone: "success" }); done(x); });
  const remove = () => act("remove", async () => { if (await ws("sync.project.remove", { id: p.id })) { guard.current = null; removed(); } });
  const src = p?.sources?.[0]?.path, cols = p?.sheets?.length ? columnsOf(p) : [], ready = !!(src && cols.length && p.layout && p.destination), missing = [!src && "the input folder", !cols.length && "the template", !p?.destination && "the output folder"].filter(Boolean), live = p?.schedule?.mode !== "manual";
  return (
    <div className="c-page su-setup sy-stack">
      <div className="w-row c-bar"><button className="ctl quiet" onClick={leave}><ArrowLeft />{running ? "Back to the overview" : "All projects"}</button><div className="sy-head"><h2>{running ? "Settings of " + start.name : "Set up MasterSync AI"}</h2><p className="w-muted">{running ? "Select Save changes or Update Combined Excel now to apply your settings." : "Do this once. Afterwards everything runs by itself."}</p></div>
        <span className="w-push">{!running && state.text && !dirty && !state.bad && <small className="w-status ok" role="status"><Check size={13} />Saved</small>}</span></div>
      {running && go && <ProjectViews value="settings" onChange={key => {
        if (!dirty || window.confirm("Leave without saving the changes?")) go(key);
      }} />}
      {state.bad && !running && <Problem text={"Not saved yet: " + state.text} />}
      <Step n="1" done={!!src} title="Select the input folder" hint="With subfolders enabled, only workbooks in Excel Combined and PDF Combined are used when present. Otherwise, Output is preferred over a normal folder scan." action={<button className={"ctl" + (src ? "" : " primary")} disabled={!!busy} onClick={pickFolder}><FolderPlus />{src ? "Change folder" : "Select folder"}</button>}>
        {src && <Place path={src} note={files && <span className={"w-status " + (files.offline.length ? "warn" : files.total ? "ok" : "")}>{files.offline.length ? "Folder cannot be reached" : files.total ? count(files.total, "workbook") + " found" : "No workbooks yet"}</span>} />}
      </Step>
      <Step n="2" done={cols.length > 0} title="Upload the Excel template" hint="Its headings, their order and their look are used for the combined workbook." action={<button className={"ctl" + (src && !cols.length ? " primary" : "")} disabled={!!busy} onClick={pickTemplate}><FileSpreadsheet />{busy === "template" ? "Reading" : cols.length ? "Change template" : "Upload template"}</button>}>
        {cols.length > 0 && <Place path={p.template} icon={FileSpreadsheet} note={<span className="w-status ok">{count(cols.length, "column")}</span>} />}
        {cols.length > 0 && <div className="su-checker">
          <label>Document checker
            <Pick value={p.documentColumn || ""} list={[["", "Off — choose a column"], ...cols.filter(c => !c.serial).map(c => [c.name, c.name])]}
              onChange={documentColumn => set(x => ({ ...x, documentColumn }))} />
          </label>
          <div><strong>Match against PDF filenames</strong>
            <p className="w-muted">DMCFSJU0001 matches DMCFSJU0001.pdf or OJT_DMCFSJU0001.pdf. Colors mark the selected cells in SD and ASD and the PDF filenames in Documents.</p>
            <span className="w-status ok">Green · Found</span>{" "}<span className="w-status bad">Red · Missing or blank</span>
          </div>
        </div>}
      </Step>
      <Step n="3" done={cols.length > 0} title="Review the column rules" hint={cols.length ? "" : "The columns appear here after you upload the template."}>{cols.length > 0 && <Rules p={p} set={set} thinking={thinking} note={aiNote} />}</Step>
      <Step n="4" done={!!p?.destination} title="Combined Excel output folder" hint="Save your settings and update Combined_Master.xlsx in this folder." action={<span className="w-row"><button className={"ctl" + (cols.length && !p?.destination ? " primary" : "")} disabled={!!busy} onClick={pickOutput}><FolderOpen />{p?.destination ? "Change folder" : "Select folder"}</button>
        <button className="ctl primary" disabled={!ready || !!busy} onClick={updateExcel}><RefreshCw className={busy === "updateExcel" ? "spin" : ""} />{busy === "updateExcel" ? "Starting update..." : "Update Combined Excel now"}</button></span>}>{p?.destination && <Place path={p.destination} icon={FileSpreadsheet} />}</Step>
      <Step n="5" done={!!(p?.documentFolder || p?.destination)} title="Documents folder" hint="Each PDF is copied as a separate file into one folder. Matching names get a number. No PDFs are merged." action={<button className="ctl" disabled={!!busy} onClick={pickDocuments}><FolderOpen />{p?.documentFolder ? "Change folder" : "Select folder"}</button>}>
        {p?.documentFolder ? <Place path={p.documentFolder} icon={Folder} /> : <p className="w-muted">Default: Combined Documents inside the Excel output folder.</p>}
      </Step>
      <Step n="6" title={running ? "Checks" : "Start"} hint="Rows with a problem stay in the workbook and get a colour. Correct them in the input workbook and the colour goes away.">
        {p && <><div className="su-checks">{CHECKS.map(([k, label, colour]) => <label key={k} className="w-check"><input type="checkbox" checked={p.checks?.[k] !== false} onChange={(e) => set((x) => ({ ...x, checks: { ...x.checks, [k]: e.target.checked } }))} /><span>{colour && <Swatch kind={colour} />}{label}</span></label>)}
          <label className="w-check"><input type="checkbox" checked={live} onChange={(e) => set((x) => ({ ...x, schedule: { ...x.schedule, mode: e.target.checked ? "live" : "manual" } }))} /><span>Enable live folder synchronization</span></label></div>
        {cols.length > 0 && p.checks?.duplicates !== false && <Combos p={p} set={set} />}</>}
        <div className="w-row su-go"><button className="ctl primary su-start" disabled={!ready || !!busy || (running && !dirty)} onClick={begin}>{running ? <Save /> : <Play />}{running ? "Save changes" : "Start Sync"}</button>{!ready && <small className="w-muted">First choose {missing.join(", ").replace(/, ([^,]*)$/, " and $1")}.</small>}</div>
      </Step>
      {p && <Advanced p={p} set={set} remove={remove} />}
      {!start && !p && other && <p className="w-muted su-other"><Layers size={14} />Need something else? <button className="ctl quiet" onClick={other}>Other project types</button></p>}
    </div>
  );
}

/* ---- Daily use ---- */
/** What waits for the employee. Answers are remembered, so the same question does not come back. */
function Decisions({ id, p, list, reload }) {
  const [busy, act] = useAction(), { notify } = useShell(), names = columnsOf(p).filter((c) => !c.serial).map((c) => c.name), say = (o) => act("d", async () => { await ws("sync.unify.decide", { id, ...o }); notify("Saved. This is remembered for next time.", { tone: "success" }); reload(); });
  if (!list.length) return null;
  return (
    <Box title={count(list.length, "question") + " for you"} className="su-ask" actions={list.some((q) => q.what === "column") && <button className="ctl" disabled={!!busy} onClick={() => act("ai", async () => { const r = await ws("sync.ai.match", { id }); notify(!r.installed ? "The local AI is not installed. It can be added in AI Legal Agent." : r.matched + r.hints ? count(r.matched, "column") + " confirmed and " + count(r.hints, "suggestion") + " added." : "The local AI has no better suggestion."); reload(); })}><Sparkles />{busy === "ai" ? "Asking the local AI" : "Ask the local AI"}</button>}>
      <ul>{list.slice(0, 100).map((q) => q.what === "sheet" ? (
        <li key={q.file + q.sheet}><div><b>Is the sheet "{q.sheet}" SD or ASD?</b><small>{q.name}, {count(q.rows, "row")}. {q.reason}.</small></div>
          <span className="w-row">{[["SD", "SD"], ["ASD", "ASD"], ["mixed", "Both"], ["irrelevant", "Do not use"]].map(([k, t]) => <button key={k} className={"ctl" + (k === "irrelevant" ? " quiet" : "")} disabled={!!busy} aria-label={t + ": " + q.sheet + " in " + q.name} onClick={() => say({ what: "sheet", file: q.file, sheet: q.sheet, kind: k })}>{t}</button>)}</span></li>
      ) : <Column key={"c" + q.source} q={q} names={names} busy={busy} say={say} />)}</ul>
      {list.length > 100 && <p className="w-muted">And {num(list.length - 100)} more.</p>}
    </Box>
  );
}
function Column({ q, names, busy, say }) {
  const [v, put] = useState(q.suggest || ""), books = [...new Set(q.files.map((f) => f.name))];
  return (
    <li><div><b>Which column is "{q.source}"?</b><small>{q.held ? "These rows wait for your answer. " : "The rows are used; only this column is left empty until you answer. "}{q.reason}. In {books.slice(0, 2).join(", ")}{books.length > 2 ? " and " + (books.length - 2) + " more" : ""}.</small></div>
      <span className="w-row"><Pick aria-label={"Template column for " + q.source} value={v} empty="Choose a column" list={names} onChange={put} /><button className="ctl primary" disabled={!v || !!busy} onClick={() => say({ what: "column", source: q.source, column: v })}><Check />Use this</button><button className="ctl quiet" disabled={!!busy} onClick={() => say({ what: "column", source: q.source, column: null })}>Do not use</button></span></li>
  );
}
const WORD = { ok: ["Read", "ok"], copy: ["Copy, not used", ""], locked: ["Open or locked", "warn"], unreadable: ["Cannot be read", "bad"] };
function Workbooks({ id, list, total, documents = false }) {
  const title = documents ? "Documents" : "Workbooks", search = documents ? "Find a document" : "Find a workbook";
  const [q, find] = useState(""), [all, show] = useState(false), [busy, act] = useAction(), l = list.filter((f) => f.name.toLowerCase().includes(q.trim().toLowerCase())), rows = (f) => f.sheets.filter((s) => ["SD", "ASD", "mixed", "PDF"].includes(s.kind)).reduce((n, s) => n + s.rows, 0);
  return (
    <Box title={title + " (" + num(total) + ")"} actions={list.length > 8 && <input type="search" aria-label={search} placeholder={search} value={q} onChange={(e) => find(e.target.value)} />}>
      <div className="w-table"><table aria-label={title}><thead><tr><th>{documents ? "PDF document" : "Workbook"}</th><th>Status</th><th>{documents ? "Text extraction" : "Sheets"}</th><th className="w-num">{documents ? "Pages" : "Rows"}</th><th><span className="w-sr">Actions</span></th></tr></thead>
        <tbody>{l.slice(0, all ? 1000 : 25).map((f) => { const [w, tone] = WORD[f.status] || [f.status, ""]; return <tr key={f.file}><td title={f.file}><b>{f.name}</b><small className="su-note" style={{ overflowWrap: "anywhere" }}>{f.file}</small>{f.note && <small className="su-note">{f.note}</small>}</td><td><span className={"w-status " + tone}>{w}</span></td>
          <td>{documents ? f.sheets[0]?.why : f.sheets.map((s) => <span key={s.name} className="su-sheet" title={s.why}>{s.name}<em>{s.held ? "waiting" : s.kind === "irrelevant" ? "not used" : s.kind === "review" ? "waiting" : s.kind === "mixed" ? "SD + ASD" : s.kind}</em></span>)}</td><td className="w-num">{f.status === "copy" ? "–" : documents && f.sheets[0]?.why === "Reading queued" ? "-" : num(rows(f))}</td>
          <td><button className="ctl quiet" aria-label={"Show " + f.name + " in its folder"} title="Show in folder" disabled={!!busy} onClick={() => act("r", () => ws("sync.reveal", { id, file: f.file }))}><FolderOpen /></button></td></tr>; })}</tbody></table></div>
      {!l.length && <p className="w-muted">{q ? "No matching files." : documents ? "No source PDFs found." : "No source workbooks found."}</p>}
      {!all && l.length > 25 && <button className="ctl" onClick={() => show(true)}>Show all {num(l.length)}</button>}
      {total > list.length && <p className="w-muted">The first {num(list.length)} of {num(total)} files are shown. The error report lists all.</p>}
    </Box>
  );
}
function Today({ id, p, w, act, busy }) {
  const r = useLoad(() => ws("sync.unified", { id }), [id, w.sync]), last = useRef(null), { notify } = useShell(); if (r.data) last.current = r.data; const d = last.current;
  const step = (w.syncLog || []).find((e) => e.id === id && e.type !== "review"), going = step?.type === "progress" && Date.now() - step.at < 600000 ? step : null;
  if (!d) return r.error ? <Problem text={r.error} retry={r.reload} /> : <Loading rows={6} label="Opening the project" />;
  const s = d.summary, waiting = d.status === "waiting" || d.status === "error", part = going?.total ? going.done / going.total : null;
  return (
    <div className="sy-stack">
      <section className="w-box su-now" aria-label="Combined workbook">
        <div className="su-file"><FileSpreadsheet size={34} strokeWidth={1.4} /><div><h2>{base(p.destination)}</h2><small style={{ overflowWrap: "anywhere" }}>{p.destination}</small>{d.report && <p className="w-muted" style={{ overflowWrap: "anywhere" }}>Error report: {d.report}</p>}<p className="w-muted">{d.published ? "Last successful update: " + stamp(d.published.at).toLowerCase() : "Not made yet"}{d.last ? ". Last check: " + stamp(d.last.at).toLowerCase() : ""}</p></div>
          <span className="w-push w-row"><button className="ctl primary su-start" disabled={!d.made || !!busy} onClick={() => act("open", () => ws("sync.open", { id, what: "master" }))}><FileSpreadsheet />Open Combined Excel</button></span></div>
        <div className="su-file"><Folder size={34} strokeWidth={1.4} /><div><h2>Combined Documents</h2>
          {p.documentColumn && <p>Checking {p.documentColumn} · Green: found · Red: missing or blank</p>}
          <small style={{ overflowWrap: "anywhere" }}>{d.documentPath}</small>
          <p className={d.documentError ? "su-text bad" : "w-muted"}>{d.documentError || (d.documentCount ? count(d.documentCount, "PDF") + " · Separate files" : "No PDFs copied yet")}</p></div>
          <span className="w-push w-row"><button className="ctl primary su-start" disabled={!d.documentReady || !!busy} onClick={() => act("document", () => ws("sync.open", { id, what: "document" }))}><FolderOpen />Open Documents Folder</button></span>
        </div>
        {going ? <div className="su-going" role="status"><RefreshCw size={14} className="spin" /><span>{going.text}{going.total ? ", " + num(going.done) + " of " + num(going.total) : ""}</span><progress max="1" {...(part === null ? {} : { value: part })} aria-label="Progress" /></div>
          : d.manual ? <div className="w-problem" role="alert"><CircleAlert size={16} /><span>Someone changed {base(p.destination)} by hand. A copy of the changed workbook was kept. Correct the data in the input workbooks, then update the combined workbook.</span><button className="ctl" disabled={!!busy} onClick={() => act("force", () => ws("sync.publish", { id, force: true }).then(() => notify("The combined workbook was updated.", { tone: "success" })))}><RefreshCw />Update now</button></div>
          : waiting && d.text ? <p className={"su-text" + (d.status === "error" ? " bad" : "")} role="status"><CircleAlert size={15} />{d.text}</p> : d.text && <p className="su-text" role="status"><Check size={15} />{d.text}</p>}
      </section>
      {s?.documents > 0 && <p className="su-text">Excel text extraction: {num(s.documents)} PDFs · {num(s.queued || 0)} queued · {num(s.failed || 0)} failed. Check OCR text in the Documents sheet against the originals.</p>}
      {s?.pending > 0 && <p className="su-text">{num(s.pending)} rows are on the Pending sheet until you resolve the questions below.</p>}
      <Decisions id={id} p={p} list={d.review} reload={r.reload} />
      {s && <><ul className="sy-kpis" aria-label="Result"><li><b>{num(s.used)}</b><span>Workbooks combined</span>{s.copies > 0 && <small>{count(s.copies, "copy", "copies")} not used</small>}</li><li><b>{num(s.counts.SD)}</b><span>Rows in SD</span></li><li><b>{num(s.counts.ASD)}</b><span>Rows in ASD</span></li><li className="ok"><b>{num(s.clean)}</b><span>Rows without a problem</span></li></ul>
        <Box title="What was found" actions={d.report && <button className="ctl" disabled={!!busy} onClick={() => act("report", () => ws("sync.open", { id, what: "report" }))}><FileWarning />Open error report</button>}>
          <ul className="su-found">{COLOURS.map(([k, label, colour]) => <li key={k} data-none={!s.rows[k] || undefined}><Swatch kind={k} /><b>{num(s.rows[k])}</b><span>{label}<small>{colour} rows</small></span></li>)}</ul>
          <p className="w-muted">{s.findings ? "A row with several problems has one colour in the workbook. The error report lists every problem with its workbook, sheet and row. " : "No problems were found. "}{s.unplaced > 0 && count(s.unplaced, "row") + " could not be placed in SD or ASD and " + (s.unplaced === 1 ? "is" : "are") + " listed in the error report. "}{s.removed > 0 && count(s.removed, "exact copy", "exact copies") + " left out, as you chose."}</p>
        </Box>
        <Workbooks id={id} list={s.workbooks.filter(f => !/\.pdf$/i.test(f.name))} total={s.files - (s.documents || 0)} />
        <Workbooks id={id} documents list={s.documentList || s.workbooks.filter(f => /\.pdf$/i.test(f.name))} total={s.documents || 0} /></>}
    </div>
  );
}
/** A running template project. */
export function Unified({ project: p, status, s, view, go, back, edit, reload }) {
  const [w] = useWorkspace(), [busy, act] = useAction(), id = p.id, live = p.schedule?.mode !== "manual", paused = status?.status === "paused";
  if (!p.active || view === "settings") return <Setup key={p.id + p.active} start={p} go={go} back={p.active ? () => go("overview") : back} done={() => { reload(); go("overview"); }} removed={back} />;
  const tab = view === "history" ? "history" : "overview", toggle = (on) => act("live", async () => { await ws("sync.project.save", { project: { ...p, schedule: { ...p.schedule, mode: on ? "live" : "manual" } } }); if (on && paused) await ws("sync.resume", { id }); reload(); });
  return (
    <div className="c-page su-page sy-stack">
      <div className="w-row c-bar"><button className="ctl quiet" onClick={back}><ArrowLeft />All projects</button>{s.projects.length > 1 ? <select aria-label="Project" value={id} onChange={(e) => edit(e.target.value)}>{s.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : <b>{p.name}</b>}
        <State status={live || paused || ["error", "waiting", "running"].includes(status?.status) ? status : "manual"} />
        <span className="w-push w-row"><label className="w-check su-live"><input type="checkbox" checked={live && !paused} disabled={!!busy} onChange={(e) => toggle(e.target.checked)} /><span>Live sync</span></label>
          {paused ? <button className="ctl primary" disabled={!!busy} onClick={() => act("resume", async () => { await ws("sync.resume", { id }); reload(); })}><Play />Resume sync</button>
            : <button className="ctl" style={{ background: "#b91c1c", borderColor: "#991b1b", color: "#fff", fontWeight: 700 }} disabled={busy === "stop"} onClick={() => act("stop", async () => { await ws("sync.pause", { id }); reload(); })}><OctagonX />Emergency Stop</button>}
          <button className="ctl" disabled={!!busy || paused} title="Ctrl+R" onClick={() => act("run", () => ws("sync.run", { id }))}><RefreshCw className={busy === "run" ? "spin" : ""} />Sync now</button></span></div>
      <ProjectViews value={tab} onChange={go} />
      {tab === "overview" ? <Today {...{ id, p, w, act, busy }} /> : <History id={id} rev={w.sync || 0} />}
    </div>
  );
}
