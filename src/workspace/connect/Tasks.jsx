import React, { useMemo, useState } from "react";
import { CalendarDays, Check, ClipboardCheck, Columns3, FilePlus2, List, MessageSquareText, Plus, RotateCcw, Send, X } from "lucide-react";
import { Drawer } from "../../studio/Studio.jsx";
import { Blank, Dialog, Kind, Loading, Problem, useAction } from "../parts.jsx";
import { bytes, useLoad, useWorkspace, when, ws } from "../ws.js";
import { Avatar, ext, FileCard, plainDay, PlacePicker, Rich, today } from "./kit.jsx";
export const STATUS = { pending: "Pending", progress: "In progress", waiting: "Waiting for review", done: "Completed", reopened: "Reopened", cancelled: "Cancelled" };
const PRIORITY = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" },
  DECISION = { approved: "Approved", rejected: "Rejected", correction: "Correction requested" };
const closed = (t) => ["done", "cancelled"].includes(t.status),
  late = (t) => !closed(t) && t.due && t.due < today();
const VIEWS = [["mine", "My tasks", (t, me) => t.assignee.id === me && !closed(t)], ["by", "Assigned by me", (t, me) => t.user === me && t.assignee.id !== me && !closed(t)], ["group", "All open", (t) => !closed(t)], ["late", "Overdue", late], ["next", "Upcoming", (t) => !closed(t) && t.due >= today()], ["done", "Completed", closed]];
const Chip = ({ t }) => <span className="c-status" data-status={t.status}>{t.decisions.length && t.status === "done" ? DECISION[t.decisions.at(-1).decision] : STATUS[t.status]}</span>;
const Due = ({ t }) => (t.due ? <span className={"c-due" + (late(t) ? " late" : t.due === today() && !closed(t) ? " now" : "")}><CalendarDays size={13} />{late(t) ? "Overdue, " : ""}{t.due === today() ? "Today" : plainDay(t.due)}</span> : null);
export function TaskDialog({ start = {}, close }) {
  const [w] = useWorkspace(),
    s = w.connect,
    [f, set] = useState({ conv: "", title: "", desc: "", assignee: "", priority: "normal", start: "", due: "", kind: start.file ? "review" : "task", file: null, ...start }),
    [busy, act] = useAction(),
    d = useLoad(async () => (f.conv ? ws("connect.details", { conv: f.conv }) : null), [f.conv]),
    put = (k) => (e) => set({ ...f, [k]: e.target.value }),
    review = f.kind === "review";
  const go = () => act("t", async () => { const { file, ...x } = f; await ws("connect.task.add", { ...x, ...(file?.message ? { from: { message: file.message, file: file.id } } : file ? { path: file.path } : {}) }); close(); });
  return (
    <Dialog wide title={review ? "Request a document review" : "New task"} close={close} footer={<><button className="ctl" onClick={close}>Cancel</button><button className="ctl primary" disabled={!f.conv || !f.title.trim() || !f.assignee || (review && !f.file) || !!busy} onClick={go}><Plus />{review ? "Request review" : "Assign task"}</button></>}>
      <div className="c-share">
        <div className="c-form">
          <div className="w-switch text" role="group" aria-label="Type">{[["task", "Task"], ["review", "Document review"]].map(([k, t]) => <button key={k} aria-pressed={f.kind === k} onClick={() => set({ ...f, kind: k })}>{t}</button>)}</div>
          <label className="w-field"><span>Title</span><input autoFocus maxLength={200} value={f.title} onChange={put("title")} /></label>
          <label className="w-field"><span>Description (optional)</span><textarea rows={3} maxLength={4000} value={f.desc} onChange={put("desc")} /></label>
          <label className="w-field"><span>{review ? "Reviewer" : "Assigned to"}</span><select value={f.assignee} disabled={!d.data} onChange={put("assignee")}><option value="">{f.conv ? "Choose an employee" : "Choose a conversation first"}</option>{(d.data?.members || []).filter((m) => !review || m.id !== s.me.id).map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === s.me.id ? " (you)" : ""}</option>)}</select></label>
          <div className="w-params"><label className="w-field"><span>Priority</span><select value={f.priority} onChange={put("priority")}>{Object.entries(PRIORITY).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label><label className="w-field"><span>Start date</span><input type="date" value={f.start} onChange={put("start")} /></label><label className="w-field"><span>Due date</span><input type="date" value={f.due} min={f.start || undefined} onChange={put("due")} /></label></div>
          {f.file ? <ul className="c-tray"><li><Kind ext={ext(f.file.name)} /><span>{f.file.name}<small>{bytes(f.file.size)}</small></span><button className="ctl quiet" aria-label="Remove file" onClick={() => set({ ...f, file: null })}><X /></button></li></ul> : <button className="ctl" onClick={() => act("p", async () => { const [x] = await ws("pick", { kind: "any", multiple: false }); if (x) set({ ...f, file: x }); })}><FilePlus2 />{review ? "Choose the document" : "Attach a document"}</button>}
        </div>
        <PlacePicker single value={f.conv ? [f.conv] : []} onChange={([c]) => set({ ...f, conv: c, assignee: "" })} />
      </div>
    </Dialog>
  );
}
function Task({ t, close, tools }) {
  const [w] = useWorkspace(),
    s = w.connect,
    me = s.me.id,
    [text, set] = useState(""),
    [busy, act] = useAction(),
    c = s.conversations.find((x) => x.id === t.conv),
    d = useLoad(() => ws("connect.details", { conv: t.conv }), [t.conv]),
    may = t.user === me || t.assignee.id === me || c?.admin,
    review = t.kind === "review",
    judge = review && t.assignee.id === me && !closed(t),
    put = (x) => act("s", async () => { await ws("connect.task.set", { id: t.id, ...x }); set(""); });
  const log = [...t.notes, ...t.decisions].sort((a, b) => a.at - b.at);
  return (
    <Drawer title={t.title} eyebrow={review ? "Document review" : "Task"} icon={ClipboardCheck} close={close} footer={<button className="ctl" onClick={close}>Close</button>}>
      <div className="w-details c-task">
        <div className="w-row"><Chip t={t} /><span className="c-priority" data-priority={t.priority}>{PRIORITY[t.priority]} priority</span><Due t={t} /></div>
        {t.desc && <Rich text={t.desc} />}
        <dl className="c-facts"><dt>{review ? "Reviewer" : "Assigned to"}</dt><dd>{may && !closed(t) ? <select aria-label="Assigned to" value={t.assignee.id} disabled={!!busy || !d.data} onChange={(e) => put({ assignee: e.target.value })}>{(d.data?.members || [t.assignee]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select> : t.assignee.name}</dd><dt>Created by</dt><dd>{t.by}, {when(t.at)}</dd><dt>Conversation</dt><dd><button className="c-link" onClick={() => tools.jump(t.conv, t.source || "")}>{t.place}</button></dd>{t.start && <><dt>Start</dt><dd>{plainDay(t.start)}</dd></>}{may && !closed(t) && <><dt>Due date</dt><dd><input type="date" aria-label="Due date" value={t.due} onChange={(e) => put({ due: e.target.value })} /></dd></>}{t.done > 0 && <><dt>Completed</dt><dd>{when(t.done)}</dd></>}</dl>
        {t.file && <FileCard f={{ ...t.file, message: t.id, place: t.place, by: t.by, at: t.at, user: t.user, comments: [] }} onOpen={tools.files.open} onMenu={tools.files.menu} />}
        {may && !review && <label className="w-field"><span>Status</span><select value={t.status} disabled={!!busy} onChange={(e) => put({ status: e.target.value })}>{Object.entries(STATUS).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></label>}
        {may && review && !judge && !closed(t) && t.user === me && <button className="ctl" onClick={() => put({ status: "cancelled" })}><X />Cancel this review</button>}
        {may && review && closed(t) && t.user === me && <button className="ctl" onClick={() => put({ status: "reopened" })}><RotateCcw />Ask again</button>}
        <h3>History</h3>
        {log.length ? <ol className="c-lines">{log.map((n, i) => <li key={i}><span><b>{n.name}</b><small>{when(n.at)}</small><p>{n.decision ? DECISION[n.decision] + (n.text ? ": " + n.text : "") : n.change ? "Changed the status to " + STATUS[n.change] : n.text}</p>{n.sha && <small className="c-hash">Decision applies to SHA-256 {n.sha.slice(0, 16)}…</small>}</span></li>)}</ol> : <p className="w-muted">Nothing has happened yet.</p>}
        <label className="w-field"><span>{judge ? "Comment for your decision" : "Comment"}</span><textarea rows={2} maxLength={2000} value={text} onChange={(e) => set(e.target.value)} /></label>
        <div className="w-row">{judge && <><button className="ctl primary" disabled={!!busy} onClick={() => put({ decision: "approved", text })}><Check />Approve</button><button className="ctl" disabled={!text.trim() || !!busy} onClick={() => put({ decision: "correction", text })}><RotateCcw />Request correction</button><button className="ctl danger" disabled={!text.trim() || !!busy} onClick={() => put({ decision: "rejected", text })}><X />Reject</button></>}<button className="ctl" disabled={!text.trim() || !!busy} onClick={() => put({ text })}><Send />Add comment</button></div>
        {review && <p className="w-note">An approval here is an internal record of who decided and when. It is not a digital signature.</p>}
      </div>
    </Drawer>
  );
}
export default function Tasks({ tools, target }) {
  const [w] = useWorkspace(),
    me = w.connect.me.id,
    r = useLoad(() => ws("connect.tasks"), [w.connectRev]),
    [view, set] = useState("mine"),
    [board, show] = useState(false),
    [conv, place] = useState(""),
    [open, look] = useState(""),
    [last, arrive] = useState(null);
  if (target?.id && target !== last) { arrive(target); look(target.id); }
  const all = (r.data || []).filter((t) => !conv || t.conv === conv),
    test = VIEWS.find((v) => v[0] === view)[2],
    list = useMemo(() => all.filter((t) => (board && view !== "done" ? true : test(t, me))).sort((a, b) => (view === "done" ? b.at - a.at : (a.due || "9999") < (b.due || "9999") ? -1 : (a.due || "9999") > (b.due || "9999") ? 1 : b.at - a.at)), [r.data, conv, view, board]),
    t = r.data?.find((x) => x.id === open);
  const Card = ({ t: x }) => <button className="c-task-card" onClick={() => look(x.id)}><b>{x.title}</b><span className="w-row"><Due t={x} />{["high", "urgent"].includes(x.priority) && <span className="c-priority" data-priority={x.priority}>{PRIORITY[x.priority]}</span>}{x.kind === "review" && <span className="c-kind">Review</span>}</span><span className="w-row"><Avatar id={x.assignee.id} name={x.assignee.name} size={22} /><small>{x.assignee.name}</small></span></button>;
  return (
    <div className="c-page c-library">
      <nav className="c-rail" aria-label="Task views">{VIEWS.map(([id, x, f]) => { const n = all.filter((y) => f(y, me)).length; return <button key={id} aria-current={view === id && !board ? "true" : undefined} onClick={() => { set(id); show(false); }}>{x}{n > 0 && id !== "done" && <em>{n}</em>}</button>; })}</nav>
      <div className="c-main">
        <div className="w-row c-bar"><select aria-label="Conversation" value={conv} onChange={(e) => place(e.target.value)}><option value="">All conversations</option>{w.connect.conversations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><div className="w-switch" role="group" aria-label="Layout"><button aria-label="List" aria-pressed={!board} onClick={() => show(false)}><List size={15} /></button><button aria-label="Board" aria-pressed={board} onClick={() => show(true)}><Columns3 size={15} /></button></div><span className="w-push w-row"><button className="ctl" onClick={() => tools.task({ kind: "review", file: null })}><ClipboardCheck />Request review</button><button className="ctl primary" onClick={() => tools.task({})}><Plus />New task</button></span></div>
        {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={5} /> : board ? <div className="c-board">{Object.entries(STATUS).filter(([k]) => k !== "cancelled").map(([k, x]) => { const col = all.filter((y) => y.status === k); return <section key={k}><h3>{x}<span>{col.length}</span></h3>{col.slice(0, 60).map((y) => <Card key={y.id} t={y} />)}{!col.length && <p className="w-muted">None</p>}</section>; })}</div>
          : !list.length ? <Blank art="c-notasks" title={view === "late" ? "Nothing is overdue" : "No tasks here"} action={<button className="ctl primary" onClick={() => tools.task({})}><Plus />New task</button>}>{view === "mine" ? "Tasks assigned to you appear here, with a reminder on the day before they are due." : "Choose another view or create a task."}</Blank>
          : <ul className="c-tasks">{list.slice(0, 300).map((x) => <li key={x.id}><button onClick={() => look(x.id)}><Avatar id={x.assignee.id} name={x.assignee.name} size={32} /><span><b>{x.title}</b><small>{x.assignee.name} · {x.place}{x.kind === "review" ? " · Document review" : ""}{x.notes.length ? <> · <MessageSquareText size={11} /> {x.notes.length}</> : ""}</small></span>{["high", "urgent"].includes(x.priority) && <span className="c-priority" data-priority={x.priority}>{PRIORITY[x.priority]}</span>}<Due t={x} /><Chip t={x} /></button></li>)}</ul>}
      </div>
      {t && <Task key={t.id} t={t} close={() => look("")} tools={tools} />}
    </div>
  );
}
