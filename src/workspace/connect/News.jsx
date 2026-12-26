import React, { useEffect, useState } from "react";
import { BellRing, Check, FilePlus2, Megaphone, Pin, PinOff, Send, Trash2, UsersRound, X } from "lucide-react";
import { Blank, Dialog, Kind, Loading, Problem, useAction } from "../parts.jsx";
import { bytes, count, useLoad, useWorkspace, when, ws } from "../ws.js";
import { Avatar, FileCard, plainDay, Rich, today, useNames } from "./kit.jsx";
function Publish({ places, close }) {
  const [, store] = useWorkspace(),
    [f, set] = useState({ conv: places[0].id, title: "", text: "", important: false, expires: "" }),
    [files, attach] = useState([]),
    [busy, act] = useAction(),
    put = (k) => (e) => set({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const go = () => act("n", async () => { await store.sendMessage({ ...f, ...(files.length ? { paths: files.map((x) => x.path), names: files.map((x) => x.name) } : {}) }); close(); });
  return (
    <Dialog wide title="New announcement" close={close} footer={<><button className="ctl" onClick={close}>Cancel</button><button className="ctl primary" disabled={!f.title.trim() || !f.text.trim() || !!busy} onClick={go}><Send />{busy ? "Publishing" : "Publish to every employee"}</button></>}>
      <div className="c-form">
        {places.length > 1 && <label className="w-field"><span>Channel</span><select value={f.conv} onChange={put("conv")}>{places.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        <label className="w-field"><span>Title</span><input autoFocus maxLength={200} value={f.title} onChange={put("title")} /></label>
        <label className="w-field"><span>Text</span><textarea rows={7} maxLength={8000} value={f.text} onChange={put("text")} /><small>Formatting works as in messages: **bold**, _italic_, - list</small></label>
        <div className="w-params"><label className="w-check"><input type="checkbox" checked={f.important} onChange={put("important")} /><span>Important<small>Shown first until it expires.</small></span></label><label className="w-field"><span>Expiry date (optional)</span><input type="date" min={today()} value={f.expires} onChange={put("expires")} /></label></div>
        {files.length > 0 && <ul className="c-tray">{files.map((x) => <li key={x.path}><Kind ext={x.ext} /><span>{x.name}<small>{bytes(x.size)}</small></span><button className="ctl quiet" aria-label={"Remove " + x.name} onClick={() => attach(files.filter((y) => y !== x))}><X /></button></li>)}</ul>}
        <button className="ctl" onClick={() => act("p", async () => attach([...files, ...(await ws("pick", { kind: "any" })).filter((x) => !files.some((y) => y.path === x.path))]))}><FilePlus2 />Attach files</button>
      </div>
    </Dialog>
  );
}
function Report({ id, close }) {
  const r = useLoad(() => ws("connect.info", { id }), [id]),
    done = r.data?.people.filter((p) => p.ack) || [];
  return <Dialog title="Acknowledgements" close={close} footer={<button className="ctl" onClick={close}>Close</button>}>{r.error ? <Problem text={r.error} /> : !r.data ? <Loading /> : <><p className="w-lead"><b>{done.length}</b> of {count(r.data.people.length, "employee")} acknowledged</p><progress className="c-meter" max={r.data.people.length || 1} value={done.length} aria-label="Acknowledged" /><ul className="c-lines">{[...r.data.people].sort((a, b) => (a.ack ? 1 : 0) - (b.ack ? 1 : 0)).map((p) => <li key={p.id}><Avatar id={p.id} name={p.name} size={26} /><span><b>{p.name}</b></span><small>{p.ack ? when(p.ack) : p.read ? "Read, not acknowledged" : "Not acknowledged"}</small></li>)}</ul><p className="w-muted">Lists employees who have opened Connect at least once.</p></>}</Dialog>;
}
export default function News({ tools, target }) {
  const [w, store] = useWorkspace(),
    s = w.connect,
    names = useNames(),
    places = s.conversations.filter((c) => c.kind === "announce"),
    [size, more] = useState(40),
    [old, showOld] = useState(false),
    [write, compose] = useState(false),
    [report, open] = useState(""),
    [busy, act] = useAction(),
    r = useLoad(async () => { const l = await Promise.all(places.map((c) => ws("connect.messages", { conv: c.id, limit: size }).then((p) => p.messages.map((m) => ({ ...m, place: c.name, admin: c.admin })))));  return l.flat(); }, [w.connectRev, size, places.length]);
  useEffect(() => { if (r.data) for (const c of places) if (c.unread && document.hasFocus()) ws("connect.seen", { conv: c.id }).catch(() => {}); }, [r.data]);
  useEffect(() => { if (target?.id && r.data) document.getElementById("n-" + target.id)?.scrollIntoView({ block: "center" }); }, [target, !!r.data]);
  const mine = places.filter((c) => c.canPost),
    past = (m) => m.expires && m.expires < today(),
    list = (r.data || []).filter((m) => !m.removed && (old || !past(m))).sort((a, b) => (b.pinned - a.pinned) || (b.important && !past(b)) - (a.important && !past(a)) || b.at - a.at),
    run = (m, type, x) => act("a", () => ws("connect.act", { id: m.id, type, ...x })),
    ghosts = w.outgoing.filter((o) => places.some((c) => c.id === o.conv));
  return (
    <div className="c-page c-news">
      <div className="w-row c-bar"><label className="w-check"><input type="checkbox" checked={old} onChange={(e) => showOld(e.target.checked)} />Show expired</label>{mine.length > 0 && <button className="ctl primary w-push" onClick={() => compose(true)}><Megaphone />New announcement</button>}</div>
      {ghosts.map((g) => <div key={g.key} className="w-note">{g.error ? <>“{g.title}” was not published. {g.error}<button className="ctl" onClick={() => store.sendMessage(g)}>Try again</button><button className="ctl" onClick={() => store.dropMessage(g.key)}>Discard</button></> : <>Copying the files of “{g.title}”.</>}</div>)}
      {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={5} /> : !list.length ? <Blank art="calm" title="No announcements">{mine.length ? "Publish a notice that every employee can acknowledge." : "Company notices from administrators appear here."}</Blank> : list.map((m) => {
        const done = m.acks.some((a) => a.user === s.me.id),
          own = m.user === s.me.id,
          sent = !["queued", "publishing", "retry", "failed"].includes(m.state);
        return (
          <article key={m.id} id={"n-" + m.id} className={"c-notice" + (m.important ? " important" : "") + (past(m) ? " past" : "")}>
            <header><Avatar id={m.user} name={m.name} size={36} /><span><b>{m.name}</b><small>{when(m.at)}{m.place !== "Announcements" ? " · " + m.place : ""}{m.expires ? (past(m) ? " · Expired " : " · Until ") + plainDay(m.expires) : ""}</small></span><span className="w-push w-row">{m.pinned && <span className="c-tag"><Pin size={12} />Pinned</span>}{m.important && <span className="c-tag strong"><BellRing size={12} />Important</span>}</span></header>
            {m.title && <h2>{m.title}</h2>}
            <Rich text={m.text} names={names} />
            {m.files.length > 0 && <div className="c-stack">{m.files.map((f) => <FileCard key={f.id} f={{ ...f, message: m.id, place: m.place, by: m.name, at: m.at }} onOpen={tools.files.open} onMenu={tools.files.menu} />)}</div>}
            <footer className="w-row">
              {!sent ? <span className="c-state" data-state={m.state}>{m.state === "failed" ? "Not published: " + m.error : "Waiting for the NAS"}</span> : own ? null : done ? <span className="c-done"><Check size={15} />You acknowledged this {when(m.acks.find((a) => a.user === s.me.id).at).toLowerCase()}</span> : <button className="ctl primary" disabled={!!busy} onClick={() => run(m, "ack")}><Check />Acknowledge</button>}
              {sent && m.admin && <span className="w-push w-row"><button className="ctl" onClick={() => open(m.id)}><UsersRound />{m.acks.length} acknowledged</button><button className="ctl quiet" aria-label={m.pinned ? "Unpin" : "Pin"} title={m.pinned ? "Unpin" : "Pin"} onClick={() => run(m, "pin", { on: !m.pinned })}>{m.pinned ? <PinOff /> : <Pin />}</button><button className="ctl quiet danger" aria-label="Remove announcement" title="Remove" onClick={() => run(m, "remove")}><Trash2 /></button></span>}
            </footer>
          </article>
        );
      })}
      {r.data?.length >= size && <button className="ctl" onClick={() => more(Math.min(200, size + 60))} disabled={size >= 200}>Show older announcements</button>}
      {write && <Publish places={mine} close={() => compose(false)} />}
      {report && <Report id={report} close={() => open("")} />}
    </div>
  );
}
