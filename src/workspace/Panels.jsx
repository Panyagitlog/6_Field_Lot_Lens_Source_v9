import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Circle, Copy, Highlighter, Image as ImageIcon, Link2, MessageSquare, MousePointer2, Pencil, Redo2, RotateCw, Slash, Square, Trash2, Type, Underline, Undo2 } from "lucide-react";
import { Loading, PageImage, Pager, Problem, useShell } from "./parts.jsx";
import { useLoad, ws } from "./ws.js";

/** Undo and redo for a value. */
export function useHistory(first) {
  const [h, set] = useState({ past: [], now: first, next: [] });
  return {
    value: h.now,
    set: (v) => set((x) => ({ past: [...x.past.slice(-99), x.now], now: typeof v === "function" ? v(x.now) : v, next: [] })),
    /** Continue the current step, for dragging. */
    adjust: (v) => set((x) => ({ ...x, now: typeof v === "function" ? v(x.now) : v })),
    reset: (v) => set({ past: [], now: v, next: [] }),
    undo: () => set((x) => (x.past.length ? { past: x.past.slice(0, -1), now: x.past.at(-1), next: [x.now, ...x.next] } : x)),
    redo: () => set((x) => (x.next.length ? { past: [...x.past, x.now], now: x.next[0], next: x.next.slice(1) } : x)),
    canUndo: h.past.length > 0,
    canRedo: h.next.length > 0,
  };
}
const History = ({ h }) => <><button className="ctl quiet" title="Undo (Ctrl Z)" aria-label="Undo" disabled={!h.canUndo} onClick={h.undo}><Undo2 /></button><button className="ctl quiet" title="Redo (Ctrl Y)" aria-label="Redo" disabled={!h.canRedo} onClick={h.redo}><Redo2 /></button></>;
function useKeys(h, remove) {
  const live = useRef();
  live.current = { h, remove };
  useEffect(() => {
    const f = (e) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase(),
        c = e.ctrlKey || e.metaKey;
      if (c && k === "z") { e.preventDefault(); e.shiftKey ? live.current.h.redo() : live.current.h.undo(); }
      else if (c && k === "y") { e.preventDefault(); live.current.h.redo(); }
      else if (k === "delete" || k === "backspace") live.current.remove();
    };
    document.addEventListener("keydown", f);
    return () => document.removeEventListener("keydown", f);
  }, []);
}
/** Page order editor. The plan is a list of {file, page, rotate}. */
export function Organizer({ files, onChange }) {
  const h = useHistory([]),
    [sel, pick] = useState([]),
    drag = useRef(-1),
    last = useRef(0),
    load = useLoad(async () => (await Promise.all(files.map((f) => ws("page", { path: f.path, width: 60 })))).flatMap((r, file) => Array.from({ length: r.pages }, (_, i) => ({ id: file + "-" + (i + 1), file, page: i + 1, rotate: 0 }))), [files.map((f) => f.path).join("|")]);
  useEffect(() => { if (load.data) { h.reset(load.data); pick([]); } }, [load.data]);
  useEffect(() => onChange(h.value.map(({ file, page, rotate }) => ({ file, page, rotate }))), [h.value]);
  const on = (id) => sel.includes(id),
    any = sel.length > 0;
  const remove = () => { if (!any) return; h.set((l) => l.filter((p) => !on(p.id))); pick([]); };
  useKeys(h, remove);
  if (load.error) return <Problem text={load.error} retry={load.reload} />;
  if (load.loading) return <Loading label="Reading pages" />;
  const rotate = () => h.set((l) => l.map((p) => (on(p.id) ? { ...p, rotate: (p.rotate + 90) % 360 } : p)));
  const dup = () => h.set((l) => l.flatMap((p) => (on(p.id) ? [p, { ...p, id: crypto.randomUUID() }] : [p])));
  const shift = (d) => h.set((l) => { const n = [...l], order = d < 0 ? n.map((_, i) => i) : n.map((_, i) => n.length - 1 - i); for (const i of order) if (on(n[i].id) && n[i + d] && !on(n[i + d].id)) [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const click = (e, i, id) => { if (e.shiftKey) { const [a, b] = [last.current, i].sort((x, y) => x - y); pick(h.value.slice(a, b + 1).map((p) => p.id)); } else { pick(e.ctrlKey || e.metaKey ? (on(id) ? sel.filter((x) => x !== id) : [...sel, id]) : on(id) && sel.length === 1 ? [] : [id]); last.current = i; } };
  return (
    <div className="w-organizer">
      <div className="w-row w-toolbar"><History h={h} /><button className="ctl" disabled={!any} onClick={() => shift(-1)}><ArrowLeft />Earlier</button><button className="ctl" disabled={!any} onClick={() => shift(1)}>Later<ArrowRight /></button><button className="ctl" disabled={!any} onClick={rotate}><RotateCw />Rotate</button><button className="ctl" disabled={!any} onClick={dup}><Copy />Duplicate</button><button className="ctl" disabled={!any} onClick={remove}><Trash2 />Remove</button><button className="ctl quiet" onClick={() => pick(any ? [] : h.value.map((p) => p.id))}>{any ? "Clear selection" : "Select all"}</button><span className="w-muted w-push">{h.value.length} pages{any && ", " + sel.length + " selected"}</span></div>
      <div className="w-pages">{h.value.map((p, i) => (
        <button key={p.id} className="w-leaf" aria-pressed={on(p.id)} aria-label={"Page " + (i + 1) + ", from " + files[p.file]?.name + " page " + p.page} draggable onClick={(e) => click(e, i, p.id)} onDragStart={() => (drag.current = i)} onDragOver={(e) => drag.current >= 0 && e.preventDefault()} onDrop={(e) => { e.preventDefault(); const a = drag.current; drag.current = -1; if (a >= 0 && a !== i) h.set((l) => { const n = [...l]; n.splice(i, 0, ...n.splice(a, 1)); return n; }); }}>
          <span style={{ transform: p.rotate ? `rotate(${p.rotate}deg)${p.rotate % 180 ? " scale(.74)" : ""}` : undefined }}>{files[p.file] && <PageImage lazy path={files[p.file].path} page={p.page} width={170} />}</span>
          <small><b>{i + 1}</b>{files.length > 1 && files[p.file]?.name}</small>
        </button>))}</div>
    </div>
  );
}
const TOOLS = [["select", "Select", MousePointer2], ["text", "Text", Type], ["highlight", "Highlight", Highlighter], ["underline", "Underline", Underline], ["rect", "Rectangle", Square], ["ellipse", "Ellipse", Circle], ["line", "Line", Slash], ["ink", "Draw", Pencil], ["image", "Image or signature picture", ImageIcon], ["note", "Comment", MessageSquare], ["link", "Link", Link2]];
const clamp = (n, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const within = (n, size = 0) => clamp(n, Math.max(0, -size), Math.max(0, 1 - Math.max(0, size))); // Lines can run up or left.
/** Draw on one page at a time. Positions are fractions of the page, measured from the top left. */
export function Stage({ file, mode, onChange }) {
  const editor = mode === "editor",
    single = mode === "crop",
    h = useHistory([]),
    [page, setPage] = useState(1),
    [size, setSize] = useState(null),
    [tool, setTool] = useState(editor ? "text" : "area"),
    [sel, setSel] = useState(null),
    [draft, setDraft] = useState(null),
    [style, setStyle] = useState({ color: "#1f2937", stroke: 2, size: 14 }),
    [picture, setPicture] = useState(null),
    ref = useRef(null),
    drag = useRef(null),
    seq = useRef(0),
    { notify } = useShell();
  useEffect(() => { h.reset([]); setPage(1); setSel(null); }, [file.path]);
  useEffect(() => onChange(h.value.map(({ id: _, ...o }) => o)), [h.value]);
  useKeys(h, () => sel && (h.set((l) => l.filter((o) => o.id !== sel)), setSel(null)));
  const at = (e) => { const r = ref.current.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)]; };
  const norm = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
  const add = (o) => { const n = { id: ++seq.current, page, color: style.color, ...o }; h.set((l) => (single ? [n] : [...l, n])); setSel(n.id); return n; };
  const item = h.value.find((o) => o.id === sel),
    patch = (x, step = true) => (step ? h.set : h.adjust)((l) => l.map((o) => (o.id === sel ? { ...o, ...x } : o)));
  const down = (e) => {
    if (e.button) return;
    const p = at(e),
      target = e.target.closest("[data-id]");
    ref.current.setPointerCapture(e.pointerId);
    if (target && (tool === "select" || !editor || e.target.dataset.grip)) {
      const o = h.value.find((x) => x.id === Number(target.dataset.id));
      setSel(o.id);
      drag.current = { kind: e.target.dataset.grip ? "size" : "move", from: p, o, moved: false };
      return;
    }
    if (tool === "select") return setSel(null);
    drag.current = { kind: "new", from: p, points: [p] };
    setDraft({ type: tool, ...norm(p, p), points: [p], from: p, to: p });
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    if (d.kind === "new") {
      if (tool === "ink") d.points.push(p);
      setDraft({ type: tool, ...norm(d.from, p), points: [...d.points], from: d.from, to: p });
      return;
    }
    const dx = p[0] - d.from[0], dy = p[1] - d.from[1];
    if (!d.moved && Math.hypot(dx, dy) < 0.004) return;
    const next = d.kind === "size" ? { w: clamp(d.o.w + dx, 0.005, 1 - d.o.x), h: clamp(d.o.h + dy, 0.005, 1 - d.o.y) } : { x: within(d.o.x + dx, d.o.w), y: within(d.o.y + dy, d.o.h) };
    if (d.o.points && d.kind === "move") next.points = d.o.points.map(([x, y]) => [clamp(x + next.x - d.o.x), clamp(y + next.y - d.o.y)]);
    (d.moved ? h.adjust : h.set)((l) => l.map((o) => (o.id === d.o.id ? { ...o, ...next } : o)));
    d.moved = true;
  };
  const up = (e) => {
    const d = drag.current;
    drag.current = null;
    setDraft(null);
    if (d?.kind !== "new") return;
    const p = at(e),
      b = norm(d.from, p),
      small = b.w < 0.006 && b.h < 0.006;
    if (tool === "text") add({ type: "text", x: d.from[0], y: d.from[1], w: 0.3, h: 0.03, text: "Text", size: style.size, bold: false });
    else if (tool === "note") add({ type: "note", x: d.from[0], y: d.from[1], w: 0.03, h: 0.03, text: "Comment" });
    else if (tool === "image") {
      if (!picture) return notify("Choose a PNG or JPG picture first.");
      const w = small ? 0.25 : b.w;
      add({ type: "image", x: d.from[0], y: d.from[1], ...(small ? {} : { x: b.x, y: b.y }), w, h: ((w * size.width) / size.height) * (picture.h / picture.w), data: picture.data });
    } else if (tool === "ink") { if (d.points.length > 1) { const xs = d.points.map((q) => q[0]), ys = d.points.map((q) => q[1]); add({ type: "ink", x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), points: d.points, stroke: style.stroke }); } }
    else if (small) setSel(null);
    else if (tool === "line") add({ type: "line", x: d.from[0], y: d.from[1], w: p[0] - d.from[0], h: p[1] - d.from[1], stroke: style.stroke });
    else if (tool === "link") add({ type: "link", ...b, text: "https://" });
    else if (mode === "fields") add({ ...b, name: "Field " + (h.value.length + 1), kind: "text", options: [] });
    else add({ ...(editor ? { type: tool, stroke: style.stroke, ...(tool === "highlight" ? { color: "#facc15" } : {}) } : {}), ...b });
    if (["text", "note", "link"].includes(tool)) setTool("select");
  };
  const k = size ? size.width / (size.pageWidth || size.width) : 1; // Page points to image pixels.
  const list = h.value.filter((o) => o.page === page);
  const W = size?.width || 1, H = size?.height || 1;
  const shape = (o, ghost) => {
    const X = o.x * W, Y = o.y * H, w = o.w * W, y = o.h * H, on = !ghost && o.id === sel,
      line = { stroke: o.color || style.color, strokeWidth: (o.stroke || style.stroke) * k, fill: "none" };
    const body = o.type === "ink" ? <polyline points={o.points.map((p) => p[0] * W + "," + p[1] * H).join(" ")} {...line} strokeLinecap="round" />
      : o.type === "line" ? <line x1={(o.from?.[0] ?? o.x) * W} y1={(o.from?.[1] ?? o.y) * H} x2={(o.to?.[0] ?? o.x + o.w) * W} y2={(o.to?.[1] ?? o.y + o.h) * H} {...line} />
      : o.type === "underline" ? <line x1={X} x2={X + w} y1={Y + y} y2={Y + y} {...line} />
      : o.type === "ellipse" ? <ellipse cx={X + w / 2} cy={Y + y / 2} rx={w / 2} ry={y / 2} {...line} />
      : o.type === "rect" ? <rect x={X} y={Y} width={w} height={y} {...line} />
      : o.type === "highlight" ? <rect x={X} y={Y} width={w} height={y} fill={o.color || "#facc15"} opacity=".35" />
      : o.type === "image" ? (o.data ? <image href={o.data} x={X} y={Y} width={w} height={y} preserveAspectRatio="none" /> : <rect x={X} y={Y} width={w} height={y} className="w-region" />)
      : o.type === "text" ? (o.text ? <text x={X} y={Y} fill={o.color} fontSize={o.size * k} fontWeight={o.bold ? 700 : 400} fontFamily="Inter, sans-serif">{o.text.split("\n").map((t, i) => <tspan key={i} x={X} y={Y + (i + 0.82) * o.size * k * 1.25}>{t || " "}</tspan>)}</text> : null)
      : o.type === "note" ? <rect x={X} y={Y} width={w} height={y} rx={W / 200} fill="#facc15" stroke="#854d0e" />
      : <rect x={X} y={Y} width={w} height={y} className={"w-region " + (mode === "redact" ? "black" : "")} />;
    const box = o.type === "text" ? { x: X, y: Y, width: Math.max(...(o.text || " ").split("\n").map((t) => t.length)) * o.size * k * 0.56 + 8, height: (o.text || " ").split("\n").length * o.size * k * 1.25 } : { x: Math.min(X, X + w), y: Math.min(Y, Y + y), width: Math.abs(w), height: Math.abs(y) };
    return <g key={o.id || "draft"} data-id={o.id}>{body}<rect {...box} fill="transparent" className={on ? "w-selected" : ""} />{on && !["text", "line", "ink", "note"].includes(o.type) && <rect data-grip="1" x={X + w - W / 120} y={Y + y - W / 120} width={W / 60} height={W / 60} className="w-grip" />}{mode === "fields" && !ghost && <text x={X + 4} y={Y + Math.min(y - 3, 16 * k)} fontSize={9 * k} className="w-tag">{o.name}</text>}</g>;
  };
  const HINT = { redact: "Drag over everything that must be removed. The page is rebuilt without the content underneath.", crop: "Drag over the area to keep.", area: "Drag over each area to hide.", fields: "Drag to place a field, then name it." };
  return (
    <div className="w-stage">
      <div className="w-row w-toolbar">
        <History h={h} />
        {editor && TOOLS.map(([id, t, I]) => <button key={id} className="ctl quiet" title={t} aria-label={t} aria-pressed={tool === id} onClick={() => setTool(id)}><I /></button>)}
        {!editor && <span className="w-muted">{HINT[mode]}</span>}
        <button className="ctl quiet" aria-label="Delete selected" title="Delete selected" disabled={!item} onClick={() => { h.set((l) => l.filter((o) => o.id !== sel)); setSel(null); }}><Trash2 /></button>
        <span className="w-push">{size?.pages > 1 && <Pager page={page} pages={size.pages} onPage={(n) => { setPage(n); setSel(null); }} />}</span>
      </div>
      {editor && (
        <div className="w-row w-toolbar">
          <label>Colour <input type="color" value={item?.color || style.color} onChange={(e) => { setStyle({ ...style, color: e.target.value }); if (item) patch({ color: e.target.value }); }} /></label>
          {(item?.type || tool) === "text" ? <><label>Size <input type="number" min={4} max={300} value={item?.size ?? style.size} onChange={(e) => { const n = clamp(Number(e.target.value) || 12, 4, 300); setStyle({ ...style, size: n }); if (item) patch({ size: n }); }} /></label>{item && <label className="w-check"><input type="checkbox" checked={!!item.bold} onChange={(e) => patch({ bold: e.target.checked })} />Bold</label>}</> : <label>Line <input type="number" min={1} max={40} value={item?.stroke ?? style.stroke} onChange={(e) => { const n = clamp(Number(e.target.value) || 1, 1, 40); setStyle({ ...style, stroke: n }); if (item) patch({ stroke: n }); }} /></label>}
          {tool === "image" && <label className="ctl">{picture ? "Change picture" : "Choose picture"}<input className="w-sr" type="file" accept="image/png,image/jpeg" onChange={(e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 8e6) return notify("Choose a picture under 8 MB."); const r = new FileReader(); r.onload = () => { const i = new Image(); i.onload = () => setPicture({ data: r.result, w: i.width, h: i.height }); i.onerror = () => notify("This picture cannot be read."); i.src = r.result; }; r.readAsDataURL(f); }} /></label>}
          {item && ["text", "note", "link"].includes(item.type) && <textarea aria-label="Text of the selected item" rows={item.type === "link" ? 1 : 2} autoFocus onFocus={(e) => e.target.select()} value={item.text} onChange={(e) => patch({ text: e.target.value }, false)} />}
        </div>
      )}
      {mode === "fields" && item && (
        <div className="w-row w-toolbar">
          <label>Name <input value={item.name} maxLength={80} onChange={(e) => patch({ name: e.target.value }, false)} /></label>
          <label>Type <select value={item.kind} onChange={(e) => patch({ kind: e.target.value, options: ["radio", "dropdown"].includes(e.target.value) ? (item.options.length ? item.options : ["Yes", "No"]) : [] })}>{[["text", "Text"], ["date", "Date"], ["checkbox", "Checkbox"], ["radio", "Radio buttons"], ["dropdown", "Dropdown"]].map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></label>
          {["radio", "dropdown"].includes(item.kind) && <label className="w-grow">Options, separated by commas <input value={item.options.join(",")} onChange={(e) => patch({ options: e.target.value.split(",") }, false)} /></label>}
        </div>
      )}
      <div className="w-canvas"><div className={"w-sheet tool-" + tool} ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setDraft(null); }}>
        <PageImage path={file.path} page={page} width={1100} onInfo={setSize} />
        {size && <svg viewBox={`0 0 ${W} ${H}`}>{list.map((o) => shape(o))}{draft && !["text", "note"].includes(draft.type) && shape(draft, true)}</svg>}
      </div></div>
      <p className="w-muted">{h.value.length ? h.value.length + (h.value.length === 1 ? " item" : " items") + " on " + new Set(h.value.map((o) => o.page)).size + " page(s)" : "Nothing added yet"}</p>
    </div>
  );
}
export function FormFill({ file, onChange }) {
  const r = useLoad(() => ws("fields", { path: file.path }), [file.path]),
    [v, set] = useState({});
  useEffect(() => { set({}); onChange([]); }, [file.path]);
  if (r.loading) return <Loading label="Reading form fields" />;
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  const list = r.data.filter((f) => ["text", "checkbox", "radio", "dropdown", "list"].includes(f.type));
  if (!list.length) return <p className="w-note">This PDF has no fillable fields. Use Create form fields or the PDF editor.</p>;
  const put = (name, value) => { const n = { ...v, [name]: value }; set(n); onChange(Object.entries(n).map(([k, x]) => ({ name: k, value: x }))); };
  return <div className="w-params">{list.map((f) => { const x = v[f.name] ?? f.value; return f.type === "checkbox" ? <label key={f.name} className="w-check"><input type="checkbox" disabled={f.readOnly} checked={!!x} onChange={(e) => put(f.name, e.target.checked)} />{f.name}</label> : <label key={f.name} className="w-field"><span>{f.name}</span>{f.type === "text" ? <input disabled={f.readOnly} value={x} onChange={(e) => put(f.name, e.target.value)} /> : <select disabled={f.readOnly} value={x} onChange={(e) => put(f.name, e.target.value)}><option value="">Not selected</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>}</label>; })}</div>;
}
