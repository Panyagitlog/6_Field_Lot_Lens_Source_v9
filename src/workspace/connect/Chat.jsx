import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowDown, AtSign, Bell, BellOff, Bookmark, BookmarkCheck, Check, CheckCheck, ChevronDown, ChevronUp, CircleAlert, Clock3, Copy, CornerUpLeft, Forward, Info, ListTodo, Loader2, LogOut, MessageSquarePlus, MoreHorizontal, PanelRight, PenLine, Pin, PinOff, Plus, RotateCcw, Search, Trash2, UserMinus, UserPlus, Users2, X } from "lucide-react";
import { Drawer } from "../../studio/Studio.jsx";
import { Blank, Dialog, Kind, Loading, Menu, Problem, useAction, useShell } from "../parts.jsx";
import { bytes, count, useLoad, useWorkspace, when, ws } from "../ws.js";
import Composer from "./Composer.jsx";
import { useSyncSummary } from "../sync/summary.js";
import { Avatar, clock, day, ext, FileCard, isPicture, PeoplePicker, Picture, Player, Presence, Rich, sending, useNames } from "./kit.jsx";

const STATES = { queued: ["Waiting to be sent", Clock3], publishing: ["Sending to the NAS", Clock3], published: ["Published to NAS", Check], received: ["Received", CheckCheck], read: ["Read", CheckCheck], retry: ["Waiting for the NAS", RotateCcw], failed: ["Not sent", CircleAlert] };
export function DeliveryState({ m }) {
  const [t, I] = STATES[m.state] || STATES.queued,
    n = m.state === "read" ? m.readBy : m.state === "received" ? m.received : 0;
  return <span className="c-state" data-state={m.state} title={t + (n ? " by " + n : "")}><I size={13} aria-hidden />{t}{n > 1 ? " by " + n : ""}</span>;
}
const order = (a, b) => a.lam - b.lam || (a.lam === 2 ** 52 ? a.at - b.at : a.id < b.id ? -1 : 1);
const LOCAL = ["queued", "publishing", "retry", "failed"];

/** The loaded part of one conversation. Older pages are read only when the employee scrolls to them. */
function useMessages(conv, around, rev) {
  const [s, set] = useState({ list: null, quotes: {}, more: false, error: "" }),
    busy = useRef(false);
  const latest = useCallback(async () => {
    try {
      const r = await ws("connect.messages", { conv, limit: 100 });
      set((o) => {
        const old = (o.list || []).filter((m) => !LOCAL.includes(m.state)),
          first = r.messages[0],
          joined = first && old.some((m) => m.id === first.id),
          fresh = new Set(r.messages.map((m) => m.id));
        return { list: joined ? [...old.filter((m) => !fresh.has(m.id) && order(m, first) < 0), ...r.messages].sort(order) : r.messages, quotes: { ...o.quotes, ...r.quotes }, more: joined && old[0].id !== first.id ? o.more : r.more, error: "" };
      });
    } catch (e) {
      set((o) => ({ ...o, error: e.message }));
    }
  }, [conv]);
  useEffect(() => { latest(); }, [latest, rev]);
  const older = async () => {
    if (busy.current || !s.more) return;
    busy.current = true;
    try {
      const f = s.list[0],
        r = await ws("connect.messages", { conv, before: { lam: f.lam, id: f.id }, limit: 100 });
      set((o) => ({ ...o, list: [...r.messages.filter((m) => !o.list.some((x) => x.id === m.id)), ...o.list], quotes: { ...r.quotes, ...o.quotes }, more: r.more }));
    } finally {
      busy.current = false;
    }
  };
  const renew = async (id) => { const m = await ws("connect.info", { id }); set((o) => ({ ...o, list: o.list.map((x) => (x.id === id ? { ...x, ...m } : x)) })); };
  /** Load pages until a message is present, so a jump never leaves a hole in the history. */
  const reach = async (id) => {
    let list = s.list || (await ws("connect.messages", { conv, limit: 100 })).messages,
      more = true,
      quotes = {};
    for (let i = 0; i < 100 && more && !list.some((m) => m.id === id); i++) {
      const r = await ws("connect.messages", { conv, before: { lam: list[0].lam, id: list[0].id }, limit: 200 });
      list = [...r.messages, ...list];
      quotes = { ...quotes, ...r.quotes };
      more = r.more && r.messages.length > 0;
    }
    set((o) => ({ ...o, list, more, quotes: { ...quotes, ...o.quotes } }));
    return list.some((m) => m.id === id);
  };
  return { ...s, older, renew, reach, reload: latest };
}

const Message = React.memo(function Message({ m, me, names, quote, first, on, focus, reactions }) {
  const own = m.user === me,
    task = (f) => ({ ...f, message: m.id, place: on.place, by: m.name, at: m.at, voice: m.voice, comments: m.comments.filter((x) => !x.file || x.file === f.id) });
  if (m.removed) return <div className="c-msg removed" id={"m-" + m.id}><p>{m.removedBy === m.name ? m.name + " removed this message" : m.removedBy + " removed a message from " + m.name} · {clock(m.removedAt)}</p></div>;
  return (
    <article className={"c-msg" + (own ? " own" : "") + (first ? " first" : "") + (focus ? " focus" : "")} id={"m-" + m.id} aria-label={"Message from " + m.name + " at " + clock(m.at)} onContextMenu={(e) => { if (LOCAL.includes(m.state) || window.getSelection()?.toString()) return; on.menu(e, m); }}>
      {!own && (first ? <Avatar id={m.user} name={m.name} size={32} /> : <span className="c-gap" />)}
      <div className="c-body">
        {first && !own && <header><b>{m.name}</b><time>{clock(m.at)}</time></header>}
        <div className="c-bubble">
          {m.pinned && <small className="c-tag"><Pin size={11} />Pinned</small>}
          {m.forwarded && <small className="c-tag"><Forward size={11} />From {m.forwarded}</small>}
          {m.reply && <button className="c-quote" onClick={() => on.jump(m.reply)}><b>{quote?.name || "Earlier message"}</b><span>{quote?.text || "Not available"}</span></button>}
          {m.title && <h4>{m.title}</h4>}
          {m.text && <Rich text={m.text} names={names} />}
          {m.files.map((f) => m.voice && ext(f.name) === "webm" && !LOCAL.includes(m.state) ? <Player key={f.id} message={m.id} file={f} /> : LOCAL.includes(m.state) ? <span key={f.id} className="c-file"><span className="c-file-main"><Kind ext={ext(f.name)} size={20} /><span><b>{f.name}</b><small>{bytes(f.size)}</small></span></span></span> : <React.Fragment key={f.id}>{isPicture(f) && f.size < 12 * 1048576 && <button className="c-shot" aria-label={"Open " + f.name} onClick={() => on.files.open(task(f))}><Picture message={m.id} file={f} /></button>}<FileCard f={task(f)} onOpen={on.files.open} onMenu={on.files.menu} /></React.Fragment>)}
        </div>
        {Object.keys(m.reactions).length > 0 && <div className="c-reacts">{Object.entries(m.reactions).map(([e, who]) => <button key={e} aria-pressed={who.includes(me)} title={who.map(on.name).join(", ")} aria-label={e + " " + who.length} onClick={() => on.act(m, "react", { emoji: e, on: !who.includes(me) })}>{e} {who.length}</button>)}</div>}
        <footer>{own && <time>{clock(m.at)}</time>}{m.edited ? <span>Edited</span> : null}{own && <DeliveryState m={m} />}{m.saved && <Bookmark size={12} aria-label="Saved" />}</footer>
        {m.state === "failed" && <div className="c-failed" role="alert"><span>{m.error}</span><button className="ctl" onClick={() => on.local("retry", m)}><RotateCcw />Try again</button><button className="ctl" onClick={() => on.local("discard", m)}><Trash2 />Discard</button></div>}
      </div>
      {!LOCAL.includes(m.state) && <div className="c-hover">{reactions.slice(0, 3).map((e) => <button key={e} aria-label={"React " + e} onClick={() => on.act(m, "react", { emoji: e, on: !m.reactions[e]?.includes(me) })}>{e}</button>)}<button aria-label="Reply" title="Reply" onClick={() => on.reply(m)}><CornerUpLeft size={15} /></button><button aria-label="More actions" title="More actions" aria-haspopup="menu" onClick={(e) => on.menu(e, m)}><MoreHorizontal size={15} /></button></div>}
    </article>
  );
});

function Receipts({ id, close }) {
  const r = useLoad(() => ws("connect.info", { id }), [id]);
  return (
    <Dialog title="Message details" close={close} footer={<button className="ctl" onClick={close}>Close</button>}>
      {r.error ? <Problem text={r.error} /> : !r.data ? <Loading /> : <>
        <dl className="c-facts"><dt>Sent</dt><dd>{when(r.data.at)}</dd><dt>From computer</dt><dd>{r.data.device}</dd><dt>Event</dt><dd className="c-hash">{r.data.id}</dd><dt>SHA-256</dt><dd className="c-hash">{r.data.hash}</dd></dl>
        <ul className="c-lines">{r.data.people.map((p) => <li key={p.id}><Avatar id={p.id} name={p.name} size={26} /><span><b>{p.name}</b></span><span className="c-state" data-state={p.read ? "read" : p.received ? "received" : ""}>{p.read ? "Read" : p.received ? "Received" : "Not received yet"}</span></li>)}</ul>
        {!r.data.people.length && <p className="w-muted">No other employee is in this conversation yet.</p>}
        <p className="w-muted">Receipts are reported by each employee&apos;s computer.</p>
      </>}
    </Dialog>
  );
}

function Conversation({ c, prefs, setPrefs, target, tools }) {
  const [w, store] = useWorkspace(),
    s = w.connect,
    names = useNames(),
    { notify } = useShell(),
    [, act] = useAction(),
    msg = useMessages(c.id, null, w.connectRev),
    scroll = useRef(null),
    low = useRef(true),
    tall = useRef(0),
    unread = useRef(null),
    composer = useRef(null),
    [jump, setJump] = useState(""),
    [behind, setBehind] = useState(false),
    [reply, setReply] = useState(null),
    [edit, setEdit] = useState(null),
    [version, setVersion] = useState(null),
    [menu, setMenu] = useState(null),
    [info, setInfo] = useState(""),
    [find, setFind] = useState(null),
    last = useRef(0),
    me = s.me.id;
  const list = msg.list || [];
  if (msg.list && unread.current === null) unread.current = list.find((m) => m.unread && m.user !== me)?.id || "";
  // Keep the place: at the newest message when the reader is there, otherwise exactly where they were.
  useLayoutEffect(() => {
    const e = scroll.current;
    if (!e || !msg.list) return;
    if (tall.current) { e.scrollTop += e.scrollHeight - tall.current; tall.current = 0; }
    else if (low.current) e.scrollTop = e.scrollHeight;
  }, [list.length, list[0]?.id, list.at(-1)?.id, list.at(-1)?.state, w.outgoing.length]);
  // Pictures and previews change height after they load. The newest message stays in view if the reader was there.
  useEffect(() => {
    const e = scroll.current;
    if (!e || !msg.list) return;
    const watch = new ResizeObserver(() => { if (low.current) e.scrollTop = e.scrollHeight; });
    watch.observe(e);
    for (const x of e.children) watch.observe(x);
    return () => watch.disconnect();
  }, [list.length, list[0]?.id, list.at(-1)?.id, w.outgoing.length]);
  const seen = useCallback(() => { if (document.hasFocus() && low.current) ws("connect.seen", { conv: c.id }).catch(() => {}); }, [c.id]);
  useEffect(() => { if (c.unread) seen(); }, [c.unread, msg.list]);
  useEffect(() => { window.addEventListener("focus", seen); return () => window.removeEventListener("focus", seen); }, [seen]);
  const go = async (id) => {
    if (!(await msg.reach(id))) return notify("This message is not available.");
    low.current = false;
    setJump(id);
    setTimeout(() => document.getElementById("m-" + id)?.scrollIntoView({ block: "center" }), 60);
    setTimeout(() => setJump(""), 2600);
  };
  useEffect(() => { if (target?.id) act("j", () => go(target.id)); }, [target]);
  useEffect(() => { if (target?.attach) composer.current?.pick(); }, [target]);
  const onScroll = () => {
    const e = scroll.current,
      up = e.scrollTop < last.current - 1;
    last.current = e.scrollTop;
    if (e.scrollHeight - e.scrollTop - e.clientHeight < 60) low.current = true;
    else if (up) low.current = false; // Only the reader moves up. Growing content does not.
    setBehind(!low.current);
    if (low.current && c.unread) seen();
    if (e.scrollTop < 160 && msg.more) act("older", async () => { tall.current = tall.current || e.scrollHeight; await msg.older(); });
  };
  const run = (m, type, extra) => act("a", async () => { await ws("connect.act", { id: m.id, type, ...extra }); setTimeout(() => msg.renew(m.id).catch(() => {}), 500); });
  const on = {
    place: c.name, files: tools.files, jump: (id) => act("j", () => go(id)), act: run, reply: (m) => { setEdit(null); setReply(m); }, name: (id) => s.people.find((p) => p.id === id)?.name || "Employee",
    menu: (e, m) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, m }); },
    local: (op, m) => act("l", () => ws("connect." + op, { id: m.id })),
  };
  const stable = useRef({});
  Object.assign(stable.current, on);
  const items = (m) => [
    ["Reply", CornerUpLeft, () => on.reply(m), { disabled: !c.canPost }],
    m.user === me && ["Edit", PenLine, () => { setReply(null); setEdit(m); }],
    m.text && ["Copy text", Copy, () => navigator.clipboard.writeText(m.text).then(() => notify("Text copied"), () => notify("Copying is not available", { tone: "error" }))],
    ["Share to another conversation", Forward, () => tools.share({ forward: m.id, name: m.text.slice(0, 120) || m.files.map((f) => f.name).join(", ") })],
    ["Create a task", ListTodo, () => tools.task({ conv: c.id, title: m.text.split("\n")[0].slice(0, 150), source: m.id })],
    [m.pinned ? "Unpin" : "Pin", m.pinned ? PinOff : Pin, () => run(m, "pin", { on: !m.pinned })],
    [m.saved ? "Remove from saved" : "Save for later", m.saved ? BookmarkCheck : Bookmark, () => act("s", async () => { await ws("connect.save", { id: m.id, on: !m.saved }); await msg.renew(m.id); })],
    m.user !== me && ["Mark as unread from here", Bell, () => act("u", () => ws("connect.seen", { conv: c.id, from: m.id }))],
    ["Details and receipts", Info, () => setInfo(m.id)],
    (m.user === me || c.admin) && ["Remove", Trash2, () => run(m, "remove"), { danger: true }],
  ];
  const typed = (find?.q || "").trim().toLowerCase(),
    hits = useMemo(() => (typed ? list.filter((m) => !m.removed && (m.text + " " + m.title + " " + m.name + " " + m.files.map((f) => f.name).join(" ")).toLowerCase().includes(typed)).map((m) => m.id) : []), [typed, msg.list]);
  const step = (d) => { if (!hits.length) return; const i = ((find.i ?? hits.length) + d + hits.length) % hits.length; setFind({ ...find, i }); on.jump(hits[i]); };
  tools.api.current = { find: () => setFind({ q: "", i: null }), attach: () => composer.current?.pick(), version: (f) => { setEdit(null); setVersion(f); setTimeout(() => composer.current?.pick()); } };
  const others = s.people.filter((p) => p.id !== me && p.state !== "offline").length,
    ghosts = w.outgoing.filter((o) => o.conv === c.id),
    move = sending(s);
  return (
    <section className="c-chat" aria-label={c.name}>
      <header className="c-chat-head">
        <Avatar id={c.id} name={c.name} size={38} />
        <div><h2>{c.name}</h2><p>{c.kind === "group" ? count(c.members, "member") : others ? others + " online now" : "Everyone in the company"}{c.desc ? " · " + c.desc : ""}</p></div>
        <span className="w-push w-row">
          <button className="ctl quiet" aria-label="Search in this conversation" title="Search in this conversation (Ctrl F)" aria-pressed={!!find} onClick={() => setFind(find ? null : { q: "", i: null })}><Search /></button>
          <button className="ctl quiet" aria-label={c.muted ? "Turn on notifications" : "Mute"} title={c.muted ? "Turn on notifications" : "Mute. Mentions still notify you."} onClick={() => act("m", () => ws("connect.pref", { conv: c.id, mute: !c.muted }))}>{c.muted ? <BellOff /> : <Bell />}</button>
          <button className="ctl quiet" aria-label="Details" title="Details" aria-pressed={prefs.details} onClick={() => setPrefs({ details: !prefs.details })}><PanelRight /></button>
        </span>
      </header>
      {find && <div className="c-find"><Search size={14} /><input autoFocus type="search" aria-label="Search in this conversation" placeholder="Search loaded messages" value={find.q} onChange={(e) => setFind({ q: e.target.value, i: null })} onKeyDown={(e) => { if (e.key === "Enter") step(e.shiftKey ? 1 : -1); if (e.key === "Escape") { e.stopPropagation(); setFind(null); } }} /><small className="w-num">{typed ? (hits.length ? (find.i == null ? "" : find.i + 1 + " of ") + hits.length : "No match") : ""}</small><button className="ctl quiet" aria-label="Previous match" disabled={!hits.length} onClick={() => step(-1)}><ChevronUp /></button><button className="ctl quiet" aria-label="Next match" disabled={!hits.length} onClick={() => step(1)}><ChevronDown /></button><button className="ctl" onClick={() => tools.search(find.q)}>Search everything</button><button className="ctl quiet" aria-label="Close search" onClick={() => setFind(null)}><X /></button></div>}
      <div className="c-scroll" ref={scroll} onScroll={onScroll} role="log" aria-label="Messages" tabIndex={0}>
        {msg.error ? <Problem text={msg.error} retry={msg.reload} /> : !msg.list ? <Loading rows={6} label="Loading messages" /> : <>
          {msg.more ? <button className="ctl c-older" onClick={() => act("older", async () => { tall.current = scroll.current.scrollHeight; await msg.older(); })}>Show older messages</button> : <div className="c-start"><Avatar id={c.id} name={c.name} size={52} /><b>{c.name}</b><p>{c.desc || (c.kind === "group" ? "Created by " + (c.by || "an employee") + "." : "Every employee can read this channel.")}</p></div>}
          {list.map((m, i) => {
            const p = list[i - 1],
              fresh = !p || day(p.at) !== day(m.at);
            return <React.Fragment key={m.id}>{fresh && <div className="c-day"><span>{day(m.at)}</span></div>}{m.id === unread.current && <div className="c-new"><span>New messages</span></div>}<Message m={m} me={me} names={names} quote={m.reply && msg.quotes[m.reply]} first={fresh || p.user !== m.user || p.removed || m.at - p.at > 300000 || m.id === unread.current} on={stable.current} focus={jump === m.id} reactions={s.reactions} /></React.Fragment>;
          })}
          {ghosts.map((g) => <article key={g.key} className="c-msg own first" aria-label="Message with files being prepared"><div className="c-body"><div className="c-bubble">{g.text && <Rich text={g.text} names={names} />}<small>{g.names.join(", ")}</small></div>{g.error ? <div className="c-failed" role="alert"><span>{g.error}</span><button className="ctl" onClick={() => store.sendMessage(g)}><RotateCcw />Try again</button><button className="ctl" onClick={() => store.dropMessage(g.key)}><Trash2 />Discard</button></div> : <footer><Loader2 size={13} className="spin" />{move ? <><span>{move.total ? Math.floor((move.done / move.total) * 100) + "% copied" : "Copying"}{move.speed ? ", " + bytes(move.speed) + " per second" : ""}</span><button className="ctl quiet" onClick={() => ws("connect.cancel", { id: move.id }).catch(() => {})}>Cancel</button></> : <span>Preparing files</span>}</footer>}</div></article>)}
        </>}
      </div>
      {behind && <button className="ctl c-down" onClick={() => { low.current = true; scroll.current.scrollTop = scroll.current.scrollHeight; }}><ArrowDown />{c.unread ? count(c.unread, "new message") : "Newest"}</button>}
      <Composer key={c.id} {...{ conv: c, prefs, reply, edit, version, api: composer }} people={c.kind === "group" ? s.people.filter((p) => tools.members.includes(p.id)) : s.people.filter((p) => p.id !== me)} clearReply={() => setReply(null)} clearEdit={() => setEdit(null)} clearVersion={() => setVersion(null)} />
      {menu && <Menu at={menu} close={() => setMenu(null)} items={[...items(menu.m)]} />}
      {info && <Receipts id={info} close={() => setInfo("")} />}
    </section>
  );
}

function Details({ c, d, tools, setPrefs }) {
  const [w] = useWorkspace(),
    [busy, act] = useAction(),
    [open, show] = useState(""),
    [add, setAdd] = useState(null),
    [edit, setEdit] = useState(null),
    s = w.connect,
    [at, menu] = useState(null);
  if (!d.data) return <aside className="c-side">{d.error ? <Problem text={d.error} /> : <Loading />}</aside>;
  const g = d.data,
    group = g.kind === "group",
    change = (x) => act("c", () => ws("connect.change", { conv: c.id, ...x })),
    person = (id) => s.people.find((p) => p.id === id),
    media = g.files.filter(isPicture),
    docs = g.files.filter((f) => !isPicture(f) && !f.voice);
  const part = (id, title, n, body) => <section className="c-fold"><h3><button aria-expanded={open === id || (!open && id === "members")} onClick={() => show(open === id ? "-" : id)}>{title}<span>{n}</span><ChevronDown size={14} /></button></h3>{(open === id || (!open && id === "members")) && body}</section>;
  const members = group ? g.members : s.people.map((p) => ({ id: p.id, name: p.name, admin: p.role === "SUPER_ADMIN" }));
  return (
    <aside className="c-side" aria-label="Conversation details">
      <header><Avatar id={c.id} name={g.name} size={56} /><h2>{g.name}</h2>{g.desc && <p>{g.desc}</p>}<small>{group ? "Private group" : "Company channel"}{g.by ? ", created by " + g.by + " on " + new Date(g.at).toLocaleDateString("en-IN") : ""}{g.closed ? " · Closed" : ""}</small></header>
      {g.admin && <div className="w-row"><button className="ctl" onClick={() => setEdit({ name: g.name, desc: g.desc, posting: g.posting })}><PenLine />Edit</button>{group && !g.closed && <button className="ctl" onClick={() => setAdd([])}><UserPlus />Add members</button>}</div>}
      {part("members", group ? "Members" : "Employees", members.length, <ul className="c-lines">{members.map((m) => <li key={m.id}><Avatar id={m.id} name={m.name} state={person(m.id)?.state || "offline"} size={28} /><span><b>{m.name}</b><small>{[person(m.id)?.designation, m.admin && (group ? "Group admin" : "Super Admin")].filter(Boolean).join(", ") || (person(m.id) ? { available: "Available", busy: "Busy", away: "Away", dnd: "Do not disturb", offline: "Last seen " + when(person(m.id).at).toLowerCase() }[person(m.id).state] : "Has not opened Connect yet")}</small></span>{group && (g.admin || m.id === s.me.id) && <button className="ctl quiet" aria-label={"Actions for " + m.name} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu({ x: r.left - 160, y: r.bottom, m }); }}><MoreHorizontal /></button>}</li>)}</ul>)}
      {part("pinned", "Pinned", g.pinned.length, g.pinned.length ? <ul className="c-lines">{g.pinned.map((m) => <li key={m.id}><button onClick={() => tools.jump(c.id, m.id)}><b>{m.name}</b><small>{m.text.slice(0, 140) || m.files.map((f) => f.name).join(", ")}</small></button></li>)}</ul> : <p className="w-muted">Pin a message to keep it here.</p>)}
      {part("media", "Pictures", media.length, media.length ? <div className="c-gallery">{media.slice(0, 24).map((f) => <button key={f.id} aria-label={"Open " + f.name} onClick={() => tools.files.open(f)}><Picture message={f.message} file={f} size={180} /></button>)}</div> : <p className="w-muted">No pictures have been shared.</p>)}
      {part("files", "Files", docs.length, docs.length ? <div className="c-stack">{docs.slice(0, 30).map((f) => <FileCard key={f.id} f={f} onOpen={tools.files.open} onMenu={tools.files.menu} />)}</div> : <p className="w-muted">No files have been shared.</p>)}
      {part("history", "Change history", g.history.length, <ul className="c-lines">{g.history.map((h, i) => <li key={i}><span><small>{when(h.at)}</small>{h.name} {h.text}</span></li>)}</ul>)}
      <div className="c-stack">
        <button className="ctl" onClick={() => act("ar", () => ws("connect.pref", { conv: c.id, archive: !c.archived }))}>{c.archived ? <><ArchiveRestore />Move out of archive</> : <><Archive />Archive for me</>}</button>
        {group && <button className="ctl" disabled={!!busy} onClick={() => change({ remove: [s.me.id] })}><LogOut />Leave group</button>}
        {g.admin && group && <button className="ctl" disabled={!!busy} onClick={() => change({ closed: !g.closed })}>{g.closed ? <><RotateCcw />Reopen group</> : <><X />Close group</>}</button>}
        <button className="ctl quiet c-hide" onClick={() => setPrefs({ details: false })}><PanelRight />Hide details</button>
      </div>
      {at && <Menu at={at} close={() => menu(null)} items={[g.admin && !at.m.admin && ["Make group admin", Users2, () => change({ admins: [at.m.id] })], g.admin && at.m.admin && ["Remove admin right", Users2, () => change({ demote: [at.m.id] })], ["Remove from group", UserMinus, () => change({ remove: [at.m.id] }), { danger: true }]]} />}
      {add && <Dialog title={"Add members to " + g.name} close={() => setAdd(null)} footer={<><button className="ctl" onClick={() => setAdd(null)}>Cancel</button><button className="ctl primary" disabled={!add.length || !!busy} onClick={async () => { await change({ add }); setAdd(null); }}><UserPlus />Add {add.length || ""}</button></>}><PeoplePicker value={add} onChange={setAdd} people={s.people.filter((p) => !g.members.some((m) => m.id === p.id))} /><p className="w-note">New members can read the earlier messages and files of this group.</p></Dialog>}
      {edit && <Dialog title="Edit conversation" close={() => setEdit(null)} footer={<><button className="ctl" onClick={() => setEdit(null)}>Cancel</button><button className="ctl primary" disabled={!edit.name.trim() || !!busy} onClick={async () => { await change(edit); setEdit(null); }}>Save</button></>}><div className="c-form"><label className="w-field"><span>Name</span><input value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label><label className="w-field"><span>Description</span><textarea rows={3} maxLength={500} value={edit.desc} onChange={(e) => setEdit({ ...edit, desc: e.target.value })} /></label><label className="w-field"><span>Who can post</span><select value={edit.posting} onChange={(e) => setEdit({ ...edit, posting: e.target.value })}><option value="all">All members</option><option value="admins">Administrators only</option></select></label></div></Dialog>}
    </aside>
  );
}
export function NewConversation({ close, done }) {
  const [w] = useWorkspace(),
    s = w.connect,
    boss = s.me.role === "SUPER_ADMIN",
    [f, set] = useState({ name: "", desc: "", kind: "group", members: [] }),
    [busy, act] = useAction();
  return (
    <Dialog title="New conversation" close={close} footer={<><button className="ctl" onClick={close}>Cancel</button><button className="ctl primary" disabled={!f.name.trim() || !!busy} onClick={() => act("n", async () => { const id = await ws("connect.create", f); close(); done(id); })}><Plus />Create</button></>}>
      <div className="c-form">
        <label className="w-field"><span>Name</span><input autoFocus value={f.name} maxLength={80} onChange={(e) => set({ ...f, name: e.target.value })} /></label>
        <label className="w-field"><span>Description (optional)</span><input value={f.desc} maxLength={500} onChange={(e) => set({ ...f, desc: e.target.value })} /></label>
        {boss && <label className="w-field"><span>Type</span><select value={f.kind} onChange={(e) => set({ ...f, kind: e.target.value })}><option value="group">Group: only chosen employees</option><option value="channel">Channel: every employee</option><option value="announce">Announcements: every employee reads, administrators post</option></select></label>}
        {f.kind === "group" && <PeoplePicker label="Members" value={f.members} onChange={(members) => set({ ...f, members })} people={s.people.filter((p) => p.id !== s.me.id)} />}
      </div>
    </Dialog>
  );
}
export function Directory({ close }) {
  const [w] = useWorkspace(),
    [q, set] = useState(""),
    s = w.connect,
    list = s.people.filter((p) => [p.name, p.code, p.department, p.designation].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Drawer title="Employees" close={close} icon={Users2} footer={<button className="ctl" onClick={close}>Close</button>}>
      <div className="w-details">
        <input type="search" aria-label="Search employees" placeholder="Search by name, code or department" value={q} onChange={(e) => set(e.target.value)} />
        <ul className="c-lines">{list.map((p) => <li key={p.id}><Avatar id={p.id} name={p.name} state={p.state} size={38} /><span><b>{p.name}{p.id === s.me.id ? " (you)" : ""}</b><small>{[p.code, p.designation, p.department, p.role === "SUPER_ADMIN" ? "Super Admin" : "Head Office"].filter(Boolean).join(" · ")}</small>{p.devices.length > 0 && <small>{p.devices.map((x) => x.device + (x.ip ? " (" + x.ip + ")" : "")).join(", ")}</small>}</span><span className="c-right">{p.state === "offline" ? <small>Last seen {when(p.at).toLowerCase()}</small> : <Presence state={p.state} />}</span></li>)}</ul>
        {!list.length && <Blank icon={Users2} title="No employee matches" />}
        <p className="w-muted">An employee is listed after opening Connect once. Online status comes from a signal each computer writes every 30 seconds.</p>
      </div>
    </Drawer>
  );
}
const Grip = ({ value, onChange, side, label }) => (
  <div className="c-grip" role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={value} tabIndex={0}
    onKeyDown={(e) => { const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (d) { e.preventDefault(); onChange(value + d * side); } }}
    onPointerDown={(e) => { const x = e.clientX, el = e.currentTarget; el.setPointerCapture(e.pointerId); const mv = (m) => onChange(value + (m.clientX - x) * side); el.addEventListener("pointermove", mv); el.addEventListener("pointerup", () => el.removeEventListener("pointermove", mv), { once: true }); }} />
);
/** Data Collection: a fixed entry in the list (not a conversation) that opens the Excel Sync screens in the main pane. */
const SyncStudio = React.lazy(() => import("../Sync.jsx"));
export const DATA = "sync:data-collection";
const DOT = { live: "available", waiting: "away", error: "busy" };
function DataEntry({ at, setAt, sync }) {
  return <li><button aria-current={at === DATA ? "true" : undefined} className={sync.review ? "unread" : ""} title={sync.tone ? "Excel Sync: " + { live: "live", waiting: "waiting for a source", error: "needs attention" }[sync.tone] : "Excel Sync"} onClick={() => setAt(DATA)}><Avatar id="data-collection" name="Data Collection" size={40} state={DOT[sync.tone]} /><span><b>Data Collection</b><small>Excel Sync · Combined master SD / ASD</small></span><span className="c-right"><time /><span>{sync.review > 0 && <em aria-label={sync.review + " items need review"}>{sync.review > 99 ? "99+" : sync.review}</em>}</span></span></button></li>;
}
/** On a narrow window the details lie over the messages, so they open only on request. */
function useNarrow() {
  const query = "(max-width:1080px)",
    [on, set] = useState(() => window.matchMedia(query).matches);
  useEffect(() => { const m = window.matchMedia(query), f = () => set(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return on;
}
export default function Chats({ at, setAt, target, prefs: saved, setPrefs: save, tools, create, directory }) {
  const narrow = useNarrow(),
    [peek, setPeek] = useState(false),
    prefs = narrow ? { ...saved, details: peek } : saved,
    setPrefs = (p) => (narrow && "details" in p ? setPeek(p.details) : save(p));
  const [w] = useWorkspace(),
    s = w.connect,
    [q, set] = useState(""),
    [filter, setFilter] = useState("all"),
    all = s.conversations.filter((c) => c.kind !== "announce"),
    list = all.filter((c) => (filter === "archived" ? c.archived : !c.archived || c.unread) && (filter !== "unread" || c.unread) && (filter !== "groups" || c.kind === "group") && (c.name + " " + c.desc).toLowerCase().includes(q.trim().toLowerCase())),
    c = all.find((x) => x.id === at) || null,
    d = useLoad(async () => (c ? ws("connect.details", { conv: c.id }) : null), [c?.id, w.connectRev]),
    sync = useSyncSummary(),
    data = at === DATA && sync.can,
    words = q.trim().toLowerCase().split(/\s+/).filter(Boolean),
    showData = sync.can && (filter === "all" || (filter === "unread" && sync.review > 0)) && words.every((x) => "data collection excel sync combined master sd asd".includes(x)),
    team = list.findIndex((x) => x.name.trim().toLowerCase() === "team"),
    place = !showData ? -1 : team >= 0 ? team : Math.min(1, list.length);
  const clamp = (n, a, b) => Math.max(a, Math.min(b, Math.round(n)));
  const mine = { ...tools, members: d.data?.members.map((m) => m.id) || [] };
  return (
    <div className={"c-panes" + (c && prefs.details ? " with-side" : "") + (c || data ? " chosen" : "")} style={{ "--list": prefs.list + "px", "--side": prefs.side + "px" }}>
      <nav className="c-list" aria-label="Conversations">
        <div className="c-list-top"><label className="c-search"><Search size={14} /><input type="search" aria-label="Search conversations" placeholder="Search conversations" value={q} onChange={(e) => set(e.target.value)} /></label><button className="ctl quiet" aria-label="Employees" title="Employees" onClick={directory}><Users2 /></button><button className="ctl quiet" aria-label="New conversation" title="New conversation" onClick={create}><MessageSquarePlus /></button></div>
        <div className="c-chips" role="group" aria-label="Show">{[["all", "All"], ["unread", "Unread"], ["groups", "Groups"], ["archived", "Archived"]].map(([id, t]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{t}</button>)}</div>
        <ul>{place === list.length && <DataEntry at={at} setAt={setAt} sync={sync} />}{list.map((x, i) => <React.Fragment key={x.id}>{i === place && <DataEntry at={at} setAt={setAt} sync={sync} />}<li><button aria-current={x.id === at ? "true" : undefined} className={x.unread ? "unread" : ""} onClick={() => setAt(x.id)}><Avatar id={x.id} name={x.name} size={40} /><span><b>{x.name}</b><small>{x.draft && x.id !== at ? <><i>Draft</i> {x.draft}</> : x.last ? (x.last.own ? "You: " : x.last.name.split(" ")[0] + ": ") + x.last.text : x.desc || "No messages yet"}</small></span><span className="c-right"><time>{x.last ? (day(x.last.at) === "Today" ? clock(x.last.at) : day(x.last.at) === "Yesterday" ? "Yesterday" : new Date(x.last.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })) : ""}</time><span>{x.muted && <BellOff size={12} aria-label="Muted" />}{x.mentions > 0 && <AtSign size={13} aria-label="You were mentioned" />}{x.unread > 0 && <em aria-label={x.unread + " unread"}>{x.unread > 99 ? "99+" : x.unread}</em>}</span></span></button></li></React.Fragment>)}</ul>
        {!list.length && !showData && <p className="w-muted c-none">{q ? "No conversation matches." : { unread: "You have read everything.", groups: "You are not in a group yet.", archived: "Nothing is archived." }[filter] || "No conversations yet."}</p>}
      </nav>
      <Grip label="Resize conversation list" value={prefs.list} side={1} onChange={(n) => setPrefs({ list: clamp(n, 230, 440) })} />
      {c ? <Conversation key={c.id} {...{ c, prefs, setPrefs, target: target?.conv === c.id ? target : null, tools: mine }} /> : data ? <section className="c-chat sy-pane" aria-label="Data Collection"><div className="c-body-scroll"><Suspense fallback={<div className="c-page"><Loading rows={6} label="Opening Excel Sync" /></div>}><SyncStudio /></Suspense></div></section> : <section className="c-chat c-idle"><Blank art="c-welcome" title="Work together. Share securely." action={<button className="ctl primary" onClick={create}><MessageSquarePlus />New conversation</button>}>Choose a conversation, or create a group for your team. Messages stay on the company NAS.</Blank></section>}
      {c && prefs.details && <><Grip label="Resize details" value={prefs.side} side={-1} onChange={(n) => setPrefs({ side: clamp(n, 250, 460) })} /><Details key={c.id} {...{ c, d, tools: mine, setPrefs }} /></>}
    </div>
  );
}
