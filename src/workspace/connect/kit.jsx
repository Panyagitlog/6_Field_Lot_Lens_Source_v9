import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Copy, Download, ExternalLink, FileCheck2, FileStack, FolderOpen, FolderSearch, Forward, Link2, ListChecks, MessageSquareText, MoreHorizontal, Pause, Play, Send, ShieldCheck, Upload, X } from "lucide-react";
import { Blank, Dialog, Kind, Loading, Menu, PageImage, Pager, Problem, Tabs, Thumb, useAction, useShell } from "../parts.jsx";
import { FileView } from "../DataHub.jsx";
import "./connect.css";
import { bytes, count, folder, useLoad, useWorkspace, when, ws } from "../ws.js";

export const ext = (n) => (/\.([a-z0-9]{1,8})$/i.exec(n || "")?.[1] || "").toLowerCase();
export const clock = (t) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
export const day = (t) => {
  const d = new Date(t),
    n = new Date(),
    y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
  return d.toDateString() === n.toDateString() ? "Today" : d.toDateString() === y.toDateString() ? "Yesterday" : d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== n.getFullYear() ? { year: "numeric" } : {}) });
};
export const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
export const plainDay = (s) => (s ? new Date(s + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
export const PRESENCE = { available: "Available", busy: "Busy", away: "Away", dnd: "Do not disturb", offline: "Offline" };
const TONES = ["violet", "aqua", "coral", "amber", "mint"];
const tone = (s) => TONES[[...String(s)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 5];
export const initials = (n) => String(n || "?").trim().split(/\s+/).filter((_, i, a) => !i || i === a.length - 1).map((w) => [...w][0]).join("").toUpperCase();
export const Avatar = ({ id, name, state, size = 34 }) => <span className="c-face" data-tone={tone(id || name)} style={{ width: size, height: size, fontSize: size * 0.37 }} aria-hidden="true">{initials(name)}{state && <i data-state={state} />}</span>;
export const Presence = ({ state }) => <span className="c-presence"><i data-state={state} />{PRESENCE[state] || state}</span>;

/** Settings of this screen, kept for this employee on this computer. */
const PREFS = { enter: true, details: true, list: 304, side: 316, view: "list", keys: {} };
export function usePrefs(user) {
  const k = "lotlens." + user + ".connect",
    [v, set] = useState(() => { try { return { ...PREFS, ...JSON.parse(localStorage.getItem(k)) }; } catch { return PREFS; } });
  return [v, (patch) => set((old) => { const n = { ...old, ...patch }; try { localStorage.setItem(k, JSON.stringify(n)); window.dispatchEvent(new Event("ll:connect-prefs")); } catch { /* Kept until the window closes. */ } return n; })];
}

/** The copy to the NAS that is running now. */
export const sending = (s) => s.transfers.find((t) => t.kind !== "Opening" && ["waiting", "running"].includes(t.state));

// --- text ----------------------------------------------------------------------------------------------------------
const INLINE = /(`[^`\n]+`)|(\*\*(?=\S)[^\n]+?\*\*)|(~~(?=\S)[^\n]+?~~)|((?<![\w])_(?=\S)[^_\n]+_(?!\w))|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/;
/** Formatting is turned into elements, never into HTML, so a message cannot carry code. */
function inline(text, names, link, key = "") {
  const m = INLINE.exec(text);
  if (!m) return mention(text, names, key);
  const [s] = m,
    k = key + m.index,
    inner = (n) => inline(s.slice(n, -n), names, link, k + ".");
  return [
    ...mention(text.slice(0, m.index), names, key + "a"),
    m[1] ? <code key={k}>{s.slice(1, -1)}</code> : m[2] ? <b key={k}>{inner(2)}</b> : m[3] ? <s key={k}>{inner(2)}</s> : m[4] ? <em key={k}>{inner(1)}</em> : <button key={k} className="c-link" onClick={() => link(s)}>{s}</button>,
    ...inline(text.slice(m.index + s.length), names, link, key + "b"),
  ];
}
function mention(text, names, key) {
  if (!names || !text.includes("@")) return text ? [text] : [];
  return text.split(names).map((p, i) => (i % 2 ? <span key={key + "m" + i} className="c-mention">{p}</span> : p)).filter((x) => x !== "");
}
export const nameMatch = (people) => new RegExp("(@(?:" + ["everyone", ...people.map((p) => p.name)].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\w]))", "i");
export const Rich = React.memo(function Rich({ text, names }) {
  const [, act] = useAction(),
    link = (url) => act("l", () => ws("connect.link", { url }));
  const out = [];
  let list = null;
  const flush = () => { if (list) out.push(React.createElement(list.tag, { key: "l" + out.length }, list.items)); list = null; };
  text.split(/```(?:\w+\n)?([\s\S]*?)```/).forEach((part, i) => {
    if (i % 2) { flush(); out.push(<pre key={"c" + i}><code>{part.replace(/^\n|\n$/g, "")}</code></pre>); return; }
    for (const line of part.replace(/^\n|\n$/g, "").split("\n")) {
      const b = /^\s*[-•*]\s+(.*)/.exec(line),
        n = /^\s*\d{1,3}[.)]\s+(.*)/.exec(line),
        tag = b ? "ul" : n ? "ol" : "";
      if (tag) {
        if (list?.tag !== tag) { flush(); list = { tag, items: [] }; }
        list.items.push(<li key={list.items.length}>{inline((b || n)[1], names, link)}</li>);
      } else { flush(); if (line.trim() || part.trim()) out.push(<p key={"p" + out.length}>{line ? inline(line, names, link) : "\u00a0"}</p>); }
    }
    flush();
  });
  return <div className="c-text">{out}</div>;
});

// --- files ---------------------------------------------------------------------------------------------------------
const PICTURE = /^(jpe?g|png|webp|gif|bmp|avif)$/,
  MEDIA = /^(webm|mp4|m4a|mp3|wav|ogg|opus)$/;
export const isPicture = (f) => PICTURE.test(ext(f.name));
/** A picture in a conversation is fetched when it scrolls into view. */
export function Picture({ message, file, size = 420 }) {
  const ref = useRef(null),
    [s, set] = useState({});
  useEffect(() => {
    let live = true;
    const o = new window.IntersectionObserver((e) => { if (!e.some((x) => x.isIntersecting)) return; o.disconnect(); ws("connect.open", { message, file: file.id }).then((f) => live && set({ f }), (e2) => live && set({ error: e2.message })); }, { rootMargin: "200px" });
    o.observe(ref.current);
    return () => { live = false; o.disconnect(); };
  }, [message, file.id]);
  return <span className="c-picture" ref={ref}>{s.f ? <PageImage path={s.f.path} width={size} alt={file.name} /> : s.error ? <small role="alert">{s.error}</small> : <i className="c-wait" />}</span>;
}
/** Voice, music and short video. The bytes are read after the integrity check and freed when the player closes. */
export function Player({ message, file, video }) {
  const el = useRef(null),
    [src, set] = useState(""),
    [on, playing] = useState(false),
    [at, move] = useState(0),
    [speed, rate] = useState(1),
    [busy, act] = useAction(),
    known = Number(/\((\d+) s\)/.exec(file.name)?.[1]) || 0,
    [len, length] = useState(known);
  useEffect(() => () => src && URL.revokeObjectURL(src), [src]);
  useEffect(() => { if (el.current) el.current.playbackRate = speed; }, [speed, src]);
  const e = ext(file.name),
    show = (n) => Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
  const toggle = () => act("p", async () => {
    if (src) return on ? el.current.pause() : el.current.play();
    const data = await ws("connect.play", { message, file: file.id });
    set(URL.createObjectURL(new Blob([data], { type: (video ? "video/" : "audio/") + (e === "mp3" ? "mpeg" : e === "m4a" ? "mp4" : e) })));
    setTimeout(() => el.current?.play().catch(() => {}), 60);
  });
  const events = { onPlay: () => playing(true), onPause: () => playing(false), onEnded: () => { playing(false); move(0); }, onTimeUpdate: (x) => move(x.currentTarget.currentTime), onLoadedMetadata: (x) => Number.isFinite(x.currentTarget.duration) && length(x.currentTarget.duration) };
  if (video) return src ? <video className="c-video" ref={el} src={src} controls /> : <button className="ctl" disabled={!!busy} onClick={toggle}><Play />{busy ? "Checking the file" : "Play video"}</button>;
  return (
    <span className="c-voice">
      <button className="c-round" aria-label={on ? "Pause" : "Play " + file.name} disabled={!!busy} onClick={toggle}>{on ? <Pause size={15} /> : <Play size={15} />}</button>
      <input type="range" aria-label="Position" min={0} max={len || 1} step={0.1} value={Math.min(at, len || 1)} disabled={!src} onChange={(x) => { el.current.currentTime = Number(x.target.value); }} />
      <span className="w-num">{show(at || len)}</span>
      <button className="ctl quiet" aria-label={"Playback speed " + speed} onClick={() => rate(speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1)}>{speed}×</button>
      {src && <audio ref={el} src={src} {...events} />}
    </span>
  );
}
/** The actions every shared file has, wherever it is shown. */
export function useFileMenu({ share, review, version, handoff }) {
  const [, act] = useAction(),
    { notify, open } = useShell(),
    [w] = useWorkspace(),
    [at, show] = useState(null),
    [view, look] = useState(null);
  const id = (f) => ({ message: f.message, file: f.id }),
    can = w.boot?.permissions || {};
  const items = (f) => {
    const send = (app) => act("s", async () => { const r = await ws("connect.open", id(f)); ["checker", "extraction", "split"].includes(app) ? handoff(app, [r.path]) : open(app, { files: [r] }); });
    return [
      ["Preview and details", FileCheck2, () => look(f)],
      ["Open in default program", ExternalLink, () => act("o", async () => { const r = await ws("connect.open", id(f)); await ws("open", { path: r.path }); })],
      ["Save a copy", Download, () => act("d", async () => { const p = await ws("connect.saveAs", id(f)); notify("Saved and verified", { tone: "success", action: "Show", run: () => ws("reveal", { path: p }).catch((e) => notify(e.message, { tone: "error" })) }); })],
      can.hubWrite && ["Copy to DataHub workspace", ArrowDownToLine, () => act("h", async () => { const r = await ws("connect.open", id(f)); await ws("hub.copy", { items: [{ path: r.path, dest: "Workspace/From Connect/" + f.place.replace(/[\\/:*?"<>|]/g, "_") + "/" + r.name }] }); notify("Copy to the DataHub workspace started"); })],
      f.mode === "ref" && can.hubRead && ["Open containing folder", FolderSearch, () => act("l", async () => { await ws("connect.locate", id(f)); open("datahub", { path: f.path }); })],
      ["Share again", Forward, () => share({ forward: f.message, name: f.name })],
      version && ["Share a new version", Upload, () => version(f)],
      review && ["Request review", ListChecks, () => review(f)],
      ext(f.name) === "pdf" && ["Use in Enrollment Verify", FileCheck2, () => send("checker")],
      ext(f.name) === "pdf" && ["Use in PDF Split", FileStack, () => send("split")],
      ["Use in Document Studio", FileStack, () => send("studio")],
    ];
  };
  return {
    open: (f) => look(f),
    menu: (e, f) => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); show({ x: e.clientX || r.left, y: e.clientY || r.bottom, f }); },
    node: <>{at && <Menu at={at} close={() => show(null)} items={items(at.f)} />}{view && <Viewer key={view.id} file={view} close={() => look(null)} items={items(view)} />}</>,
  };
}
export const FileCard = ({ f, onOpen, onMenu }) => (
  <span className="c-file" onContextMenu={(e) => onMenu(e, f)}>
    <button className="c-file-main" title={f.name} onClick={() => onOpen(f)}><Kind ext={ext(f.name)} size={20} /><span><b>{f.name}</b><small>{f.mode === "ref" ? <><Link2 size={11} /> NAS file</> : <><ShieldCheck size={11} /> Verified copy</>} · {bytes(f.size)}{f.versionOf ? " · New version" : ""}{f.comments?.length ? " · " + count(f.comments.length, "comment") : ""}</small></span></button>
    <button className="ctl quiet" aria-label={"Actions for " + f.name} aria-haspopup="menu" onClick={(e) => onMenu(e, f)}><MoreHorizontal /></button>
  </span>
);
const STATE = { available: "Available and unchanged in size", changed: "Changed since it was shared", missing: "The source file is missing", denied: "You do not have access to the source folder", offline: "The NAS is not connected" };
function Pages({ file }) {
  const got = useLoad(() => ws("connect.open", { message: file.message, file: file.id }), [file.id]),
    view = useLoad(async () => (got.data ? ws("connect.preview", { path: got.data.path }) : null), [got.data?.path]),
    [page, set] = useState(1);
  if (got.error) return <Problem text={got.error} retry={got.reload} />;
  if (!got.data || (view.loading && !view.data) || (!view.data && !view.error)) return <Loading label="Checking the file" />;
  return <>{view.data?.kind === "pdf" && view.data.pages > 1 && <Pager page={page} pages={view.data.pages} onPage={set} />}<div className="w-view c-view"><FileView path={got.data.path} view={view} page={page} /></div></>;
}
function Viewer({ file, close, items }) {
  const [tab, go] = useState("preview"),
    [w] = useWorkspace(),
    [text, set] = useState(""),
    [busy, act] = useAction(),
    { notify } = useShell(),
    info = useLoad(() => ws("connect.inspect", { message: file.message, file: file.id }), [file.id]),
    all = useLoad(() => ws("connect.files"), [w.connectRev]),
    line = (all.data || []).filter((x) => (x.versionOf || x.id) === (file.versionOf || file.id)),
    [other, compare] = useState(""),
    now = all.data?.find((x) => x.id === file.id) || file,
    e = ext(file.name),
    second = line.find((x) => x.id === other);
  const say = () => act("c", async () => { await ws("connect.act", { id: file.message, type: "comment", text, file: file.id }); set(""); });
  return (
    <Dialog wide title={file.name} close={close} footer={<>{items.slice(1, 3).map(([t, I, run]) => <button key={t} className="ctl" onClick={run}><I />{t}</button>)}<button className="ctl" onClick={close}>Close</button></>}>
      <div className="c-viewer">
        {info.data && !["available"].includes(info.data.status) && <Problem text={STATE[info.data.status]} />}
        <Tabs label="File sections" value={tab} onChange={go} items={[["preview", "Preview"], ["details", "Properties"], ["versions", "Versions (" + (line.length || 1) + ")"], ["comments", "Comments (" + (now.comments?.length || 0) + ")"]]} />
        {tab === "preview" && (MEDIA.test(e) ? <Player message={file.message} file={file} video={/^(mp4|webm)$/.test(e) && !file.voice} /> : <Pages file={file} />)}
        {tab === "details" && <dl className="c-facts"><dt>Shared by</dt><dd>{file.by}, {when(file.at)}</dd><dt>Conversation</dt><dd>{file.place}</dd><dt>Size</dt><dd>{bytes(file.size)} ({file.size.toLocaleString("en-IN")} bytes)</dd><dt>Stored as</dt><dd>{file.mode === "ref" ? "Link to the original on the NAS. No copy was made." : "Verified copy in Connect storage."}</dd>{file.path && <><dt>Folder</dt><dd>{folder(file.path)}</dd></>}<dt>State</dt><dd>{info.loading ? "Checking" : STATE[info.data?.status] || info.error}</dd><dt>SHA-256</dt><dd className="c-hash">{file.sha}<button className="ctl quiet" aria-label="Copy SHA-256" onClick={() => navigator.clipboard.writeText(file.sha).then(() => notify("SHA-256 copied"), () => notify("Copying is not available", { tone: "error" }))}><Copy /></button></dd></dl>}
        {tab === "versions" && <>
          <ul className="c-lines">{line.map((x, i) => <li key={x.id}><span><b>{x.name}</b><small>{x.by}, {when(x.at)} · {bytes(x.size)}{i === 0 ? " · Newest" : ""}{x.sha === file.sha && x.id !== file.id ? " · Same content" : ""}</small></span>{x.id !== file.id && <button className="ctl" aria-pressed={other === x.id} onClick={() => compare(other === x.id ? "" : x.id)}>Compare</button>}</li>)}</ul>
          {second ? <div className="c-pair">{[file, second].map((x) => <section key={x.id}><b>{x.name}</b><small>{when(x.at)} · {bytes(x.size)}</small><Pages file={x} /></section>)}</div> : line.length < 2 && <p className="w-muted">Use “Share a new version” to keep corrected files together.</p>}
        </>}
        {tab === "comments" && <>
          {now.comments?.length ? <ul className="c-lines">{now.comments.map((c) => <li key={c.id}><span><b>{c.name}</b><small>{when(c.at)}</small><p>{c.text}</p></span></li>)}</ul> : <Blank icon={MessageSquareText} title="No comments">Members of this conversation can comment.</Blank>}
          <div className="c-inline"><input aria-label="Comment" value={text} maxLength={2000} placeholder="Write a comment" onChange={(x) => set(x.target.value)} onKeyDown={(x) => x.key === "Enter" && text.trim() && say()} /><button className="ctl primary" disabled={!text.trim() || !!busy} onClick={say}><Send />Add</button></div>
        </>}
      </div>
    </Dialog>
  );
}

// --- choosing people and conversations -----------------------------------------------------------------------------
export function PeoplePicker({ people, value, onChange, label = "Employees" }) {
  const [q, set] = useState(""),
    list = people.filter((p) => (p.name + " " + p.code + " " + p.department).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <fieldset className="c-pick"><legend>{label}</legend>
      <input type="search" aria-label="Search employees" placeholder="Search by name or code" value={q} onChange={(e) => set(e.target.value)} />
      <div>{list.map((p) => <label key={p.id}><input type="checkbox" checked={value.includes(p.id)} onChange={(e) => onChange(e.target.checked ? [...value, p.id] : value.filter((x) => x !== p.id))} /><Avatar id={p.id} name={p.name} state={p.state} size={28} /><span>{p.name}<small>{[p.designation, p.department].filter(Boolean).join(", ") || (p.role === "SUPER_ADMIN" ? "Super Admin" : "Head Office")}</small></span></label>)}{!list.length && <p className="w-muted">{people.length ? "No employee matches." : "Employees appear here after they open Connect for the first time."}</p>}</div>
    </fieldset>
  );
}
export function PlacePicker({ value, onChange, single }) {
  const [w] = useWorkspace(),
    list = (w.connect?.conversations || []).filter((c) => c.canPost && !c.closed);
  return <fieldset className="c-pick"><legend>{single ? "Conversation" : "Conversations"}</legend><div>{list.map((c) => <label key={c.id}><input type={single ? "radio" : "checkbox"} name="c-place" checked={value.includes(c.id)} onChange={(e) => onChange(single ? [c.id] : e.target.checked ? [...value, c.id] : value.filter((x) => x !== c.id))} /><Avatar id={c.id} name={c.name} size={28} /><span>{c.name}<small>{c.kind === "group" ? c.members + (c.members === 1 ? " member" : " members") : "Everyone in the company"}</small></span></label>)}</div></fieldset>;
}
/** Share files from any application. Nothing leaves this computer before the employee confirms files and recipients. */
export function ShareDialog({ files = [], forward, compose, name, close }) {
  const [w] = useWorkspace(),
    [to, choose] = useState([]),
    [text, set] = useState(""),
    [mode, how] = useState("copy"),
    [list, keep] = useState(files),
    [busy, act] = useAction(),
    { notify, open } = useShell(),
    near = useLoad(async () => (files.length ? ws("connect.onNas", { paths: files.map((f) => f.path) }) : false), []),
    s = w.connect,
    places = (s?.conversations || []).filter((c) => to.includes(c.id)),
    wide = places.some((c) => c.kind !== "group");
  const go = () => act("share", async () => {
    if (compose) for (const c of to) await ws("connect.send", { conv: c, text });
    else if (forward) await ws("connect.forward", { id: forward, conversations: to, text });
    else await ws("connect.share", { paths: list.map((f) => f.path), conversations: to, text, mode });
    close(true);
    notify((compose ? "Sent to " : "Shared with ") + places.map((c) => c.name).join(", "), { tone: "success", action: "Open conversation", run: () => open("connect", { conv: to[0] }) });
  });
  if (!s) return <Dialog title="Share via DataHub Connect" close={() => close()}>{w.connectError ? <Problem text={w.connectError.message} /> : <Loading />}</Dialog>;
  const moving = busy && sending(s);
  return (
    <Dialog wide title={compose ? "New message" : "Share via DataHub Connect"} close={() => !busy && close()} footer={<><span className="w-muted c-sum">{moving ? "Copying " + moving.name : to.length ? (forward || compose ? "Message" : list.length + (list.length === 1 ? " item" : " items")) + " to " + places.map((c) => c.name).join(", ") : "Choose at least one conversation"}</span><button className="ctl" onClick={() => (moving ? ws("connect.cancel", { id: moving.id }).catch(() => {}) : close())}>Cancel</button><button className="ctl primary" disabled={!to.length || !!busy || (compose ? !text.trim() : !forward && !list.length)} onClick={go}><Send />{compose ? "Send" : busy ? "Sharing" : "Share"}</button></>}>
      <div className="c-share">
        <section>
          {!compose && <h3>{forward ? "Message" : "Files"}</h3>}
          {compose ? null : forward ? <p>{name || "This message with its files"}</p> : <ul className="c-tray">{list.map((f) => <li key={f.path} title={f.path}><Kind ext={f.ext} dir={f.folder} /><span>{f.name}<small>{f.folder ? "Folder, sent as one ZIP file" : bytes(f.size)}</small></span>{list.length > 1 && <button className="ctl quiet" aria-label={"Remove " + f.name} onClick={() => keep(list.filter((x) => x !== f))}><X /></button>}</li>)}</ul>}
          {near.data && <fieldset className="c-pick"><legend>How to share NAS files</legend><div>{[["copy", "Send a verified copy", "Stays available if the original moves."], ["ref", "Link to the original", "No copy. People need access to the source folder."]].map(([v, t, d]) => <label key={v}><input type="radio" name="c-mode" checked={mode === v} onChange={() => how(v)} /><span>{t}<small>{d}</small></span></label>)}</div></fieldset>}
          <label className="w-field"><span>{compose ? "Message" : "Message (optional)"}</span><textarea autoFocus={compose} rows={compose ? 7 : 3} maxLength={compose ? 8000 : 2000} value={text} onChange={(e) => set(e.target.value)} /></label>
        </section>
        <PlacePicker value={to} onChange={choose} />
      </div>
      {wide && <p className="w-note">This includes a conversation that every employee can read. Share student documents only with people who need them.</p>}
    </Dialog>
  );
}
export function useNames() {
  const [w] = useWorkspace(),
    key = (w.connect?.people || []).map((p) => p.name).join("|");
  return useMemo(() => nameMatch(w.connect?.people || []), [key]);
}
export { Thumb };
