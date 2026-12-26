import React, { useMemo, useState } from "react";
import { ArrowDownUp, Bookmark, LayoutGrid, List, MoreHorizontal, Search, Square, Upload } from "lucide-react";
import { Blank, Kind, Loading, Problem, useAction, useShell } from "../parts.jsx";
import { bytes, count, useLoad, useWorkspace, when, ws } from "../ws.js";
import { ext, isPicture, Picture } from "./kit.jsx";
const TYPES = { documents: /^(pdf|docx?|xlsx?|xlsm|csv|pptx?|txt|rtf|odt|ods|md)$/, images: /^(jpe?g|png|webp|gif|bmp|tiff?|avif|heic|svg)$/, videos: /^(mp4|mov|avi|mkv|webm|wmv)$/, audio: /^(mp3|wav|m4a|ogg|opus|flac|aac)$/, archives: /^(zip|7z|rar|tar|gz)$/ };
const VIEWS = [["all", "All files"], ["recent", "Last 7 days"], ["with", "Shared with me"], ["by", "Shared by me"], ["saved", "Saved"], ["documents", "Documents"], ["images", "Pictures"], ["videos", "Videos"], ["audio", "Audio"], ["archives", "Archives"]];
const SORTS = { new: ["Newest first", (a, b) => b.at - a.at], old: ["Oldest first", (a, b) => a.at - b.at], name: ["Name", (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })], size: ["Largest first", (a, b) => b.size - a.size] };
export const Transfers = ({ list }) => {
  const [, act] = useAction();
  return <div className="c-moves" aria-label="Transfers">{list.map((t) => <div key={t.id} data-state={t.state}><span><b>{t.name}</b><small>{t.state === "running" ? (t.total ? Math.floor((t.done / t.total) * 100) + "% of " : "") + bytes(t.size) + ", copied and checked" + (t.speed ? " at " + bytes(t.speed) + " per second" : "") : { waiting: "Waiting for another transfer", done: "Finished and verified", cancelled: "Cancelled", failed: t.error }[t.state]}</small></span><progress max={t.total || 1} value={t.done} aria-label={"Progress of " + t.name} />{["waiting", "running"].includes(t.state) && <button className="ctl" onClick={() => act("x", () => ws("connect.cancel", { id: t.id }))}><Square />Cancel</button>}</div>)}</div>;
};
export default function Library({ tools, prefs, setPrefs }) {
  const [w] = useWorkspace(),
    s = w.connect,
    me = s.me.id,
    { notify } = useShell(),
    [, act] = useAction(),
    r = useLoad(() => ws("connect.files"), [w.connectRev]),
    [view, set] = useState("all"),
    [q, find] = useState(""),
    [conv, place] = useState(""),
    [sort, order] = useState("new"),
    [shown, more] = useState(120);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean),
      week = Date.now() - 7 * 86400000,
      seen = (f) => ({ all: true, recent: f.at > week, with: f.user !== me, by: f.user === me, saved: f.saved })[view] ?? (TYPES[view].test(ext(f.name)) && !(view === "videos" && f.voice)) ;
    return (r.data || []).filter((f) => (!f.voice || view === "audio" || view === "all") && (!conv || f.conv === conv) && seen(f) && words.every((x) => (f.name + " " + f.by + " " + f.place + " " + f.note).toLowerCase().includes(x))).sort(SORTS[sort][1]);
  }, [r.data, view, q, conv, sort]);
  const upload = () => act("u", async () => { const f = await ws("pick", { kind: "any" }); if (f.length) tools.share({ files: f }); });
  const key = (e, f) => { if (e.key === " ") { e.preventDefault(); tools.files.open(f); } };
  const grid = prefs.view === "grid";
  return (
    <div className="c-page c-library">
      <nav className="c-rail" aria-label="File views">{VIEWS.map(([id, t]) => <button key={id} aria-current={view === id ? "true" : undefined} onClick={() => { set(id); more(120); }}>{t}</button>)}</nav>
      <div className="c-main">
        <div className="w-row c-bar">
          <label className="c-search"><Search size={14} /><input type="search" aria-label="Search shared files" placeholder="Search name, employee or conversation" value={q} onChange={(e) => find(e.target.value)} /></label>
          <select aria-label="Conversation" value={conv} onChange={(e) => place(e.target.value)}><option value="">All conversations</option>{s.conversations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <label className="c-sort"><ArrowDownUp size={14} aria-hidden /><select aria-label="Sort" value={sort} onChange={(e) => order(e.target.value)}>{Object.entries(SORTS).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <span className="w-push w-row"><div className="w-switch" role="group" aria-label="Layout"><button aria-label="List" aria-pressed={!grid} onClick={() => setPrefs({ view: "list" })}><List size={15} /></button><button aria-label="Gallery" aria-pressed={grid} onClick={() => setPrefs({ view: "grid" })}><LayoutGrid size={15} /></button></div><button className="ctl primary" onClick={upload}><Upload />Share files</button></span>
        </div>
        {s.transfers.length > 0 && <Transfers list={s.transfers} />}
        {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={6} /> : !list.length ? <Blank art="c-nofiles" title={r.data.length ? "No file matches" : "No files yet"} action={!r.data.length && <button className="ctl primary" onClick={upload}><Upload />Share files</button>}>{r.data.length ? "Try another view, conversation or word." : "Files shared in your conversations are listed here."}</Blank> : <>
          <p className="w-muted">{count(list.length, "file")}, {bytes(list.reduce((n, f) => n + (f.mode === "ref" ? 0 : f.size), 0))} in Connect storage</p>
          {grid ? <div className="c-cards">{list.slice(0, shown).map((f) => <article key={f.id} onContextMenu={(e) => tools.files.menu(e, f)}><button onKeyDown={(e) => key(e, f)} onClick={() => tools.files.open(f)}><span className="c-cover">{isPicture(f) && f.size < 12 * 1048576 ? <Picture message={f.message} file={f} size={260} /> : <Kind ext={ext(f.name)} size={36} />}</span><b title={f.name}>{f.name}</b><small>{f.by} · {bytes(f.size)}</small></button></article>)}</div>
            : <div className="w-table c-files"><table aria-label="Shared files"><thead><tr><th>Name</th><th>Shared by</th><th>Conversation</th><th>Date</th><th>Size</th><th><span className="w-sr">Actions</span></th></tr></thead><tbody>{list.slice(0, shown).map((f) => <tr key={f.id} onContextMenu={(e) => tools.files.menu(e, f)}><td><button className="c-name" onKeyDown={(e) => key(e, f)} onClick={() => tools.files.open(f)}><Kind ext={ext(f.name)} /><span>{f.name}<small>{[f.mode === "ref" && "Link to NAS file", f.versions > 1 && f.versions + " versions", f.comments.length > 0 && count(f.comments.length, "comment")].filter(Boolean).join(" · ")}</small></span></button></td><td>{f.by}</td><td>{f.place}</td><td>{when(f.at)}</td><td className="w-num">{bytes(f.size)}</td><td><span className="w-row c-tight"><button className="ctl quiet" aria-label={(f.saved ? "Remove from saved: " : "Save: ") + f.name} aria-pressed={f.saved} onClick={() => act("s", async () => { await ws("connect.save", { id: f.message, on: !f.saved }); r.reload(); notify(f.saved ? "Removed from saved" : "Saved on this computer"); })}><Bookmark /></button><button className="ctl quiet" aria-label={"Actions for " + f.name} onClick={(e) => tools.files.menu(e, f)}><MoreHorizontal /></button></span></td></tr>)}</tbody></table></div>}
          {list.length > shown && <button className="ctl" onClick={() => more(shown + 200)}>Show more ({(list.length - shown).toLocaleString("en-IN")} left)</button>}
        </>}
      </div>
    </div>
  );
}
