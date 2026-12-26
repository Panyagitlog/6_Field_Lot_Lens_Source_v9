import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronUp, CircleAlert, CircleSlash, ExternalLink, FileArchive, FileImage, FileSpreadsheet, FileText, FileVideo, File as FileIcon, Folder, FolderOpen, FolderPlus, Loader2, Plus, RotateCcw, Share2, Square, Trash2, X } from "lucide-react";
import { AppIcon, Art } from "./art.jsx";
import { Drawer } from "../studio/Studio.jsx";
import { base, bytes, count, folder, isActive, span, useWorkspace, when, ws } from "./ws.js";

/** Shell services for screens: toasts with an optional action, navigation, recent files and unsaved-work guard. */
export const Shell = createContext({ notify() {}, open() {}, seen() {}, guard: { current: null }, share: null });
export const useShell = () => useContext(Shell);
export function useAction() {
  const { notify } = useShell(),
    [busy, set] = useState("");
  return [
    busy,
    async (name, fn) => {
      set(name || "busy");
      try {
        return await fn();
      } catch (e) {
        notify(e.message, { tone: "error" });
      } finally {
        set("");
      }
    },
  ];
}
export const Page = ({ title, desc, icon: Icon, art, actions, children, className = "" }) => (
  <section className={"w-page " + className}>
    <header className="w-head">
      {art ? <AppIcon id={art} size={60} /> : Icon && <i className="w-glyph"><Icon size={20} /></i>}
      <div><h1>{title}</h1>{desc && <p>{desc}</p>}</div>
      {actions && <div className="w-actions">{actions}</div>}
    </header>
    {children}
  </section>
);
export const Box = ({ title, actions, children, className = "", ...p }) => (
  <section className={"w-box " + className} {...p}>
    {title && <header><h2>{title}</h2>{actions}</header>}
    {children}
  </section>
);
export const Blank = ({ icon: Icon = FileIcon, art, title, children, action }) => (
  <div className="w-blank">{art ? <Art name={art} /> : <Icon size={22} />}<b>{title}</b>{children && <p>{children}</p>}{action}</div>
);
export const Loading = ({ rows = 4, label = "Loading" }) => (
  <div className="w-skeleton" role="status" aria-label={label}>{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>
);
export const Problem = ({ text, retry }) => (
  <div className="w-problem" role="alert"><CircleAlert size={16} /><span>{text}</span>{retry && <button className="ctl" onClick={retry}><RotateCcw />Try again</button>}</div>
);
export const Tabs = ({ value, onChange, items, label }) => (
  <div className="w-tabs" role="tablist" aria-label={label}>
    {items.map(([id, text, Icon]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => onChange(id)}>{Icon && <Icon size={15} />}{text}</button>)}
  </div>
);
const KINDS = { pdf: FileText, xlsx: FileSpreadsheet, xls: FileSpreadsheet, csv: FileSpreadsheet, ods: FileSpreadsheet, zip: FileArchive, "7z": FileArchive, rar: FileArchive, mp4: FileVideo, mov: FileVideo };
export const Kind = ({ ext, dir, size = 17 }) => {
  const I = dir ? Folder : KINDS[ext] || (/^(jpe?g|png|webp|tiff?|bmp|gif|avif)$/.test(ext || "") ? FileImage : /^(docx?|txt|rtf|odt|md)$/.test(ext || "") ? FileText : FileIcon);
  return <I size={size} className={dir ? "is-dir" : ""} aria-hidden />;
};
const url = (data) => URL.createObjectURL(new Blob([data], { type: "image/jpeg" }));
function useVisible(ref) {
  const [on, set] = useState(false);
  useEffect(() => {
    if (on || !ref.current) return;
    const o = new window.IntersectionObserver((e) => e.some((x) => x.isIntersecting) && set(true), { rootMargin: "250px" });
    o.observe(ref.current);
    return () => o.disconnect();
  }, [on]);
  return on;
}
/** File thumbnail. Loaded only when visible, held in memory only. */
export function Thumb({ file, size = 120 }) {
  const ref = useRef(null),
    seen = useVisible(ref),
    [src, set] = useState("");
  const can = /^(pdf|jpe?g|png|webp|tiff?|bmp|gif|avif)$/.test(file.ext || "");
  useEffect(() => {
    if (!seen || !can) return;
    let live = true, made = "";
    ws("thumb", { path: file.path, size }).then((d) => live && d && set((made = url(d))), () => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [seen, file.path]);
  return <span className="w-thumb" ref={ref}>{src ? <img src={src} alt="" draggable={false} /> : <Kind ext={file.ext} dir={file.folder} size={20} />}</span>;
}
/** One rendered page or image from the desktop document engine. */
export function PageImage({ path, page = 1, width = 1000, onInfo, alt = "", lazy }) {
  const ref = useRef(null),
    near = useVisible(ref),
    [s, set] = useState({ src: "", error: "" });
  useEffect(() => {
    if (lazy && !near) return;
    let live = true, made = "";
    set((x) => ({ ...x, error: "" }));
    ws("page", { path, page, width }).then((r) => { if (!live) return; made = url(r.data); set({ src: made, error: "" }); onInfo?.(r); }, (e) => live && set({ src: "", error: e.message }));
    return () => { live = false; if (made) setTimeout(() => URL.revokeObjectURL(made), 500); };
  }, [path, page, width, lazy && near]);
  return <span className="w-page-image" ref={ref}>{s.src ? <img src={s.src} alt={alt || "Page " + page} draggable={false} /> : s.error ? <small role="alert">{s.error}</small> : <Loader2 className="spin" size={18} aria-label="Loading page" />}</span>;
}
export function Drop({ onFiles, kind, children, className = "", disabled }) {
  const [over, set] = useState(false),
    [, act] = useAction();
  return (
    <div
      className={"w-drop " + className + (over ? " over" : "")}
      onDragOver={(e) => { if (!disabled && e.dataTransfer.types.includes("Files")) { e.preventDefault(); set(true); } }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && set(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        set(false);
        const files = e.dataTransfer.files;
        if (!disabled && files.length) act("drop", async () => { const r = await window.workspace.drop(files, kind); if (!r.ok) throw Error(r.error); onFiles(r.data); });
      }}
    >{children}</div>
  );
}
/** Input list with native picker, folder picker, drag and drop, reorder and undo. */
export function Files({ files, setFiles, kind = "any", multiple = true, ordered, folders = true, hint, disabled }) {
  const [busy, act] = useAction(),
    { notify } = useShell(),
    drag = useRef(-1);
  const add = (list) => {
    if (!list?.length) return;
    setFiles((old) => { if (!multiple) return list.slice(0, 1); const have = new Set(old.map((f) => f.path)); return [...old, ...list.filter((f) => !have.has(f.path))]; });
  };
  const choose = (f) => act("pick", async () => { const list = await ws("pick", { kind, multiple, folder: f }); if (f && !list.length) notify("No supported files were found."); add(list); });
  const move = (a, b) => setFiles((old) => { const n = [...old]; if (b < 0 || b >= n.length) return old; n.splice(b, 0, ...n.splice(a, 1)); return n; });
  const drop = (keep) => { const old = files; setFiles(keep); notify(old.length - keep.length === 1 ? "File removed from the list" : "List cleared", { action: "Undo", run: () => setFiles(old) }); };
  return (
    <Drop onFiles={add} kind={kind} disabled={disabled} className={files.length ? "filled" : ""}>
      {!files.length && <div className="w-drop-empty"><Art name="drop" width={200} /><b>Drop files here</b><p>{hint || "or choose them from this computer or the NAS."}</p></div>}
      <div className="w-row">
        <button className={"ctl" + (files.length ? "" : " primary")} disabled={disabled || !!busy} onClick={() => choose(false)}><Plus />{multiple ? "Add files" : files.length ? "Change file" : "Choose file"}</button>
        {multiple && folders && <button className="ctl" disabled={disabled || !!busy} onClick={() => choose(true)}><FolderPlus />Add folder</button>}
        {files.length > 0 && <><span className="w-muted w-push">{count(files.length, "file")} · {bytes(files.reduce((n, f) => n + f.size, 0))}</span>{multiple && <button className="ctl quiet" disabled={disabled} onClick={() => drop([])}><Trash2 />Clear</button>}</>}
      </div>
      {files.length > 0 && (
        <ul className="w-files" aria-label="Selected files">
          {files.slice(0, 300).map((f, i) => (
            <li key={f.path} draggable={ordered && !disabled} onDragStart={() => (drag.current = i)} onDragOver={(e) => { if (ordered && drag.current >= 0) e.preventDefault(); }} onDrop={(e) => { if (drag.current >= 0) { e.preventDefault(); e.stopPropagation(); move(drag.current, i); drag.current = -1; } }} onDragEnd={() => (drag.current = -1)}>
              {ordered && <em>{i + 1}</em>}
              <Thumb file={f} />
              <span className="w-name" title={f.path}><b>{f.name}</b><small>{f.folder ? "Folder" : bytes(f.size)}</small></span>
              {ordered && <><button className="ctl quiet" aria-label={"Move " + f.name + " up"} disabled={!i || disabled} onClick={() => move(i, i - 1)}><ArrowUp /></button><button className="ctl quiet" aria-label={"Move " + f.name + " down"} disabled={i === files.length - 1 || disabled} onClick={() => move(i, i + 1)}><ArrowDown /></button></>}
              <button className="ctl quiet" aria-label={"Remove " + f.name} disabled={disabled} onClick={() => drop(files.filter((x) => x !== f))}><X /></button>
            </li>
          ))}
          {files.length > 300 && <li className="w-muted">And {count(files.length - 300, "more file")}</li>}
        </ul>
      )}
    </Drop>
  );
}
export function Output() {
  const [w, store] = useWorkspace(),
    [busy, act] = useAction();
  return (
    <div className="w-output">
      <FolderOpen size={17} />
      <span className="w-name" title={w.output}><small>Save to</small><b>{w.output || "No folder chosen"}</b></span>
      <button className="ctl" disabled={!!busy} onClick={() => act("o", store.pickOutput)}>{w.output ? "Change" : "Choose folder"}</button>
      {w.boot?.permissions.hubWrite && w.boot.config.workspace && <button className="ctl quiet" title="Save in the authorised DataHub workspace" disabled={!!busy} onClick={() => act("o", store.workspaceOutput)}>Use DataHub</button>}
    </div>
  );
}
/** Form generated from the tool definition that the desktop also validates against. */
export function Params({ fields, value, onChange, disabled }) {
  const [busy, act] = useAction();
  const v = (f) => value[f.key] ?? f.default ?? "",
    set = (k, x) => onChange({ ...value, [k]: x });
  return (
    <div className="w-params">
      {fields.filter((f) => !f.when || (value[f.when[0]] ?? fields.find((x) => x.key === f.when[0]).default) === f.when[1]).map((f) =>
        f.type === "bool" ? (
          <label key={f.key} className="w-check"><input type="checkbox" checked={!!v(f)} disabled={disabled} onChange={(e) => set(f.key, e.target.checked)} />{f.label}</label>
        ) : (
          <label key={f.key} className={"w-field" + (f.type === "area" ? " wide" : "")}>
            <span>{f.label}{f.unit && <small> ({f.unit})</small>}</span>
            {f.type === "select" ? <select value={v(f)} disabled={disabled} onChange={(e) => set(f.key, e.target.value)}>{f.options.map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select>
              : f.type === "area" ? <textarea rows={6} value={v(f)} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />
              : f.type === "file" ? <button type="button" className="ctl" disabled={disabled || !!busy} onClick={() => act("f", async () => { const [x] = await ws("pick", { kind: "certificate", multiple: false }); if (x) set(f.key, x.path); })}>{value[f.key] ? base(value[f.key]) : "Choose certificate"}</button>
              : <input type={f.type} min={f.min} max={f.max} maxLength={f.max && f.type === "text" ? f.max : undefined} autoComplete={f.type === "password" ? "new-password" : "off"} value={v(f)} disabled={disabled} onChange={(e) => set(f.key, f.type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)} />}
            {f.hint && <small>{f.hint}</small>}
          </label>
        ))}
    </div>
  );
}
export const defaults = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.default]));

const TONE = { queued: "", running: "live", stopping: "warn", done: "ok", failed: "bad", cancelled: "" };
const WORD = { queued: "Waiting", running: "Running", stopping: "Stopping", done: "Completed", failed: "Failed", cancelled: "Cancelled" };
export const Status = ({ status }) => <span className={"w-status " + (TONE[status] || "")}>{status === "done" ? <CheckCircle2 size={13} /> : status === "failed" ? <CircleAlert size={13} /> : status === "cancelled" ? <CircleSlash size={13} /> : <Loader2 size={13} className={status === "running" ? "spin" : ""} />}{WORD[status] || status}</span>;
export function Progress({ p = {}, live }) {
  const known = p.total > 0 && Number.isFinite(p.done);
  return (
    <div className="w-progress">
      <progress aria-label={p.stage || "Progress"} {...(known ? { max: p.total, value: p.done } : live ? {} : { max: 1, value: 0 })} />
      <small><span>{p.stage || "Working"}{p.file ? " · " + base(p.file) : ""}</span>{known && <b>{p.done.toLocaleString("en-IN")} of {p.total.toLocaleString("en-IN")}</b>}</small>
    </div>
  );
}
export function JobCard({ job, compact }) {
  const { share } = useShell();
  const [busy, act] = useAction(),
    [detail, show] = useState(false),
    live = isActive(job);
  return (
    <article className={"w-job " + (TONE[job.status] || "")} data-status={job.status}>
      <div className="w-row"><b>{job.title}</b><Status status={job.status} /></div>
      {live ? <Progress p={job.progress} live={job.status !== "queued"} /> : <p>{job.error || job.summary || "Finished"}</p>}
      <div className="w-row">
        <small className="w-muted">{live ? (job.started ? "Started " + when(job.started) : "In queue") : when(job.ended) + (job.started ? " · took " + span(job.ended - job.started) : "")}</small>
        <span className="w-push w-row">
          {live && <button className="ctl" disabled={job.status === "stopping" || !!busy} onClick={() => act("x", () => ws("jobs.cancel", { id: job.id }))}><Square />Cancel</button>}
          {!live && job.made > 0 && <button className="ctl" onClick={() => act("r", () => ws("jobs.reveal", { id: job.id }))}><FolderOpen />Show in folder</button>}
          {!live && job.made === 1 && !compact && <button className="ctl" onClick={() => act("o", () => ws("jobs.open", { id: job.id }))}><ExternalLink />Open</button>}
          {!live && job.made > 0 && share && !compact && job.app !== "connect" && <button className="ctl" onClick={() => act("sh", async () => share(await ws("jobs.files", { id: job.id })))}><Share2 />Share</button>}
          {!live && job.resumable && <button className="ctl" onClick={() => act("r", () => ws("jobs.retry", { id: job.id, resume: true }))}><RotateCcw />Resume</button>}
          {["failed", "cancelled"].includes(job.status) && job.retryable && <button className="ctl" onClick={() => act("r", () => ws("jobs.retry", { id: job.id }))}><RotateCcw />Retry</button>}
          <button className="ctl quiet" onClick={() => show(true)}>Details</button>
          {!live && !compact && <button className="ctl quiet" aria-label={"Remove " + job.title + " from the list"} onClick={() => act("d", () => ws("jobs.remove", { id: job.id }))}><X /></button>}
        </span>
      </div>
      {detail && <JobDetails id={job.id} close={() => show(false)} />}
    </article>
  );
}
export function Table({ headers, rows, label }) {
  const [all, more] = useState(200);
  return (
    <div className="w-table"><table aria-label={label}><thead><tr>{headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
      <tbody>{rows.slice(0, all).map((r, i) => <tr key={i}>{headers.map((_, k) => <td key={k}>{typeof r[k] === "boolean" ? (r[k] ? "Yes" : "No") : r[k]}</td>)}</tr>)}</tbody></table>
      {rows.length > all && <button className="ctl" onClick={() => more(all + 500)}>Show more ({(rows.length - all).toLocaleString("en-IN")} left)</button>}
    </div>
  );
}
export const compressRow = (r) => [r.name, bytes(r.before), r.out ? bytes(r.after) : "No change", r.out && r.before ? ((n) => (n < 0.1 ? "Under 0.1%" : n.toFixed(1) + "%"))(100 - (r.after / r.before) * 100) : "", r.method || "", [r.note?.replace(/\.$/, ""), ...(r.checks || []).map((c) => (c.ok === false ? "Failed: " : "") + c.name)].filter(Boolean).join("; ")];
export function JobDetails({ id, close }) {
  const [w] = useWorkspace(),
    [d, set] = useState(null),
    [error, fail] = useState(""),
    j = w.jobs.find((x) => x.id === id);
  useEffect(() => { ws("jobs.get", { id }).then(set, (e) => fail(e.message)); }, [id, j?.status, j?.progress?.done]);
  const r = d?.result;
  return (
    <Drawer title={j?.title || "Job"} eyebrow={j ? WORD[j.status] : "Job"} close={close} icon={FileText} footer={<button className="ctl" onClick={close}>Close</button>}>
      <div className="w-details">
        {error && <Problem text={error} />}
        {j && isActive(j) && <Progress p={j.progress} live />}
        {d?.error && <Problem text={d.error} />}
        {r?.summary && <p>{r.summary}</p>}
        {r?.items?.length > 0 && <Table label="Files" headers={["File", "Before", "After", "Saved", "Method", "Checks and notes"]} rows={r.items.map(compressRow)} />}
        {r?.headers && r.rows?.length > 0 && <Table label="Results" headers={r.headers} rows={r.rows} />}
        {r?.notes?.map((n) => <p className="w-note" key={n}>{n}</p>)}
        {d?.log?.length > 0 && <><h3>Activity log</h3><ol className="w-log">{d.log.slice(-300).map((l, i) => <li key={i} className={l.level}><time>{new Date(l.at).toLocaleTimeString("en-IN")}</time>{l.text}</li>)}</ol></>}
      </div>
    </Drawer>
  );
}
/** Jobs of one application, newest first. */
export function AppJobs({ app, title = "Jobs", limit = 6 }) {
  const [w] = useWorkspace(),
    list = w.jobs.filter((j) => j.app === app);
  if (!list.length) return null;
  return <Box title={title} aria-live="polite"><div className="w-jobs">{list.slice(0, limit).map((j) => <JobCard key={j.id} job={j} />)}</div></Box>;
}
/** Popover anchored to its button. Closes on Escape, outside click and focus loss. */
export function Pop({ label, icon: Icon, text, badge, children, open, setOpen, wide, title }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false),
      esc = (e) => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    const blur = () => setOpen(false); // A click inside an embedded application never reaches this document.
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("blur", blur);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); window.removeEventListener("blur", blur); };
  }, [open]);
  return (
    <div className="w-pop" ref={ref}>
      <button className="w-top" aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={title || label} onClick={() => setOpen(!open)}><Icon size={17} />{text && <span>{text}</span>}{text && <ChevronDown size={13} />}{badge}</button>
      {open && <div className={"w-popover" + (wide ? " wide" : "")} role="dialog" aria-label={label}>{children}</div>}
    </div>
  );
}
/** Context menu for right click and for the keyboard menu key. */
export function Menu({ at, items, close }) {
  const ref = useRef(null),
    [pos, set] = useState(at);
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    set({ x: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
    ref.current.querySelector("button:not(:disabled)")?.focus();
    const away = (e) => !ref.current?.contains(e.target) && close();
    document.addEventListener("mousedown", away);
    window.addEventListener("blur", close);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("blur", close); };
  }, []);
  const key = (e) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const l = [...ref.current.querySelectorAll("button:not(:disabled)")],
        i = l.indexOf(document.activeElement);
      l[(i + (e.key === "ArrowDown" ? 1 : -1) + l.length) % l.length]?.focus();
    }
  };
  return (
    <div className="w-menu" role="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onKeyDown={key}>
      {items.filter(Boolean).map(([text, Icon, run, o = {}]) => <button key={text} role="menuitem" disabled={o.disabled} className={o.danger ? "danger" : ""} onClick={() => { close(); run(); }}><Icon size={15} />{text}</button>)}
    </div>
  );
}
export function Dialog({ title, children, close, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => { const el = ref.current; el.showModal(); return () => el.close(); }, []);
  return (
    <dialog ref={ref} className={"st-dialog w-dialog" + (wide ? " wide" : "")} aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }}>
      <header><h2>{title}</h2><button className="ctl quiet" aria-label="Close" onClick={close}><X /></button></header>
      <div>{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
export const Pager = ({ page, pages, onPage }) => (
  <div className="w-row w-pager"><button className="ctl quiet" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronUp /></button><span>Page <input aria-label="Page number" type="number" min={1} max={pages} value={page} onChange={(e) => { const n = Number(e.target.value); if (n >= 1 && n <= pages) onPage(n); }} /> of {pages}</span><button className="ctl quiet" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronDown /></button></div>
);
export { folder };
