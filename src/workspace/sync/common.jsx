import React, { useState } from "react";
import { CheckCircle2, CircleAlert, CirclePause, CircleSlash, Clock3, Loader2, Radio, X } from "lucide-react";
import { useShell } from "../parts.jsx";
import { base, when, ws } from "../ws.js";

/* Small shared pieces of Master Sync Studio. Everything is drawn with the host classes (w-*) and the sy-* classes in sync.css. */
export const Field = ({ label, hint, children, wide }) => <label className={"w-field" + (wide ? " wide" : "")}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
export const Tick = ({ label, hint, ...p }) => <label className="w-check"><input type="checkbox" {...p} /><span>{label}{hint && <small>{hint}</small>}</span></label>;
export const Pick = ({ value, onChange, list, empty, ...p }) => (
  <select value={value ?? ""} onChange={(e) => onChange(e.target.value)} {...p}>
    {empty !== undefined && <option value="">{empty}</option>}
    {list.map((x) => (Array.isArray(x) ? <option key={x[0]} value={x[0]}>{x[1]}</option> : <option key={x} value={x}>{x}</option>))}
  </select>
);
/** Choice between a few options, shown as cards with a short explanation. */
export const Choice = ({ value, onChange, list, label }) => (
  <div className="w-modes sy-modes" role="radiogroup" aria-label={label}>
    {list.map(([id, title, desc, Icon]) => <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}>{Icon && <Icon size={17} />}<span><b>{title}</b>{desc && <small>{desc}</small>}</span></button>)}
  </div>
);
/** A list of words, added with Enter or comma and removed one by one. */
export function Chips({ value = [], onChange, label, placeholder = "Type and press Enter" }) {
  const [text, set] = useState("");
  const add = () => { const v = text.split(",").map((x) => x.trim()).filter(Boolean).filter((x) => !value.includes(x)); if (v.length) onChange([...value, ...v]); set(""); };
  return (
    <div className="sy-chips">
      {value.map((x) => <span key={x} className="sy-chip">{x}<button type="button" aria-label={"Remove " + x + " from " + label} onClick={() => onChange(value.filter((y) => y !== x))}><X size={12} /></button></span>)}
      <input aria-label={label} placeholder={value.length ? "" : placeholder} value={text} onChange={(e) => set(e.target.value)} onBlur={add}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1)); }} />
    </div>
  );
}

/** Project state words. Unknown states are shown as they come. */
const STATE = { live: ["Live", "live", Radio], running: ["Syncing", "live", Loader2], syncing: ["Syncing", "live", Loader2], paused: ["Paused", "", CirclePause], waiting: ["Waiting", "warn", Clock3], offline: ["Source offline", "warn", Clock3], error: ["Error", "bad", CircleAlert], failed: ["Error", "bad", CircleAlert], idle: ["Up to date", "ok", CheckCircle2], ok: ["Up to date", "ok", CheckCircle2], manual: ["Manual", "", CircleSlash], draft: ["Not started", "", CircleSlash], off: ["Not started", "", CircleSlash], starting: ["Starting", "live", Loader2] };
export const stateOf = (s) => (typeof s === "string" ? s : s?.state || s?.status || "");
export function State({ status }) {
  const k = stateOf(status), [word, tone, Icon] = STATE[k] || [k || "Unknown", "", CircleSlash];
  return <span className={"w-status " + tone}><Icon size={13} className={tone === "live" && Icon === Loader2 ? "spin" : ""} />{word}</span>;
}
/** Sheet classification: a destination name, or mixed / irrelevant / review. */
export function Kind({ kind }) {
  const k = String(kind || "review"), tone = k === "irrelevant" ? "" : k === "review" ? "warn" : k === "mixed" ? "info" : "ok";
  return <span className={"sy-kind " + tone}>{k === "review" ? "Needs review" : k === "irrelevant" ? "Irrelevant" : k === "mixed" ? "Mixed" : k}</span>;
}
/** 0..1 or 0..100 as a percentage. */
export const percent = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Math.round((Number(v) <= 1 ? Number(v) * 100 : Number(v)) * 10) / 10);
export function Meter({ value, label }) {
  const p = percent(value);
  if (p === null) return <span className="w-muted">Not known</span>;
  return <span className="sy-meter" data-level={p >= 85 ? "good" : p >= 60 ? "mid" : "low"} title={label ? label + ": " + p + "%" : p + "%"}><i><b style={{ width: Math.max(2, Math.min(100, p)) + "%" }} /></i><em>{p}%</em></span>;
}
export const num = (n) => (n == null || n === "" ? "–" : typeof n === "number" ? n.toLocaleString("en-IN") : String(n));
export const human = (k) => String(k).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
/** Normalise [label, n] lists that may come as arrays of pairs, arrays of objects or a plain object. */
export function pairs(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.map((r) => (Array.isArray(r) ? [r[0], r[1]] : [r.name ?? r.label ?? r.key ?? r.company ?? r.program ?? "", r.count ?? r.n ?? r.value ?? r.total ?? 0])).filter((r) => r[0] !== "");
  if (typeof x === "object") return Object.entries(x).map(([k, v]) => [k, typeof v === "object" && v ? v.count ?? v.total ?? v.n ?? 0 : v]);
  return [];
}
/** Horizontal bars, longest first. */
export function BarList({ rows, label, limit = 12 }) {
  const list = [...rows].sort((a, b) => Number(b[1]) - Number(a[1])), top = Math.max(1, ...list.map((r) => Number(r[1]) || 0));
  if (!list.length) return <p className="w-muted">No records yet.</p>;
  return (
    <ul className="sy-bars" aria-label={label}>
      {list.slice(0, limit).map(([k, v]) => <li key={k}><span title={k}>{k || "(blank)"}</span><i><b style={{ width: ((Number(v) || 0) / top) * 100 + "%" }} /></i><em>{num(v)}</em></li>)}
      {list.length > limit && <li className="sy-rest">And {num(list.length - limit)} more</li>}
    </ul>
  );
}
/** sync.pick may answer with one path, a list of paths or file records. */
export const paths = (r) => (r == null ? [] : (Array.isArray(r) ? r : [r]).map((x) => (typeof x === "string" ? x : x?.path)).filter(Boolean));
export const stamp = (t) => (t ? when(typeof t === "number" || /^\d+$/.test(t) ? Number(t) : t) : "Never");
/** A finished file: say where it is and offer to show it. */
export function useSaved() {
  const { notify } = useShell();
  return (r, text) => r?.file && notify(text || "Saved: " + base(r.file), { tone: "success", action: "Show in folder", run: () => ws("reveal", { path: r.file }).catch((e) => notify(e.message, { tone: "error" })) });
}
/** Rows of objects as a table. Column names come from the rows, times are shown as dates. */
export function AutoTable({ rows, label, skip = [], extra }) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r || {})))].filter((k) => !skip.includes(k) && rows.some((r) => r[k] !== null && typeof r[k] !== "object"));
  const show = (k, v) => (v == null ? "" : /^(at|time|when|date)$/i.test(k) && (typeof v === "number" || !Number.isNaN(Date.parse(v))) ? new Date(v).toLocaleString("en-IN") : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" ? v.toLocaleString("en-IN") : String(v));
  return (
    <div className="w-table">
      <table aria-label={label}>
        <thead><tr>{keys.map((k) => <th key={k}>{human(k)}</th>)}{extra && <th><span className="w-sr">Actions</span></th>}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{keys.map((k) => <td key={k}>{show(k, r[k])}</td>)}{extra && <td className="w-row">{extra(r)}</td>}</tr>)}</tbody>
      </table>
    </div>
  );
}
/** Destination sheets that a project writes. */
export const sheetNames = (p) => (p?.sheets || []).map((s) => s.name);
/** Columns of the preview may be names or objects. */
export const colsOf = (c) => (c || []).map((x) => (typeof x === "string" ? { name: x } : { ...x, name: x.name ?? x.title ?? "" }));
