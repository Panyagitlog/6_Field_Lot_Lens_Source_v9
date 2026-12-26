import React, { useEffect, useRef, useState } from "react";
import { AlarmClock, CalendarDays, CheckCircle2, CircleAlert, CircleHelp, Clock3, FileSpreadsheet, FilePen, History, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Search, Send, Settings2, Smartphone, Square, Trash2, Users, X } from "lucide-react";
import { Blank, Box, Dialog, Loading, Page, Problem, Tabs, useAction } from "./parts.jsx";
import { Choice } from "./Settings.jsx";
import { count, useLoad, useWorkspace, when, ws } from "./ws.js";
import "./whatsapp.css";
const WEEK = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]],
  ALL = [0, 1, 2, 3, 4, 5, 6];
const LINK = {
  ready: ["ok", "WhatsApp is linked"], loading: ["wait", "WhatsApp is opening"], link: ["bad", "Scan the QR code to link WhatsApp"],
  elsewhere: ["bad", "WhatsApp is open in another window"], offline: ["bad", "No connection to WhatsApp"], closed: ["", "WhatsApp opens when it is needed"],
};
const RESULT = { sent: ["ok", "Sent", CheckCircle2], failed: ["bad", "Not sent", CircleAlert], unsure: ["warn", "Please check", CircleHelp], sending: ["live", "Sending", Loader2], waiting: ["", "Waiting", Clock3] };
const clock = (t) => { const [h, m] = t.split(":"); return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase(); };
const day = (t) => { const d = new Date(t), a = new Date(), b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 1); return d.toDateString() === a.toDateString() ? "Today" : d.toDateString() === b.toDateString() ? "Tomorrow" : d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); };
const local = (d = new Date()) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const repeat = (m) => (m.date ? "Once, " + new Date(m.date + "T12:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : m.days.length === 7 ? "Every day" : WEEK.filter(([d]) => m.days.includes(d)).map(([, n]) => n).join(", "));

function Notice({ busy, accept }) {
  const [ok, set] = useState(false);
  return (
    <Box title="Before you start" className="wa-notice">
      <p>This application types and sends your messages in WhatsApp Web, as you would by hand. WhatsApp does not officially allow automatic sending.</p>
      <ul>
        <li>WhatsApp can limit or block a number that sends automatically. Use an office number, not a private one.</li>
        <li>Send only to groups and people who expect your message. Many messages to people who do not have your number are the most common reason for a block.</li>
        <li>The computer must be on, with this application running and you signed in, at the planned time.</li>
      </ul>
      <label className="w-check"><input type="checkbox" checked={ok} onChange={(e) => set(e.target.checked)} /><span>I understand the risk and may send to these groups and people.</span></label>
      <div className="w-row"><button className="ctl primary" disabled={!ok || !!busy} onClick={accept}>Continue</button></div>
    </Box>
  );
}
function Groups({ s, value, onChange, busy, act, reload }) {
  const [q, find] = useState(""),
    [name, put] = useState(""),
    all = [...new Set([...s.groups, ...value])].sort((a, b) => a.localeCompare(b)),
    shown = all.filter((g) => g.toLowerCase().includes(q.trim().toLowerCase())),
    flip = (g) => onChange(value.includes(g) ? value.filter((x) => x !== g) : [...value, g]);
  const add = () => act("add", async () => { const g = name.trim(); await ws("whatsapp.groups", { add: [g] }); if (!value.includes(g)) onChange([...value, g]); put(""); reload(); });
  const every = shown.length > 0 && shown.every((g) => value.includes(g));
  return (
    <fieldset className="wa-groups">
      <legend>Groups <span>{value.length} chosen</span>{shown.length > 1 && <button type="button" className="ctl quiet" onClick={() => onChange(every ? value.filter((g) => !shown.includes(g)) : [...new Set([...value, ...shown])])}>{every ? "Clear" : "Choose all " + shown.length}</button>}</legend>
      <div className="wa-find"><label><Search size={15} /><input aria-label="Find a group" placeholder="Find a group" value={q} onChange={(e) => find(e.target.value)} /></label><button className="ctl" disabled={!!busy} onClick={() => act("groups", async () => { await ws("whatsapp.groups"); reload(); })}><RefreshCw className={busy === "groups" ? "spin" : ""} />{busy === "groups" ? "Reading groups" : "Get groups from WhatsApp"}</button></div>
      <div className="wa-pick">
        {shown.map((g) => <label key={g} className={value.includes(g) ? "on" : ""}><input type="checkbox" checked={value.includes(g)} onChange={() => flip(g)} /><span>{g}</span></label>)}
        {!all.length && <p>No groups yet. Get them from WhatsApp, or add a name below.</p>}
        {all.length > 0 && !shown.length && <p>No group matches “{q}”.</p>}
      </div>
      <div className="wa-find"><label><Users size={15} /><input aria-label="Group name" placeholder="Add a group by its exact name" maxLength={150} value={name} onChange={(e) => put(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) { e.preventDefault(); add(); } }} /></label><button className="ctl" disabled={!name.trim() || !!busy} onClick={add}><Plus />Add</button></div>
    </fieldset>
  );
}
function People({ list, onChange, busy, act, insert }) {
  const [info, note] = useState(null),
    columns = Object.keys(list[0]?.fields || {});
  const load = () => act("list", async () => { const r = await ws("whatsapp.people"); if (r) { onChange(r.people); note(r); } });
  return (
    <fieldset className="wa-groups">
      <legend>People <span>{list.length} in the list</span></legend>
      <button className="ctl" disabled={!!busy} onClick={load}><FileSpreadsheet />{list.length ? "Choose another list" : "Choose an Excel list"}</button>
      {columns.length > 0 && <div className="wa-tokens"><span>Add to the message:</span>{columns.map((c) => <button key={c} type="button" className="ctl" onClick={() => insert("{" + c + "}")}>{c}</button>)}</div>}
      {info?.skipped.length > 0 && <details className="wa-skipped"><summary>{count(info.skipped.length, "row")} left out</summary><ul>{info.skipped.map((x) => <li key={x.row}>Row {x.row}: {x.why}</li>)}</ul></details>}
      <div className="wa-pick">
        {list.map((p) => <div key={p.phone}><span>{p.name}<small>+{p.phone}</small></span><button type="button" className="ctl quiet" aria-label={"Remove " + p.name} onClick={() => onChange(list.filter((x) => x !== p))}><X /></button></div>)}
        {!list.length && <p>The list needs one column named “Mobile”. Other columns, such as Name, can be used in the message. Up to 200 people.</p>}
      </div>
    </fieldset>
  );
}
function Editor({ s, start, close, reload, guard }) {
  const [f, set] = useState(() => ({ id: start.id, name: start.name || "", text: start.text || "", groups: start.groups || [], people: start.people || [], to: start.people?.length ? "people" : "groups", mode: start.time ? (start.date ? "once" : "daily") : start.id ? "none" : "daily", time: start.time || "09:00", days: start.days?.length ? start.days : ALL, date: start.date || local() })),
    first = useRef(JSON.stringify(f)),
    [leave, ask] = useState(false),
    [busy, act] = useAction(),
    put = (k, v) => set((x) => ({ ...x, [k]: v })),
    dirty = JSON.stringify(f) !== first.current,
    planned = f.mode !== "none";
  const area = useRef(null),
    bulk = f.to === "people",
    chosen = bulk ? f.people : f.groups,
    insert = (t) => { const e = area.current, a = e.selectionStart, b = e.selectionEnd; put("text", f.text.slice(0, a) + t + f.text.slice(b)); requestAnimationFrame(() => { e.focus(); e.setSelectionRange(a + t.length, a + t.length); }); },
    sample = bulk && f.people[0] && /\{[^{}]+\}/.test(f.text) ? f.text.replace(/\{([^{}\n]+)\}/g, (all, k) => { const c = Object.keys(f.people[0].fields).find((x) => x.toLowerCase() === k.trim().toLowerCase()); return c ? f.people[0].fields[c] || all : all; }) : "";
  useEffect(() => area.current.focus(), []);
  useEffect(() => { guard.current = () => !dirty || window.confirm("Leave this message? Your changes are not saved."); return () => { guard.current = null; }; }, [dirty]);
  const save = (draft) => act(draft ? "draft" : "save", async () => {
    const plan = f.mode === "none" || (draft && (!chosen.length || (f.mode === "daily" && !f.days.length))) ? {} : { time: f.time, ...(f.mode === "once" ? { date: f.date } : { days: f.days }) };
    const id = await ws("whatsapp.save", { id: f.id, name: f.name, text: f.text, ...(bulk ? { people: f.people } : { groups: f.groups }), ...plan, on: !draft });
    reload();
    close();
    if (draft === "send") await ws("whatsapp.send", { id });
  });
  const quit = () => (dirty ? ask(true) : close());
  const ready = f.text.trim() && (!planned || (chosen.length && f.time && (f.mode === "once" ? f.date : f.days.length)));
  return (
    <Dialog wide title={start.id ? "Edit message" : "New message"} close={quit} footer={leave ? <><span className="wa-foot">Your changes are not saved.</span><button className="ctl" onClick={() => ask(false)}>Keep editing</button><button className="ctl danger" onClick={close}>Discard</button></> : <><button className="ctl" disabled={!f.text.trim() || !!busy} onClick={() => save(true)}><FilePen />Save as draft</button>{planned && <button className="ctl primary" disabled={!ready || !!busy} onClick={() => save(false)}><AlarmClock />Save and turn on</button>}{!planned && <button className="ctl primary" disabled={!f.text.trim() || !chosen.length || !!s.sending || !!busy} onClick={() => save("send")}><Send />Save and send now</button>}</>}>
      <div className="wa-edit">
        <div>
          <label className="w-field"><span>Message</span><textarea ref={area} rows={9} maxLength={4000} value={f.text} onChange={(e) => put("text", e.target.value)} placeholder="Good morning. Please mark your attendance before 10 AM." /><small>{"{date}"} and {"{day}"} are replaced on the day of sending. *Bold* and _italic_ work as in WhatsApp.</small></label>
          {sample && <div className="wa-sample"><small>For {f.people[0].name}</small><p>{sample}</p></div>}
          <label className="w-field"><span>Name in this list <small>(optional)</small></span><input maxLength={100} value={f.name} onChange={(e) => put("name", e.target.value)} placeholder="Attendance reminder" /></label>
          <div className="wa-when">
            <Choice label="When to send" value={f.mode} onChange={(v) => put("mode", v)} items={[...(bulk ? [] : [["daily", "Repeat", AlarmClock]]), ["once", "Once", CalendarDays], ["none", "No time", FilePen]]} />
            {planned && <div className="wa-time"><label><span>Time</span><input type="time" required value={f.time} onChange={(e) => put("time", e.target.value)} /></label>
              {f.mode === "once" ? <label><span>Date</span><input type="date" min={local()} value={f.date} onChange={(e) => put("date", e.target.value)} /></label>
                : <div className="wa-days" role="group" aria-label="Days">{WEEK.map(([d, n]) => <button key={d} type="button" aria-pressed={f.days.includes(d)} onClick={() => put("days", f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d])}>{n}</button>)}</div>}</div>}
            {!planned && <p>Saved as a draft. Send it by hand whenever you need it.</p>}
          </div>
        </div>
        <div className="wa-to">
        <Choice label="Send to" value={f.to} onChange={(v) => set((x) => ({ ...x, to: v, mode: v === "people" && x.mode === "daily" ? "none" : x.mode }))} items={[["groups", "Groups", Users], ["people", "People from Excel", FileSpreadsheet]]} />
        {bulk ? <People list={f.people} onChange={(p) => put("people", p)} {...{ busy, act, insert }} /> : <Groups s={s} value={f.groups} onChange={(g) => put("groups", g)} {...{ busy, act, reload }} />}
        </div>
      </div>
    </Dialog>
  );
}
function Card({ m, s, edit, act, busy }) {
  const people = m.people?.length || 0,
    live = s.runs.find((r) => r.id === s.sending && r.message === m.id),
    done = live?.groups.filter((g) => !["waiting", "sending"].includes(g.state)).length;
  return (
    <li className={"wa-card" + (m.on ? " on" : "")}>
      {m.time ? <div className="wa-clock"><b>{clock(m.time)}</b><span>{repeat(m)}</span></div> : <div className="wa-clock draft"><FilePen size={22} /><span>Draft</span></div>}
      <div className="wa-body"><h3>{m.name}</h3><p>{m.text}</p>
        <small>{live ? <><Loader2 size={13} className="spin" />Sending, {done} of {live.groups.length} done</> : <><Users size={13} />{people ? count(people, "person", "people") + ": " + m.people.slice(0, 3).map((p) => p.name).join(", ") + (people > 3 ? " and " + (people - 3) + " more" : "") : m.groups.length ? m.groups.slice(0, 3).join(", ") + (m.groups.length > 3 ? " and " + (m.groups.length - 3) + " more" : "") : "No groups chosen"}{m.next > 0 && <><Clock3 size={13} />Next: {day(m.next)}, {clock(m.time)}</>}</>}</small></div>
      <div className="wa-do">
        {m.time && <label className="wa-switch"><input type="checkbox" role="switch" aria-label={"Schedule for " + m.name} checked={m.on} disabled={!!busy} onChange={(e) => { const on = e.target.checked; act("t", () => ws("whatsapp.toggle", { id: m.id, on })); }} /><i /></label>}
        <button className="ctl" disabled={(!m.groups.length && !people) || !!s.sending || !!busy} onClick={() => act("s", () => ws("whatsapp.send", { id: m.id }))}><Send />Send now</button>
        <button className="ctl quiet" aria-label={"Edit " + m.name} title="Edit" onClick={() => edit(m)}><Pencil /></button>
        <button className="ctl quiet" aria-label={"Delete " + m.name} title="Delete" disabled={!!busy} onClick={() => act("d", () => ws("whatsapp.remove", { id: m.id }))}><Trash2 /></button>
      </div>
    </li>
  );
}
function Runs({ s, act, busy }) {
  if (!s.runs.length) return <Blank art="calm" title="Nothing sent yet">Each sending is listed here, with the result for every group and person.</Blank>;
  return (
    <ul className="wa-runs">{s.runs.map((r, i) => {
      const n = (k) => r.groups.filter((g) => g.state === k).length, bad = n("failed"), odd = n("unsure");
      return (
        <li key={r.id}><details open={i === 0 || r.id === s.sending}>
          <summary><span><b>{r.name}</b><small>{when(r.at)}{r.kind === "missed" ? ", missed" : r.kind === "planned" ? ", scheduled" : ", sent by hand"}</small></span><em className={"w-status " + (r.id === s.sending ? "live" : bad ? "bad" : odd ? "warn" : "ok")}>{n("sent")} of {r.groups.length} sent{odd > 0 && ", " + odd + " to check"}</em></summary>
          <p>{r.text}</p>
          <ul>{r.groups.map((g) => { const [tone, text, Icon] = RESULT[g.state]; return <li key={g.phone || g.name}><span>{g.name}{g.phone && <small>+{g.phone}</small>}{g.note && <small>{g.note}</small>}</span><em className={"w-status " + tone}><Icon size={13} className={g.state === "sending" ? "spin" : ""} />{text}</em></li>; })}</ul>
          {bad > 0 && r.id !== s.sending && <button className="ctl" disabled={!!s.sending || !!busy} onClick={() => act("r", () => ws("whatsapp.send", { retry: r.id }))}><RotateCcw />Send to {bad} not reached</button>}
        </details></li>
      );
    })}</ul>
  );
}
/** WhatsApp Web shown inside the application. The page itself is drawn by the desktop part over the empty area below. */
function Live({ s, act, text }) {
  const area = useRef(null);
  useEffect(() => {
    const e = area.current;
    let frame = 0, last = "";
    const measure = () => {
      frame = 0;
      const r = e.getBoundingClientRect();
      let top = r.top, bottom = r.bottom, left = r.left, right = r.right;
      // Only the part that can be seen: not under the header of the application, not outside a scrolled area.
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowY)) continue;
        const c = p.getBoundingClientRect();
        top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); left = Math.max(left, c.left); right = Math.min(right, c.right);
      }
      top = Math.max(top, 0); left = Math.max(left, 0); bottom = Math.min(bottom, window.innerHeight); right = Math.min(right, window.innerWidth);
      // A menu or the search of the application is open: the native view would hide it (see App.jsx).
      const rect = !window.llViewCovered && bottom - top > 60 && right - left > 60 ? { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) } : null;
      const key = JSON.stringify(rect);
      if (key !== last) { last = key; ws("whatsapp.place", { rect }).catch(() => {}); }
    };
    const ask = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const seen = new ResizeObserver(ask);
    seen.observe(e);
    seen.observe(document.documentElement);
    window.addEventListener("resize", ask);
    window.addEventListener("ll:view-cover", ask);
    document.addEventListener("scroll", ask, true);
    const timer = setInterval(ask, 400); // Banners and lists above can move the panel without a resize.
    ask();
    return () => { seen.disconnect(); window.removeEventListener("resize", ask); window.removeEventListener("ll:view-cover", ask); document.removeEventListener("scroll", ask, true); clearInterval(timer); cancelAnimationFrame(frame); ws("whatsapp.place", { rect: null }).catch(() => {}); };
  }, []);
  return (
    <section className="wa-live" aria-label="WhatsApp Web">
      <header><Smartphone size={16} /><b>WhatsApp Web</b><span>{s.sending ? "Sending your message" : text}</span><button className="ctl quiet" onClick={() => act("hide", () => ws("whatsapp.hide"))}><X />Hide</button></header>
      <div ref={area} className="wa-live-view"><Loader2 className="spin" /></div>
    </section>
  );
}
function Options({ s, act, reload }) {
  const row = (title, note, control) => <label className="w-setting"><span><b>{title}</b><small>{note}</small></span>{control}</label>,
    put = (o) => act("o", async () => { await ws("whatsapp.settings", o); reload(); });
  return (
    <div className="w-pair">
      <Box title="Sending">
        {row("Send late", "If the application opens after the planned time, the message still goes out within this delay. Later it is listed as missed.", <select value={s.late} onChange={(e) => put({ late: Number(e.target.value) })}>{[...new Set([5, 15, 30, 60, 120, 240, s.late])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n < 60 ? n + " minutes" : count(n / 60, "hour")}</option>)}</select>)}
        {row("Keep the computer awake", "Windows does not go to sleep by itself while messages are planned. The screen may turn off.", <input type="checkbox" checked={s.awake} onChange={(e) => put({ awake: e.target.checked })} />)}
        {s.startup !== null && row("Start with Windows", "The application opens when you sign in to Windows.", <input type="checkbox" checked={s.startup} onChange={(e) => put({ startup: e.target.checked })} />)}
      </Box>
      <Box title="WhatsApp link"><p>The link belongs to your account and stays on this computer.</p><div className="w-row"><button className="ctl" onClick={() => act("open", () => ws("whatsapp.open"))}><Smartphone />Open WhatsApp</button><button className="ctl danger" onClick={() => act("u", () => ws("whatsapp.unlink"))}><X />Remove link</button></div></Box>
    </div>
  );
}
export default function WhatsApp({ guard, input }) {
  const [w] = useWorkspace(),
    { data: s, error, reload } = useLoad(() => ws("whatsapp.state"), [w.whatsapp]),
    [tab, show] = useState(input?.tab || "messages"),
    [edit, open] = useState(null),
    [busy, act] = useAction();
  useEffect(() => { if (input?.tab) show(input.tab); if (input?.compose) open({}); }, [input]);
  if (!s) return <Page title="WhatsApp Scheduler" art="whatsapp">{error ? <Problem text={error} retry={reload} /> : <Loading />}</Page>;
  const [tone, text] = LINK[s.link] || LINK.closed;
  return (
    <Page className="wa" title="WhatsApp Scheduler" art="whatsapp" desc="Send a message to your groups at a set time every day, or in bulk to people from an Excel list." actions={s.agreed && <><button className="ctl" onClick={() => act("open", () => ws(s.view ? "whatsapp.hide" : "whatsapp.open"))}><Smartphone />{s.view ? "Hide WhatsApp" : "Open WhatsApp"}</button><button className="ctl primary" onClick={() => open({})}><Plus />New message</button></>}>
      {s.damaged && <Problem text="The saved messages could not be read. The old file was kept, and the list starts empty." />}
      {!s.agreed ? <Notice busy={busy} accept={() => act("a", () => ws("whatsapp.agree"))} /> : <>
        <div className={"wa-link " + tone} role="status"><i />{text}{s.sending && <button className="ctl" onClick={() => act("x", () => ws("whatsapp.stop"))}><Square />Stop sending</button>}</div>
        {/* The WhatsApp page is drawn above the application, so it steps aside while a dialog is open. */}
        {s.view && !edit && <Live {...{ s, act, text }} />}
        <Tabs label="WhatsApp Scheduler" value={tab} onChange={show} items={[["messages", "Messages", AlarmClock], ["history", "History", History], ["options", "Options", Settings2]]} />
        {tab === "history" ? <Runs {...{ s, act, busy }} /> : tab === "options" ? <Options {...{ s, act, reload }} />
          : s.messages.length ? <ul className="wa-list">{[...s.messages].sort((a, b) => (a.next || Infinity) - (b.next || Infinity) || 0).map((m) => <Card key={m.id} {...{ m, s, act, busy, edit: open }} />)}</ul>
          : <Blank art="wa-empty" title="No messages yet" action={<button className="ctl primary" onClick={() => open({})}><Plus />New message</button>}>Write a message, choose groups or an Excel list, and set the time.</Blank>}
      </>}
      {edit && <Editor key={edit.id || "new"} {...{ s, reload, guard }} start={edit} close={() => open(null)} />}
    </Page>
  );
}
