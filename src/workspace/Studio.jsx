import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Layers3, Play, Plus, Search, Trash2, Workflow as Flow } from "lucide-react";
import { AppJobs, Blank, Box, Files, Loading, Output, Page, Params, Problem, defaults, useAction, useShell } from "./parts.jsx";
import { FormFill, Organizer, Stage } from "./Panels.jsx";
import { useWorkspace, ws } from "./ws.js";
const NOTE = {
  redact: "Pages with redactions become images, so removed text cannot be recovered. Check the result before sharing.",
  mask: "Detection finds known formats only. Check every page before sharing.",
  sign: "This creates a cryptographic signature that detects later changes. A picture of a signature added in the PDF editor is not a digital signature.",
  annotate: "Adds new content over the page. Existing text cannot be edited. A signature picture is visual only.",
  "pdf-xlsx": "Extracts text by position. Complex layouts need checking.",
  "pdf-pptx": "Slides contain page images, not editable text.",
  "pdf-docx": "Layout is approximate and needs checking.",
  "pdf-text": "Extracts text only. Layout is not kept.",
  "img-enhance": "Changes how the image looks. Do not use it on official documents or evidence.",
  ocr: "Recognised text may contain errors. The page image is not changed.",
  unlock: "Use this only for documents you are allowed to open.",
  "form-create": "One field cannot mix Hindi or Marathi with English letters.",
};
const kindOf = (t) => (t.accept.length === 1 && t.accept[0] === "pdf" ? "pdf" : t.accept.includes("html") ? "html" : t.accept.includes("docx") ? "office" : t.accept.includes("pdf") ? "any" : "image");
const mine = (t, files) => (files || []).filter((f) => t.accept.includes(f.ext));
/** Which files a tool takes, in words, for its card. */
const KIND = { pdf: "PDF", image: "Images", office: "Word, Excel, PowerPoint", html: "HTML", any: "PDF or images" };
/** The tool's illustration (scripts/make-art.mjs draws t-<tool>.png). A missing picture leaves its place empty. */
const ToolArt = ({ id, size = 48 }) => <img className="w-tool-art" src={"./art/t-" + id + ".png"} width={size} height={size} alt="" draggable={false} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />;
function Tool({ tool, back, input, go }) {
  const [w] = useWorkspace(),
    kind = kindOf(tool),
    [files, setAll] = useState(() => mine(tool, input).slice(0, tool.many ? undefined : 1)),
    [params, setParams] = useState(() => defaults(tool.fields)),
    [extra, setExtra] = useState(null),
    [busy, act] = useAction(),
    { notify, guard } = useShell();
  // "any" also offers other types, so keep only what the tool accepts.
  const setFiles = (v) => setAll((old) => { const n = typeof v === "function" ? v(old) : v, ok = n.filter((f) => tool.accept.includes(f.ext)); if (ok.length < n.length) setTimeout(() => notify("Some files were left out. This tool accepts " + tool.accept.join(", ").toUpperCase() + ".")); return ok; });
  const caps = w.health?.checks.find((c) => c.id === tool.needs),
    missing = tool.needs && caps && caps.state !== "ok",
    first = files[0],
    drawn = Array.isArray(extra) ? extra.length : 0,
    needsDraw = tool.panel && tool.panel !== "form" && !tool.optionalArea;
  useEffect(() => { setExtra(null); }, [first?.path]);
  useEffect(() => { guard.current = () => !["editor", "redact", "fields", "area"].includes(tool.panel) || !drawn || window.confirm("Leave this document? Your changes have not been saved as a new file."); return () => { guard.current = null; }; }, [drawn]);
  const run = () => act("run", async () => {
    const key = { organizer: "plan", editor: "objects", redact: "boxes", area: "boxes", form: "values", fields: "fields" }[tool.panel];
    await ws("studio.run", { tool: tool.id, files: files.map((f) => f.path), params: { ...params, ...(key ? { [key]: extra || [] } : {}) } });
    setParams((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, tool.fields.find((f) => f.key === k)?.type === "password" ? "" : v])));
    notify(tool.title + " started");
  });
  // Numbered steps, so the order of work is clear: files, then the page (for drawing tools), then options and run.
  const drawing = !!tool.panel,
    step = (n, text) => <><em className="w-step">{n}</em>{text}</>,
    PANEL = { organizer: "Arrange the pages", editor: "Edit the page", redact: "Mark areas to remove", fields: "Draw the fields", area: tool.single ? "Draw the area to keep" : "Mark the areas", form: "Fill in the fields" };
  // Why the button cannot be pressed yet, in words.
  const waiting = missing ? caps.detail : !files.length ? (tool.many ? "Add one or more files to start." : "Add a file to start.") : needsDraw && !drawn ? PANEL[tool.panel] + " first." : !tool.readOnly && !w.output ? "Choose where to save the results." : "";
  return (
    <Page title={tool.title} desc={tool.desc} art={"t-" + tool.id} actions={<button className="ctl" onClick={() => (!guard.current || guard.current()) && back()}><ArrowLeft />All tools</button>}>
      {missing && <Problem text={caps.detail} />}
      <div className={"w-columns" + (tool.panel && tool.panel !== "form" ? " wide" : "")}>
        <div>
          <Box title={step(1, tool.ordered ? "Choose files, in order" : tool.many ? "Choose files" : "Choose a file")}><Files files={files} setFiles={setFiles} kind={kind} multiple={!!tool.many} ordered={tool.ordered} folders={!tool.panel} hint={"Accepts " + tool.accept.slice(0, 12).join(", ").toUpperCase() + "."} /></Box>
          {first && tool.panel === "organizer" && <Box title={step(2, PANEL.organizer)}><Organizer files={files} onChange={setExtra} /></Box>}
          {first && ["editor", "redact", "fields"].includes(tool.panel) && <Box title={step(2, PANEL[tool.panel])}><Stage key={first.path} file={first} mode={tool.panel} onChange={setExtra} /></Box>}
          {first && tool.panel === "area" && <Box title={step(2, PANEL.area)}><Stage key={first.path} file={first} mode={tool.single ? "crop" : "area"} onChange={setExtra} /></Box>}
          {first && tool.panel === "form" && <Box title={step(2, PANEL.form)}><FormFill file={first} onChange={setExtra} /></Box>}
          <AppJobs app="studio" title="Results" />
        </div>
        <div className="w-sticky">
          <Box title={step(drawing ? 3 : 2, tool.fields.length ? "Options and run" : "Run")}>
            {tool.fields.length > 0 && <Params fields={tool.fields} value={params} onChange={setParams} />}
            {NOTE[tool.id] && <p className="w-note">{NOTE[tool.id]}</p>}
            {!tool.readOnly && <Output />}
            <button className="ctl primary w-run" disabled={!files.length || !!busy || missing || (!tool.readOnly && !w.output) || (needsDraw && !drawn)} onClick={run}><Play />{actionOf(tool)}</button>
            {waiting && <p className="w-wait" role="status">{waiting}</p>}
            <p className="w-muted">{tool.readOnly ? "Nothing is saved or changed." : "Creates new files. Originals are not changed."}</p>
          </Box>
          {files.length > 0 && tool.accept[0] === "pdf" && <button className="ctl quiet" onClick={() => go("compress", { files })}>Send these files to Precision Compress</button>}
        </div>
      </div>
    </Page>
  );
}
/** The button says what happens. Titles that already start with a verb are used unchanged. */
const ACTION = { organize: "Save new PDF", annotate: "Save new PDF", reverse: "Reverse pages", linearize: "Optimise for web viewing", inspect: "Inspect PDF", watermark: "Add watermark", numbering: "Add to pages", bookmarks: "Save bookmarks", sensitive: "Find sensitive data", sign: "Sign PDF", "verify-signature": "Check signatures", ocr: "Make searchable", quality: "Check pages", "img-passport": "Create photo sheet" };
const actionOf = (t) => ACTION[t.id] || t.title.replace(/^.+ to (?=\w+$)/, "Convert to ");
const KEY = "lotlens.workflows";
function Workflow({ back, input, user }) {
  const [w] = useWorkspace(),
    store = KEY + "." + user,
    [files, setFiles] = useState(input || []),
    [steps, setSteps] = useState([]),
    [name, setName] = useState(""),
    [saved, setSaved] = useState(() => { try { return JSON.parse(localStorage.getItem(store)) || []; } catch { return []; } }),
    [busy, act] = useAction(),
    { notify } = useShell(),
    tools = w.boot.tools.filter((t) => t.id === "compress" || w.boot.workflowTools.includes(t.id));
  const patch = (i, x) => setSteps((l) => l.map((s, k) => (k === i ? { ...s, ...x } : s)));
  const move = (i, d) => setSteps((l) => { const n = [...l]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const add = (id) => { const t = tools.find((x) => x.id === id); if (t) setSteps((l) => [...l, { key: crypto.randomUUID(), tool: id, params: defaults(t.fields), when: "", limit: 0, match: "", onError: "stop" }]); };
  const keep = (list) => { setSaved(list); localStorage.setItem(store, JSON.stringify(list)); };
  const save = () => { if (!name.trim()) return notify("Name this workflow first."); keep([{ name: name.trim(), steps }, ...saved.filter((x) => x.name !== name.trim())].slice(0, 50)); notify("Workflow saved on this computer", { tone: "success" }); };
  const run = () => act("run", async () => { await ws("studio.workflow", { name: name || "Untitled", files: files.map((f) => f.path), steps: steps.map(({ key: _, ...s }) => s) }); notify("Workflow started"); });
  return (
    <Page title="Workflow Studio" desc="Run several tools in order. Each step uses the files from the step before." art="t-workflow" actions={<button className="ctl" onClick={back}><ArrowLeft />All tools</button>}>
      <div className="w-columns">
        <div>
          <Box title="Files"><Files files={files} setFiles={setFiles} kind="any" folders /></Box>
          <Box title="Steps" actions={<select aria-label="Add a step" value="" onChange={(e) => add(e.target.value)}><option value="">Add a step</option>{Object.entries(w.boot.groups).map(([g, label]) => { const l = tools.filter((t) => t.group === g); return l.length ? <optgroup key={g} label={label}>{l.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup> : null; })}</select>}>
            {!steps.length ? <Blank art="empty" title="No steps yet">Add the first tool from the list above.</Blank> : <ol className="w-steps">{steps.map((s, i) => { const t = tools.find((x) => x.id === s.tool); return (
              <li key={s.key}>
                <div className="w-row"><em>{i + 1}</em><b>{t.title}</b><span className="w-push w-row"><button className="ctl quiet" aria-label="Move step up" disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></button><button className="ctl quiet" aria-label="Move step down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></button><button className="ctl quiet" aria-label="Remove step" onClick={() => setSteps((l) => l.filter((x) => x !== s))}><Trash2 /></button></span></div>
                {s.tool === "compress" ? <p className="w-muted">Lossless compression.</p> : <Params fields={t.fields} value={s.params} onChange={(params) => patch(i, { params })} />}
                <div className="w-params">
                  <label className="w-field"><span>Run for</span><select value={s.when} onChange={(e) => patch(i, { when: e.target.value })}><option value="">Every file</option><option value="larger">Files larger than</option><option value="name">Files with a name containing</option></select></label>
                  {s.when === "larger" && <label className="w-field"><span>Size (KB)</span><input type="number" min={0} value={s.limit} onChange={(e) => patch(i, { limit: Number(e.target.value) })} /></label>}
                  {s.when === "name" && <label className="w-field"><span>Text</span><input maxLength={100} value={s.match} onChange={(e) => patch(i, { match: e.target.value })} /></label>}
                  <label className="w-field"><span>If a file fails</span><select value={s.onError} onChange={(e) => patch(i, { onError: e.target.value })}><option value="stop">Stop the workflow</option><option value="continue">Continue with the others</option></select></label>
                </div>
              </li>); })}</ol>}
          </Box>
          <AppJobs app="studio" title="Results" />
        </div>
        <div className="w-sticky">
          <Box title="Run"><label className="w-field"><span>Workflow name</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label><Output />
            <button className="ctl primary w-run" disabled={!files.length || !steps.length || !w.output || !!busy} onClick={run}><Play />Run workflow</button>
            <button className="ctl" disabled={!steps.length} onClick={save}>Save as template</button><p className="w-muted">Originals are not changed. A stopped workflow can resume from its last completed step.</p></Box>
          <Box title="Saved workflows">{saved.length ? <ul className="w-recent">{saved.map((x) => <li key={x.name} className="w-row"><button onClick={() => { setName(x.name); setSteps(x.steps.filter((s) => tools.some((t) => t.id === s.tool)).map((s) => ({ ...s, key: crypto.randomUUID() }))); }}><Flow size={15} /><span className="w-name"><b>{x.name}</b><small>{x.steps.length} steps</small></span></button><button className="ctl quiet" aria-label={"Delete " + x.name} onClick={() => { keep(saved.filter((y) => y !== x)); notify("Workflow deleted", { action: "Undo", run: () => keep(saved) }); }}><Trash2 /></button></li>)}</ul> : <p className="w-muted">Save a workflow to reuse it.</p>}</Box>
        </div>
      </div>
    </Page>
  );
}
export default function DocumentStudio({ input, go, user, crumb }) {
  const [w] = useWorkspace(),
    [tool, setTool] = useState(input?.tool || ""),
    [files, setFiles] = useState(input?.files || []),
    [q, setQ] = useState(""),
    [group, setGroup] = useState("");
  const tools = w.boot?.tools || [];
  const open = (t) => (t.app ? go("compress", { files }) : setTool(t.id));
  const back = () => { setTool(""); setFiles([]); };
  const current = tools.find((t) => t.id === tool);
  useEffect(() => { crumb?.(tool === "workflow" ? "Workflow Studio" : current?.title || ""); return () => crumb?.(""); }, [tool, !!current]);
  const words = q.toLowerCase().trim().split(/\s+/);
  const list = useMemo(() => tools.filter((t) => (!group || t.group === group) && words.every((x) => (t.title + " " + t.desc + " " + w.boot.groups[t.group]).toLowerCase().includes(x))), [tools, group, q]);
  if (w.error) return <Page title="Document Studio"><Problem text={w.error} /></Page>;
  if (!w.boot) return <Loading />;
  if (tool === "workflow") return <Workflow back={back} input={files} user={user} />;
  if (current && !current.app) return <Tool key={tool} tool={current} back={back} input={files} go={go} />;
  return (
    <Page title="Document Studio" desc="Work on copies of PDFs, Office files and images. Everything runs on this computer." art="studio" actions={<button className="ctl primary" onClick={() => setTool("workflow")}><Flow />Workflow Studio</button>}>
      {files.length > 0 && <p className="w-note">{files.length} file(s) ready. Choose a tool.</p>}
      <div className="w-filters"><label className="w-find"><Search size={15} /><input type="search" aria-label="Search tools" placeholder="Search tools" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="w-pills" role="group" aria-label="Tool groups"><button aria-pressed={!group} onClick={() => setGroup("")}>All</button>{Object.entries(w.boot.groups).map(([id, t]) => <button key={id} aria-pressed={group === id} onClick={() => setGroup(id)}>{t}</button>)}</div></div>
      {Object.entries(w.boot.groups).map(([g, label]) => { const l = list.filter((t) => t.group === g); return l.length ? <section key={g}><h2 className="w-group">{label}</h2><div className="w-tools">{l.map((t) => <button key={t.id} data-tool={t.id} onClick={() => open(t)}><ToolArt id={t.id} /><span><b>{t.title}</b><small>{t.desc}</small><em className="w-kind">{t.app ? "Opens Precision Compress" : KIND[kindOf(t)]}</em></span></button>)}</div></section> : null; })}
      {!list.length && <Blank art="empty" title="No matching tools">Try a shorter word.</Blank>}
      <AppJobs app="studio" title="Results" />
    </Page>
  );
}
