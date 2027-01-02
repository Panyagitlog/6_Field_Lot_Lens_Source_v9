import React, { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Maximize2, BarChart3, CalendarDays, Camera, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Clapperboard, Copy, Download, FileSpreadsheet, FileText, Film, FolderOpen, Gauge, Globe, LayoutDashboard, ListChecks, Loader2, MonitorPlay, Pencil, Play, Plus, Power, RefreshCw, Search, Settings2, Stethoscope, Trash2, Users, X, Square, OctagonX } from "lucide-react";
import { Blank, Dialog, Loading, Problem, useAction, useShell } from "./parts.jsx";
import { useLoad, useWorkspace, ws } from "./ws.js";
import SetupForm, { Checklist } from "./lectureflow/SetupForm.jsx";
import Live from "./lectureflow/Live.jsx";
import { MONTHS as MR_MONTHS, WEEK as MR_WEEK, festivals, lunarTitle, mr, panchang } from "./lectureflow/marathi.js";
import { clock, date, dur, mb, outcome, pct, stamp, time, tone, words, ymd } from "./lectureflow/util.js";
import "./lectureflow.css";

const NAV = [["overview", "Overview", LayoutDashboard], ["setups", "Lecture Setups", ListChecks], ["calendar", "Calendar", CalendarDays], ["live", "Live Studio", MonitorPlay], ["history", "Lecture History", Activity], ["attendance", "Attendance Intelligence", Users], ["recordings", "Recordings", Film], ["screenshots", "Screenshot Evidence", Camera], ["reports", "Reports", FileText], ["logs", "Activity Logs", BarChart3], ["settings", "Settings", Settings2], ["diagnostics", "System Diagnostics", Stethoscope]];
const Badge = ({ s, children }) => <span className={"lf-badge " + tone(s)}>{children || outcome(s)}</span>;
const open = (p, reveal) => ws("lectureflow.open", { path: p, reveal: !!reveal });

export default function LectureFlow({ input }) {
  const [w] = useWorkspace();
  const { data: s, error, reload } = useLoad(() => ws("lectureflow.state"), [w.lectureflow]);
  const [tab, setTab] = useState(input?.tab || "overview"), [edit, setEdit] = useState(null), [focus, setFocus] = useState(input?.session || null), [done, setDone] = useState(null);
  useEffect(() => { if (input?.tab) setTab(input.tab); if (input?.session) setFocus(input.session); }, [input]);
  // The completion window appears when a lecture finishes, on any LectureFlow page.
  useEffect(() => { if (w.lfDone) setDone(w.lfDone); }, [w.lfDone]);
  // The running lecture refreshes the page every few seconds (clock, events, recording size).
  useEffect(() => { if (!s?.live) return; const t = setInterval(reload, 3000); return () => clearInterval(t); }, [!!s?.live]);
  if (!s) return <section className="w-page lf"><div className="lf-wrap">{error ? <Problem text={error} retry={reload} /> : <Loading rows={6} />}</div></section>;
  const go = (t, extra) => { setEdit(null); setTab(t); if (extra?.session) setFocus(extra.session); };
  return (
    <section className="w-page lf">
      <div className="lf-shell">
        <nav className="lf-nav" aria-label="LectureFlow">
          <div className="lf-brand"><img src="./art/lectureflow.png" alt="" width={34} height={34} /><div><b>LectureFlow</b><small>Google Meet & Zoom Automation Studio</small></div></div>
          {NAV.map(([id, label, I]) => <button key={id} aria-current={tab === id && !edit ? "page" : undefined} onClick={() => go(id)}><I size={16} />{label}{id === "live" && s.live && <i className="lf-dot" aria-label="running" />}</button>)}
          {s.live && <button className="lf-running" onClick={() => go("live")}><span className="lf-dot" />{s.live.name}<small>{words(s.live.state)}</small></button>}
          <footer>DMCFS Pvt. Ltd.<br />Pranav Phalke · AI &amp; Automation</footer>
        </nav>
        <div className="lf-main">
          {edit ? <SetupForm key={(edit.id || "new") + (edit.copy ? "c" : "")} id={edit.id} copy={edit.copy} close={(id, ran) => { setEdit(null); reload(); if (ran) setTab("live"); else if (id) setTab("setups"); }} />
            : tab === "overview" ? <Overview s={s} go={go} edit={setEdit} />
            : tab === "setups" ? <Setups s={s} edit={setEdit} go={go} />
            : tab === "calendar" ? <Calendar s={s} />
            : tab === "live" ? <Live s={s} go={go} />
            : tab === "history" ? <History s={s} focus={focus} setFocus={setFocus} />
            : tab === "attendance" ? <AttendancePage s={s} focus={focus} setFocus={setFocus} />
            : tab === "recordings" ? <Recordings s={s} />
            : tab === "screenshots" ? <Screenshots s={s} focus={focus} />
            : tab === "reports" ? <Reports s={s} />
            : tab === "logs" ? <Logs s={s} />
            : tab === "settings" ? <SettingsPage s={s} reload={reload} go={go} />
            : <Diagnostics />}
        </div>
      </div>
      {done && <Done id={done} tz={s.settings.timezone} close={() => setDone(null)} go={go} />}
    </section>
  );
}

function Head({ title, desc, children }) {
  return <header className="lf-head"><div><h1>{title}</h1>{desc && <p>{desc}</p>}</div>{children && <div className="w-row">{children}</div>}</header>;
}
function Kpi({ label, value, note, icon: I, toneName }) {
  return <div className={"lf-kpi " + (toneName || "")}>{I && <I size={16} />}<small>{label}</small><b>{value}</b>{note && <span>{note}</span>}</div>;
}
function Countdown({ to }) {
  const [now, set] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => set(Date.now()), 1000); return () => clearInterval(t); }, []);
  const ms = to - now;
  if (ms <= 0) return <b>Starting</b>;
  const d = Math.floor(ms / 86400000);
  return <b>{d ? d + " d " : ""}{clock(ms % 86400000)}</b>;
}

function Overview({ s, go, edit }) {
  const [busy, act] = useAction();
  const o = s.overview, tz = s.settings.timezone, next = s.next[0];
  const done = o.completed + o.partial + o.failed + o.pending;
  const rate = done ? Math.round(((o.completed + o.pending) / done) * 100) : null;
  const week = useMemo(() => { const days = []; for (let i = 0; i < 7; i++) { const t = Date.now() + i * 86400000, k = ymd(t, tz); days.push({ k, t, list: s.next.filter((x) => x.date === k) }); } return days; }, [s.next, tz]);
  const maxMonth = Math.max(1, ...o.monthly.map((m) => m.completed + m.partial + m.failed));
  const maxTrend = Math.max(1, ...o.trend.map((t) => t.participants));
  const lastReport = s.reports.find((r) => r.status === "generated" && r.kind === "PDF");
  return (
    <div className="lf-page">
      <Head title="Overview" desc="Scheduled lectures, results and system readiness, counted from stored records.">
        <button className="ctl" onClick={() => go("diagnostics")}><Stethoscope />Run diagnostics</button>
        <button className="ctl primary" onClick={() => edit({})}><Plus />New lecture setup</button>
      </Head>
      {s.live && <div className="lf-banner-row">
        <button className="lf-banner" onClick={() => go("live")}><span className="lf-dot" /><b>{s.live.name}</b> is running · {words(s.live.state)} · ends {time(s.live.end, tz)}<span className="w-push">Open Live Studio <ChevronRight size={14} /></span></button>
        {/* End: closing slide, recording saved, meeting left, reports made. Emergency: everything closes at once. */}
        <button className="ctl lf-end" disabled={!!busy} onClick={() => act("end", () => ws("lectureflow.control", { action: "stop" }))}><Square />End lecture</button>
        <button className="ctl lf-end lf-emergency" disabled={!!busy} onClick={() => act("emergency", () => ws("lectureflow.control", { action: "emergency" }))}><OctagonX />Emergency end</button>
      </div>}
      <div className="lf-kpis">
        <Kpi label="Lecture setups" value={o.setups} note={o.activeSetups + " active"} icon={ListChecks} />
        <Kpi label="Today" value={o.today} note="scheduled lectures" icon={CalendarDays} />
        <Kpi label="Upcoming" value={o.upcoming} note="in the schedule" icon={CalendarDays} />
        <Kpi label="Running now" value={o.running} icon={MonitorPlay} toneName={o.running ? "live" : ""} />
        <Kpi label="Completed" value={o.completed} icon={CheckCircle2} toneName="ok" />
        <Kpi label="Partially completed" value={o.partial + o.pending} note={o.pending ? o.pending + " attendance pending" : ""} toneName="warn" />
        <Kpi label="Failed" value={o.failed} note={o.missed ? o.missed + " missed" : ""} icon={CircleAlert} toneName={o.failed ? "bad" : ""} />
        <Kpi label="Lecture hours" value={(Math.round(o.hours * 10) / 10).toLocaleString("en-IN")} />
        <Kpi label="Attendance records" value={o.attendance.toLocaleString("en-IN")} icon={Users} />
        <Kpi label="Recording storage" value={mb(o.recordingBytes)} icon={Film} />
        <Kpi label="Screenshots" value={o.screenshots.toLocaleString("en-IN")} icon={Camera} />
        <Kpi label="Success rate" value={rate == null ? "—" : rate + "%"} note={done ? "of " + done + " finished lectures" : "no lecture finished yet"} icon={Gauge} />
      </div>
      <div className="lf-grid2">
        <section className="w-box lf-next"><header><h2>Next lecture</h2></header>
          {next ? <><div className="lf-count"><small>Starts in</small><Countdown to={next.start} /></div><p><b>{next.name}</b><br />{date(next.start, tz)} · {time(next.start, tz)} – {time(next.end, tz)}</p><div className="w-row"><button className="ctl" onClick={() => act("x", () => ws("lectureflow.cancelOccurrence", { id: next.id }))}><X />Skip this lecture</button></div></>
            : <Blank icon={CalendarDays} title="Nothing scheduled">Create a lecture setup and choose Save and schedule.</Blank>}
        </section>
        <section className="w-box"><header><h2>Today</h2></header>
          {s.today.length ? <ol className="lf-timeline">{s.today.map((x) => <li key={x.id} className={tone(x.status)}><time>{time(x.start, tz)}</time><div><b>{x.name}</b><span>{time(x.start, tz)} – {time(x.end, tz)}</span></div><Badge s={x.status} /></li>)}</ol> : <p className="lf-muted">No lecture today.</p>}
        </section>
      </div>
      <section className="w-box"><header><h2>This week</h2><button className="ctl quiet" onClick={() => go("calendar")}>Open calendar</button></header>
        <div className="lf-week">{week.map((d) => <div key={d.k}><small>{date(d.t, tz).split(",").slice(0, 2).join(",")}</small>{d.list.map((x) => <span key={x.id} className={tone(x.status)}>{time(x.start, tz)} {x.name}</span>)}{!d.list.length && <em>—</em>}</div>)}</div>
      </section>
      <div className="lf-grid2">
        <section className="w-box"><header><h2>Lectures per month</h2></header>
          {o.monthly.length ? <div className="lf-bars" role="img" aria-label="Completed, partial and failed lectures per month">{o.monthly.map((m) => <div key={m.month} title={m.month + ": " + m.completed + " completed, " + m.partial + " partial, " + m.failed + " failed"}><div className="lf-stack" style={{ height: ((m.completed + m.partial + m.failed) / maxMonth) * 100 + "%" }}><i className="ok" style={{ flex: m.completed }} /><i className="warn" style={{ flex: m.partial }} /><i className="bad" style={{ flex: m.failed }} /></div><small>{m.month.slice(5)}</small></div>)}</div> : <p className="lf-muted">No finished lectures yet.</p>}
          <p className="lf-legend"><i className="ok" />Completed <i className="warn" />Partial <i className="bad" />Failed</p>
        </section>
        <section className="w-box"><header><h2>Participants per lecture</h2></header>
          {o.trend.length ? <div className="lf-bars" role="img" aria-label="Unique participants in recent lectures">{o.trend.map((t) => <div key={t.id} title={t.name + ": " + t.participants + " participants"}><div className="lf-stack" style={{ height: (t.participants / maxTrend) * 100 + "%" }}><i className="ok" style={{ flex: 1 }} /></div><small>{t.participants}</small></div>)}</div> : <p className="lf-muted">Attendance appears after the first lecture.</p>}
        </section>
      </div>
      <div className="lf-grid3">
        <section className="w-box"><header><h2>Recent lectures</h2><button className="ctl quiet" onClick={() => go("history")}>All</button></header>
          <ul className="lf-list">{s.recent.map((r) => <li key={r.id}><button onClick={() => go("history", { session: r.id })}><b>{r.name}</b><span>{date(r.scheduledStart, tz)}</span></button><Badge s={r.outcome || r.state} /></li>)}{!s.recent.length && <li className="lf-muted">None yet.</li>}</ul>
        </section>
        <section className="w-box"><header><h2>Recent reports</h2><button className="ctl quiet" onClick={() => go("reports")}>All</button></header>
          <ul className="lf-list">{s.reports.map((r) => <li key={r.id}><button onClick={() => open(r.path)} disabled={r.status !== "generated"}><b>{r.kind}</b><span>{r.name}</span></button><span className={r.status === "generated" ? "lf-ok" : "lf-bad"}>{r.status}</span></li>)}{!s.reports.length && <li className="lf-muted">None yet.</li>}</ul>
        </section>
        <section className="w-box"><header><h2>System readiness</h2></header>
          <ul className="lf-ready">
            <li className={s.google.connected ? "ok" : "warn"}><Globe size={14} />Google account: {s.google.connected ? s.google.account || "connected" : "not connected"}</li>
            <li className={["incall", "prejoin", "closed"].includes(s.meet.state) ? "ok" : "warn"}><MonitorPlay size={14} />Meeting browser: {words(s.meet.state)}</li>
            <li className={s.tools.ffmpeg ? "ok" : "warn"}><Clapperboard size={14} />FFmpeg: {s.tools.ffmpeg ? "available" : "not found (size-limited encode off)"}</li>
            <li className={s.storage ? (s.storage.free > 5e9 ? "ok" : "warn") : ""}><FolderOpen size={14} />Storage: {s.storage ? mb(s.storage.free) + " free" : "no output folder yet"}</li>
          </ul>
          <div className="w-row lf-quick">
            <button className="ctl" disabled={!lastReport} onClick={() => open(lastReport.path)}><FileText />Latest report</button>
            <button className="ctl" disabled={!s.storage} onClick={() => open(s.storage.folder)}><FolderOpen />Recording folder</button>
            <button className="ctl" onClick={() => go("setups")}><Play />Run lecture now</button>
          </div>
        </section>
      </div>
    </div>
  );
}

function Setups({ s, edit, go }) {
  const [w] = useWorkspace();
  const { data, error, reload } = useLoad(() => ws("lectureflow.setups"), [w.lectureflow]);
  const [busy, act] = useAction(), [q, setQ] = useState(""), [checks, setChecks] = useState(null);
  const tz = s.settings.timezone;
  const list = (data || []).filter((x) => (x.name + " " + (x.config.info?.course || "") + " " + (x.config.info?.trainer || "")).toLowerCase().includes(q.toLowerCase()));
  const repeat = (c) => c.schedule.mode === "once" ? "Once, " + c.schedule.startDate : c.schedule.mode === "custom" ? c.schedule.dates.length + " chosen dates" : (c.schedule.days.length === 7 ? "Every day" : c.schedule.days.length === 5 && !c.schedule.days.includes(0) && !c.schedule.days.includes(6) ? "Weekdays" : c.schedule.days.map((d) => "Sun Mon Tue Wed Thu Fri Sat".split(" ")[d]).join(", ")) + ", " + c.schedule.startDate + " to " + c.schedule.endDate;
  return (
    <div className="lf-page">
      <Head title="Lecture Setups" desc="Each setup is a lecture with its meeting, videos, schedule and evidence settings."><label className="lf-search"><Search size={15} /><input placeholder="Find a setup" value={q} onChange={(e) => setQ(e.target.value)} /></label><button className="ctl primary" onClick={() => edit({})}><Plus />New lecture setup</button></Head>
      {error && <Problem text={error} retry={reload} />}
      {checks && <Checklist list={checks} close={() => setChecks(null)} />}
      {!data ? <Loading /> : !list.length ? <Blank icon={ListChecks} title={q ? "No setup matches" : "No lecture setups yet"} action={!q && <button className="ctl primary" onClick={() => edit({})}><Plus />New lecture setup</button>}>A setup holds the Zoom or Google Meet link, the lecture video, the output folder and the schedule.</Blank> :
        <ul className="lf-cards">{list.map((x) => (
          <li key={x.id} className={x.enabled ? "on" : ""}>
            <div className="lf-card-time"><b>{x.config.schedule.startTime}</b><span>to {x.config.schedule.endTime}</span></div>
            <div className="lf-card-body"><h3>{x.name}</h3><p>{repeat(x.config)}</p><small>{x.media.length} video{x.media.length === 1 ? "" : "s"} · {x.config.recording.enabled ? (x.config.recording.limitMB ? x.config.recording.resolution + " under " + x.config.recording.limitMB + " MB/h" : x.config.recording.resolution) : "no recording"} · screenshots {x.config.screenshots.enabled ? "every " + Math.round((x.config.screenshots.intervalSec / 60) * 10) / 10 + " min" : "off"}{x.roster ? " · " + x.roster + " students" : ""}</small>
              <small>{x.enabled ? (x.next ? "Next: " + date(x.next.start_at, tz) + ", " + time(x.next.start_at, tz) : "No upcoming lecture") : "Schedule off"}</small></div>
            <div className="lf-card-do">
              <label className="lf-switch" title={x.enabled ? "Turn the schedule off" : "Turn the schedule on"}><input type="checkbox" checked={x.enabled} onChange={(e) => act("t", async () => { await ws("lectureflow.toggle", { id: x.id, on: e.target.checked }); reload(); })} /><i /></label>
              <button className="ctl" disabled={!!busy || !!s.live} onClick={() => act("testLink", async () => {
                const saved = await ws("lectureflow.setup", { id: x.id });
                await ws("lectureflow.browser", { url: saved.config.meet.url, show: true });
                go("live");
              })}><Globe />Test link</button>
              <button className="ctl" disabled={!!busy || !!s.live} onClick={() => act("run", async () => { if (await ws("lectureflow.runNow", { id: x.id })) go("live"); })}><Play />Run now</button>
              <button className="ctl quiet" title="Test setup" aria-label="Test setup" disabled={!!busy} onClick={() => act("test", async () => setChecks(await ws("lectureflow.test", { setup: { ...x, roster: undefined } })))}>{busy === "test" ? <Loader2 className="spin" /> : <Stethoscope />}</button>
              <button className="ctl quiet" title="Edit" aria-label="Edit" onClick={() => edit({ id: x.id })}><Pencil /></button>
              <button className="ctl quiet" title="Duplicate" aria-label="Duplicate" onClick={() => act("d", async () => { await ws("lectureflow.duplicate", { id: x.id }); reload(); })}><Copy /></button>
              <button className="ctl quiet" title="Delete" aria-label="Delete" onClick={() => act("x", async () => { await ws("lectureflow.delete", { id: x.id }); reload(); })}><Trash2 /></button>
            </div>
          </li>))}</ul>}
    </div>
  );
}

function Calendar({ s }) {
  const tz = s.settings.timezone;
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const from = new Date(month.getFullYear(), month.getMonth(), 1 - ((month.getDay() + 6) % 7)), to = new Date(from.getTime() + 42 * 86400000);
  const { data } = useLoad(() => ws("lectureflow.calendar", { from: from.getTime(), to: to.getTime() }), [month.getTime(), s.overview.upcoming]);
  const [, act] = useAction();
  // मराठी दिनदर्शिका: Marathi names, tithi and festivals with every lecture. Remembered on this computer.
  const [marathi, setMarathi] = useState(() => { try { return localStorage.getItem("lf.marathi") === "1"; } catch { return false; } });
  const flip = () => { const v = !marathi; setMarathi(v); try { localStorage.setItem("lf.marathi", v ? "1" : "0"); } catch { /* kept until the window closes */ } };
  const days = Array.from({ length: 42 }, (_, i) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + i));
  const info = useMemo(() => (marathi ? new Map(days.map((d) => [d.getTime(), { p: panchang(d.getFullYear(), d.getMonth() + 1, d.getDate()), f: festivals(d.getFullYear(), d.getMonth() + 1, d.getDate()) }])) : null), [marathi, month.getTime()]);
  return (
    <div className="lf-page">
      <Head title="Calendar" desc={"Every scheduled lecture occurrence. Times in " + tz + "."}><button className="ctl quiet" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft /></button><b className="lf-month">{marathi ? <>{MR_MONTHS[month.getMonth()]} {mr(month.getFullYear())}<small className="lf-lunar">{lunarTitle(month.getFullYear(), month.getMonth() + 1)}</small></> : month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</b><button className="ctl quiet" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight /></button><button className="ctl" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>{marathi ? "आज" : "Today"}</button><button className="ctl" aria-pressed={marathi} onClick={flip} title="Marathi calendar: tithi, lunar month and festivals">मराठी</button></Head>
      <div className={"lf-cal" + (marathi ? " lf-cal-mr" : "")}>{(marathi ? MR_WEEK : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]).map((d) => <b key={d}>{d}</b>)}
        {days.map((d) => { const k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), list = (data || []).filter((o) => o.date === k); return (
          <div key={k} className={(d.getMonth() !== month.getMonth() ? "out " : "") + (k === ymd(Date.now(), tz) ? "today" : "")}>{marathi ? (() => { const x = info.get(d.getTime()); return <><small>{mr(d.getDate())} <em className="lf-tithi" title={x.p.paksha + " " + x.p.name + ", " + (x.p.adhik ? "अधिक " : "") + x.p.month}>{x.p.paksha[0]}. {x.p.name}</em></small>{x.f.map((f) => <span key={f} className="lf-fest">{f}</span>)}</>; })() : <small>{d.getDate()}</small>}
            {list.map((o) => <span key={o.id} className={tone(o.status)} title={o.name + " · " + outcome(o.status) + (o.note ? " – " + o.note : "")}>{time(o.start, tz)} {o.name}{o.status === "SCHEDULED" && o.start > Date.now() && <button aria-label={"Skip " + o.name + " on " + o.date} onClick={() => act("x", () => ws("lectureflow.cancelOccurrence", { id: o.id }))}><X size={11} /></button>}</span>)}
          </div>); })}
      </div>
      <p className="lf-legend"><i />Scheduled <i className="ok" />Completed <i className="warn" />Partial or pending <i className="bad" />Failed, missed or cancelled</p>
    </div>
  );
}

function History({ s, focus, setFocus }) {
  const [f, setF] = useState({ q: "", outcome: "", from: "", to: "" });
  const { data, reload } = useLoad(() => ws("lectureflow.history", { q: f.q, outcome: f.outcome, from: f.from ? Date.parse(f.from) : 0, to: f.to ? Date.parse(f.to) + 86400000 : 0 }), [f.q, f.outcome, f.from, f.to, s.overview.completed, s.overview.partial, s.overview.failed]);
  const [sel, setSel] = useState([]), [, act] = useAction(), { notify } = useShell();
  const tz = s.settings.timezone;
  return (
    <div className="lf-page">
      <Head title="Lecture History" desc="Every lecture session with its evidence. Retrying reports never repeats a lecture.">
        <button className="ctl" disabled={!sel.length} onClick={() => act("e", async () => { const r = await ws("lectureflow.export", { ids: sel }); if (r) notify("Exported to " + r); })}><Download />Export selected</button>
      </Head>
      <div className="lf-filters">
        <label className="lf-search"><Search size={15} /><input placeholder="Lecture, company, course or trainer" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
        <select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}><option value="">All results</option>{["COMPLETED", "PARTIALLY_COMPLETED", "ATTENDANCE_PENDING", "FAILED", "CANCELLED"].map((o) => <option key={o} value={o}>{outcome(o)}</option>)}</select>
        <label>From <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label>To <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      </div>
      {!data ? <Loading /> : !data.length ? <Blank icon={Activity} title="No lectures found">Lectures appear here once they have run.</Blank> :
        <div className="w-table"><table><thead><tr><th><input type="checkbox" aria-label="Select all" checked={sel.length === data.length} onChange={(e) => setSel(e.target.checked ? data.map((x) => x.id) : [])} /></th><th>Lecture</th><th>Date</th><th>Scheduled</th><th>Actual start</th><th>Actual end</th><th>Duration</th><th>Participants</th><th>Screenshots</th><th>Recording</th><th>Attendance</th><th>Result</th><th /></tr></thead><tbody>
          {data.map((r) => <tr key={r.id} className={focus === r.id ? "lf-focus" : ""}><td><input type="checkbox" aria-label={"Select " + r.name} checked={sel.includes(r.id)} onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))} /></td>
            <td><b>{r.name}</b>{r.manual && <small className="lf-muted"> (run by hand)</small>}</td><td>{date(r.scheduledStart, tz)}</td><td>{time(r.scheduledStart, tz)}</td><td>{time(r.actualStart, tz)}</td><td>{time(r.actualEnd, tz)}</td><td>{r.actualStart && r.actualEnd ? dur(r.actualEnd - r.actualStart) : "—"}</td><td>{r.summary.maxParticipants ?? "—"}</td><td>{r.screenshots}</td>
            <td>{r.summary.recordings?.length ? r.summary.recordings.map((x) => x.status).join(", ") : "—"}</td><td className="lf-small">{r.summary.attendance || "—"}</td><td><Badge s={r.outcome || r.state} />{r.reason && <small className="lf-reason">{r.reason}</small>}</td>
            <td className="w-row"><button className="ctl quiet" onClick={() => setFocus(r.id)}>Details</button></td></tr>)}
        </tbody></table></div>}
      {focus && <Session id={focus} tz={tz} close={() => setFocus(null)} reload={reload} />}
    </div>
  );
}
function Session({ id, tz, close, reload }) {
  const { data: d, error, reload: again } = useLoad(() => ws("lectureflow.session", { id }), [id]);
  const [tab, setTab] = useState("summary"), [busy, act] = useAction(), { notify } = useShell();
  const report = (k) => d?.reports.find((r) => r.kind === k && r.status === "generated");
  return (
    <Dialog wide title={d ? d.session.name + " · " + date(d.session.scheduledStart, tz) : "Lecture"} close={close} footer={d && <>
      <button className="ctl" disabled={!report("Excel")} onClick={() => open(report("Excel").path)}><FileSpreadsheet />Open Excel</button>
      <button className="ctl" disabled={!report("PDF")} onClick={() => open(report("PDF").path)}><FileText />Open PDF</button>
      <button className="ctl" disabled={!report("HTML")} onClick={() => open(report("HTML").path)}><Globe />Open HTML</button>
      <button className="ctl" disabled={!d.session.folder} onClick={() => open(d.session.folder)}><FolderOpen />Open output folder</button>
      <button className="ctl" disabled={!!busy || !d.session.folder} onClick={() => act("r", async () => { const r = await ws("lectureflow.retryReports", { id }); notify(r.filter((x) => x.ok).length + " of " + r.length + " reports generated."); again(); reload(); })}><RefreshCw />Retry reports</button>
      <button className="ctl" disabled={!!busy || !d.session.actualStart} onClick={() => act("a", async () => { await ws("lectureflow.retryAttendance", { id }); notify("Attendance retrieval started."); again(); })}><Users />Retry attendance</button>
    </>}>
      {error ? <Problem text={error} retry={again} /> : !d ? <Loading /> : <>
        <div className="w-tabs" role="tablist">{[["summary", "Summary"], ["attendance", "Attendance"], ["screenshots", "Screenshots (" + d.screenshots.length + ")"], ["recordings", "Recording"], ["logs", "Activity"]].map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t}</button>)}</div>
        {tab === "summary" && <div className="lf-summary">
          <dl>{[["Result", <Badge key="b" s={d.session.outcome || d.session.state} />], ["Reason", d.session.reason || "—"], ["Scheduled", stamp(d.session.scheduledStart, tz) + " – " + time(d.session.scheduledEnd, tz)], ["Actual", d.session.actualStart ? stamp(d.session.actualStart, tz) + " – " + time(d.session.actualEnd, tz) : "Did not start"], ["Duration", d.session.actualStart && d.session.actualEnd ? dur(d.session.actualEnd - d.session.actualStart) : "—"], ["Attendance", d.attendance.status], ["Presenting confirmed", d.session.summary.presented ? "Yes" : "No"], ["Reconnections", d.session.summary.reconnects ?? "—"], ["Output folder", d.session.folder || "—"], ["Session ID", d.session.id]].map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
          <h3>State history</h3><ol className="lf-states">{d.states.map((x, i) => <li key={i}><time>{stamp(x.at, tz)}</time><Badge s={x.state}>{words(x.state)}</Badge>{x.note && <span>{x.note}</span>}</li>)}</ol>
          {d.jobs.length > 0 && <><h3>Pending work</h3><ul>{d.jobs.map((j) => <li key={j.id}>{j.kind}: {j.status}, {j.attempts} attempts{j.error ? " – " + j.error : ""}</li>)}</ul></>}
        </div>}
        {tab === "attendance" && <AttendanceTable d={d} tz={tz} id={id} again={again} />}
        {tab === "screenshots" && <Gallery list={d.screenshots} tz={tz} session={id} />}
        {tab === "recordings" && <RecordingRows list={d.recordings} tz={tz} />}
        {tab === "logs" && <LogRows list={d.logs} tz={tz} />}
      </>}
    </Dialog>
  );
}
function AttendanceTable({ d, tz, id, again }) {
  const [, act] = useAction();
  const a = d.attendance, r = d.roster;
  return (
    <div className="lf-att">
      <p className={"lf-note" + (a.complete ? "" : " warn")}>{a.status} Threshold: {a.threshold}%. Attendance shows presence in the meeting, not attention or learning.</p>
      <div className="lf-kpis small"><Kpi label="Participants" value={a.rows.length} /><Kpi label="Verified" value={a.rows.filter((x) => x.verified).length} /><Kpi label="Present" value={a.rows.filter((x) => x.status === "Present").length} toneName="ok" /><Kpi label="Partial" value={a.rows.filter((x) => x.status === "Partial").length} toneName="warn" />{r && <Kpi label="Absent" value={a.complete ? r.students.filter((x) => x.status === "Absent").length : "—"} note={a.complete ? "" : "not determined"} toneName="bad" />}{r && <Kpi label="Unmatched" value={r.unmatched.length} />}</div>
      <div className="w-table"><table><thead><tr><th>Participant</th><th>First join</th><th>Last leave</th><th>Duration</th><th>%</th><th>Rejoins</th><th>Late</th><th>Early</th><th>Status</th><th>Verification</th><th>Source</th></tr></thead><tbody>
        {a.rows.map((x) => <tr key={x.key}><td>{x.name}</td><td>{time(x.firstJoin, tz)}</td><td>{time(x.lastLeave, tz)}</td><td>{dur(x.duration)}</td><td>{pct(x.percent)}</td><td>{x.rejoins}</td><td>{x.late ? "Yes" : ""}</td><td>{x.early ? "Yes" : ""}</td><td><Badge s={x.status === "Present" ? "COMPLETED" : "PARTIALLY_COMPLETED"}>{x.status}</Badge></td><td>{x.verified ? "Verified" : "Observed"}</td><td>{x.source}</td></tr>)}
        {!a.rows.length && <tr><td colSpan={11}>No attendance records.</td></tr>}
      </tbody></table></div>
      {r && <><h3>Expected students</h3><div className="w-table"><table><thead><tr><th>Student ID</th><th>Name</th><th>Company</th><th>Status</th><th>%</th><th>Match</th><th>Review</th></tr></thead><tbody>
        {r.students.map((x) => <tr key={x.index}><td>{x.student.studentId || x.student.enrollment}</td><td>{x.student.name}</td><td>{x.student.company}</td><td>{x.status}</td><td>{x.row ? pct(x.row.percent) : "—"}</td><td>{x.row ? x.method : "No match"}</td>
          <td><select aria-label={"Match for " + x.student.name} value={x.method === "Reviewed by operator" ? x.row.key : ""} onChange={(e) => act("m", async () => { await ws("lectureflow.match", { id, student: x.index, participant: e.target.value || null }); again(); })}><option value="">{x.row && x.method !== "Reviewed by operator" ? "Automatic" : "Not matched"}</option>{a.rows.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.verified ? "verified" : "observed"})</option>)}</select></td></tr>)}
      </tbody></table></div>{r.unmatched.length > 0 && <p className="lf-muted">Unmatched participants: {r.unmatched.map((u) => u.name).join(", ")}</p>}</>}
    </div>
  );
}
function AttendancePage({ s, focus, setFocus }) {
  const { data } = useLoad(() => ws("lectureflow.history", {}), [s.overview.completed, s.overview.partial]);
  const id = focus || data?.find((x) => x.actualStart)?.id;
  const { data: d, reload } = useLoad(() => (id ? ws("lectureflow.session", { id }) : Promise.resolve(null)), [id]);
  return (
    <div className="lf-page">
      <Head title="Attendance Intelligence" desc="Verified attendance from the Google Meet API, supplementary observations, and the expected student roster."><select aria-label="Lecture" value={id || ""} onChange={(e) => setFocus(e.target.value)}>{(data || []).filter((x) => x.actualStart).map((x) => <option key={x.id} value={x.id}>{x.name} · {date(x.actualStart, s.settings.timezone)}</option>)}</select></Head>
      {!data ? <Loading /> : !id ? <Blank icon={Users} title="No lecture has run yet">Attendance appears after the first lecture.</Blank> : !d ? <Loading /> : <AttendanceTable d={d} tz={s.settings.timezone} id={id} again={reload} />}
    </div>
  );
}
function RecordingRows({ list, tz, reload }) {
  const [busy, act] = useAction(), { notify } = useShell();
  const [cmp, setCmp] = useState(null);
  return (<>
    <div className="w-table"><table><thead><tr><th>Lecture</th><th>Date</th><th>File</th><th>Type</th><th>Duration</th><th>Quality</th><th>Size</th><th>Video</th><th>Sound</th><th>Status</th><th /></tr></thead><tbody>
      {list.map((r) => <tr key={r.id}><td>{r.name}</td><td>{date(r.started, tz)}</td><td className="w-path" title={r.path}>{r.path?.split(/[\\/]/).pop()}<code>{r.detail}</code></td><td>{{ live: "Live", final: "Final", compressed: "Compressed copy" }[r.kind] || r.kind}</td><td>{r.duration ? dur(r.duration * 1000) : "—"}</td><td>{r.width ? r.width + "×" + r.height : "—"}</td><td>{mb(r.size)}</td><td>{r.video_ok == null ? "—" : r.video_ok ? "OK" : "Missing"}</td><td>{r.audio_ok == null ? "—" : r.audio_ok ? "OK" : "Missing"}</td><td><span className={r.status === "valid" ? "lf-ok" : r.status === "partial" ? "lf-warn" : "lf-bad"}>{r.status}</span></td>
        <td className="w-row">{r.exists !== false && r.path && !["deleted", "replaced"].includes(r.status) && <>
          <button className="ctl quiet" title="Play" onClick={() => act("p", () => ws("lectureflow.play", { id: r.id }))}><Play /></button>
          <button className="ctl quiet" title="Show in folder" onClick={() => act("o", () => open(r.path, true))}><FolderOpen /></button>
          <button className="ctl quiet" title="Copy path" onClick={() => { navigator.clipboard.writeText(r.path); notify("Path copied."); }}><Copy /></button>
          <button className="ctl quiet" title="Make a compressed copy" disabled={!!busy} onClick={() => setCmp({ id: r.id, limitMB: 500, resolution: "1080p", codec: "hevc" })}><Download /></button>
          {reload && <button className="ctl quiet" title="Delete file" onClick={() => act("d", async () => { await ws("lectureflow.deleteRecording", { id: r.id }); reload(); })}><Trash2 /></button>}
        </>}</td></tr>)}
      {!list.length && <tr><td colSpan={11}>No recordings.</td></tr>}
    </tbody></table></div>
    {cmp && <Dialog title="Compressed copy" close={() => setCmp(null)} footer={<><button className="ctl quiet" onClick={() => setCmp(null)}>Cancel</button><button className="ctl primary" disabled={!!busy} onClick={() => act("c", async () => { const r = await ws("lectureflow.compress", cmp); setCmp(null); if (r) { notify("Compressed copy saved: " + r); reload?.(); } })}>{busy === "c" ? "Encoding…" : "Compress"}</button></>}>
      <div className="w-params"><label className="w-field"><span>Size limit (MB per hour)</span><input type="number" min={10} value={cmp.limitMB} onChange={(e) => setCmp({ ...cmp, limitMB: Number(e.target.value) })} /></label><label className="w-field"><span>Resolution</span><select value={cmp.resolution} onChange={(e) => setCmp({ ...cmp, resolution: e.target.value })}>{["720p", "1080p", "1440p", "2160p"].map((x) => <option key={x}>{x}</option>)}</select></label><label className="w-field"><span>Codec</span><select value={cmp.codec} onChange={(e) => setCmp({ ...cmp, codec: e.target.value })}><option value="hevc">HEVC (smaller)</option><option value="h264">H.264 (plays everywhere)</option></select></label></div>
      <p className="lf-muted">The original stays untouched. The copy is checked before it is listed.</p>
    </Dialog>}
  </>);
}
function Recordings({ s }) {
  const [w] = useWorkspace();
  const { data, reload } = useLoad(() => ws("lectureflow.recordings"), [w.lectureflow]);
  const [q, setQ] = useState(""), [sort, setSort] = useState("new");
  const list = (data || []).filter((r) => (r.name + " " + (r.path || "")).toLowerCase().includes(q.toLowerCase())).sort((a, b) => (sort === "size" ? (b.size || 0) - (a.size || 0) : sort === "old" ? a.started - b.started : b.started - a.started));
  const total = (data || []).filter((r) => r.exists && !["deleted", "replaced"].includes(r.status)).reduce((n, r) => n + (r.size || 0), 0);
  return (
    <div className="lf-page">
      <Head title="Recordings" desc={"Recording library · " + mb(total) + " on disk" + (s.storage ? " · " + mb(s.storage.free) + " free" : "")}><label className="lf-search"><Search size={15} /><input placeholder="Find a recording" value={q} onChange={(e) => setQ(e.target.value)} /></label><select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="new">Newest first</option><option value="old">Oldest first</option><option value="size">Largest first</option></select></Head>
      {!data ? <Loading /> : <RecordingRows list={list} tz={s.settings.timezone} reload={reload} />}
    </div>
  );
}
function Gallery({ list, tz, session }) {
  const [view, setView] = useState("grid"), [big, setBig] = useState(null), [img, setImg] = useState(""), [sel, setSel] = useState([]), [, act] = useAction(), { notify } = useShell();
  const zoomBox = useRef(null);
  useEffect(() => { setImg(""); if (big != null && list[big]?.status === "captured") ws("lectureflow.screenshot", { id: list[big].id }).then(setImg, () => setImg("")); }, [big]);
  const pick = (x) => (e) => setSel(e.target.checked ? [...sel, x.id] : sel.filter((y) => y !== x.id));
  return (
    <div className="lf-gallery">
      <div className="w-row"><div className="lf-seg"><button className={view === "grid" ? "on" : ""} onClick={() => setView("grid")}>Grid</button><button className={view === "list" ? "on" : ""} onClick={() => setView("list")}>List</button></div><span className="lf-muted">{list.filter((x) => x.status === "captured").length} captured · {list.filter((x) => x.status !== "captured").length} failed (failed captures stay visible)</span><span className="w-push" />
        <button className="ctl" disabled={!sel.length} onClick={() => act("e", async () => notify((await ws("lectureflow.exportScreenshots", { ids: sel })) + " screenshots copied."))}><Download />Export selected</button>
        {session && <button className="ctl" onClick={() => act("p", async () => { const f = await ws("lectureflow.screenshotsPdf", { session, ids: sel }); notify("PDF saved: " + f); open(f); })}><FileText />Screenshot PDF</button>}</div>
      {view === "grid" ? <div className="lf-shots">{list.map((x, i) => <figure key={x.id} className={x.status !== "captured" ? "miss" : ""}><label className="lf-pick"><input type="checkbox" aria-label={"Select screenshot " + x.seq} disabled={x.status !== "captured"} checked={sel.includes(x.id)} onChange={pick(x)} /></label>{x.thumb ? <button onClick={() => setBig(i)}><img src={x.thumb} alt={"Screenshot " + x.seq} /></button> : <div className="lf-miss">{x.status === "captured" ? "File missing" : "Capture failed"}<small>{x.error}</small></div>}<figcaption>#{x.seq} · {time(x.at, tz)}{x.name ? " · " + x.name : ""}{x.participants != null ? " · " + x.participants + " people" : ""}{x.playback != null ? " · video " + clock(x.playback * 1000) : ""}</figcaption></figure>)}</div>
        : <div className="w-table"><table><thead><tr><th /><th>#</th><th>Time</th><th>Elapsed</th><th>Participants</th><th>Video position</th><th>Size</th><th>Status</th><th>File</th></tr></thead><tbody>{list.map((x, i) => <tr key={x.id}><td><input type="checkbox" aria-label={"Select screenshot " + x.seq} disabled={x.status !== "captured"} checked={sel.includes(x.id)} onChange={pick(x)} /></td><td>{x.seq}</td><td><button className="ctl quiet" disabled={!x.thumb} onClick={() => setBig(i)}>{stamp(x.at, tz)}</button></td><td>{clock(x.elapsed)}</td><td>{x.participants ?? "—"}</td><td>{x.playback != null ? clock(x.playback * 1000) : "—"}</td><td>{x.size ? Math.round(x.size / 1024) + " KB" : "—"}</td><td className={x.status === "captured" ? "lf-ok" : "lf-bad"}>{x.status}{x.error ? ": " + x.error : ""}</td><td className="w-path">{x.path}</td></tr>)}</tbody></table></div>}
      {!list.length && <p className="lf-muted">No screenshots.</p>}
      {big != null && list[big] && <Dialog wide title={"Screenshot " + list[big].seq + " · " + stamp(list[big].at, tz)} close={() => setBig(null)} footer={<><button className="ctl" disabled={big === 0} onClick={() => setBig(big - 1)}><ChevronLeft />Previous</button><button className="ctl" disabled={big === list.length - 1} onClick={() => setBig(big + 1)}>Next<ChevronRight /></button><button className="ctl" disabled={!img} onClick={() => zoomBox.current?.requestFullscreen?.().catch(() => {})}><Maximize2 />Full screen</button><button className="ctl" onClick={() => open(list[big].path, true)}><FolderOpen />Show in folder</button></>}>
        <div className="lf-zoom" ref={zoomBox} onDoubleClick={() => (document.fullscreenElement ? document.exitFullscreen() : zoomBox.current?.requestFullscreen?.())?.catch?.(() => {})}>{img ? <img src={img} alt="" onClick={(e) => e.currentTarget.classList.toggle("on")} /> : <Loader2 className="spin" />}</div>
        <p className="lf-muted">{list[big].participants != null ? list[big].participants + " participants · " : ""}{list[big].playback != null ? "video at " + clock(list[big].playback * 1000) + " · " : ""}SHA-256 {list[big].sha256?.slice(0, 16)}… · click the picture to zoom</p>
      </Dialog>}
    </div>
  );
}
function Screenshots({ s, focus }) {
  const { data: hist } = useLoad(() => ws("lectureflow.history", {}), [s.overview.screenshots]);
  const [id, setId] = useState(focus || "");
  const { data } = useLoad(() => ws("lectureflow.screenshots", id ? { session: id } : {}), [id, s.overview.screenshots]);
  return (
    <div className="lf-page">
      <Head title="Screenshot Evidence" desc="Timestamped captures of the meeting view, with failed captures shown in the timeline."><select aria-label="Lecture" value={id} onChange={(e) => setId(e.target.value)}><option value="">All lectures (latest 400)</option>{(hist || []).map((x) => <option key={x.id} value={x.id}>{x.name} · {date(x.scheduledStart, s.settings.timezone)}</option>)}</select></Head>
      {!data ? <Loading /> : <Gallery list={data} tz={s.settings.timezone} session={id || null} />}
    </div>
  );
}
function Reports({ s }) {
  const [w] = useWorkspace();
  const { data } = useLoad(() => ws("lectureflow.reports"), [w.lectureflow]);
  const [, act] = useAction();
  return (
    <div className="lf-page">
      <Head title="Reports" desc="Excel attendance workbooks, PDF summaries, HTML reports and screenshot indexes of every lecture." />
      {!data ? <Loading /> : <div className="w-table"><table><thead><tr><th>Generated</th><th>Lecture</th><th>Report</th><th>Status</th><th>File</th><th /></tr></thead><tbody>
        {data.map((r) => <tr key={r.id}><td>{stamp(r.at, s.settings.timezone)}</td><td>{r.name}</td><td>{r.kind}</td><td className={r.status === "generated" ? "lf-ok" : "lf-bad"}>{r.status}{r.error ? ": " + r.error : ""}</td><td className="w-path">{r.path}</td><td className="w-row">{r.exists && <><button className="ctl quiet" title="Open" onClick={() => act("o", () => open(r.path))}><FileText /></button><button className="ctl quiet" title="Show in folder" onClick={() => act("r", () => open(r.path, true))}><FolderOpen /></button></>}</td></tr>)}
        {!data.length && <tr><td colSpan={6}>No reports yet.</td></tr>}
      </tbody></table></div>}
    </div>
  );
}
function LogRows({ list, tz }) {
  return <div className="w-table lf-logs"><table><thead><tr><th>Time</th><th>Service</th><th>Event</th><th>Status</th><th>Code</th><th>Details</th><th>Recovery</th></tr></thead><tbody>{list.map((l) => <tr key={l.id} className={l.status}><td>{stamp(l.at, tz)}</td><td>{l.service}</td><td>{l.event}</td><td>{l.status}</td><td>{l.code || ""}</td><td>{l.detail || ""}</td><td>{l.recovery || ""}</td></tr>)}{!list.length && <tr><td colSpan={7}>No entries.</td></tr>}</tbody></table></div>;
}
function Logs({ s }) {
  const [w] = useWorkspace();
  const [f, setF] = useState({ service: "", status: "" });
  const { data } = useLoad(() => ws("lectureflow.logs", f), [f.service, f.status, w.lectureflow]);
  return (
    <div className="lf-page">
      <Head title="Activity Logs" desc="Every scheduler, meeting, presentation, recording, screenshot, attendance and report event that happened.">
        <select aria-label="Service" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}><option value="">All services</option>{["scheduler", "state", "readiness", "browser", "meeting", "presentation", "playback", "recording", "screenshot", "attendance", "reports", "resources", "sync", "recovery", "session", "database"].map((x) => <option key={x}>{x}</option>)}</select>
        <select aria-label="Level" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All levels</option>{["info", "success", "warning", "error"].map((x) => <option key={x}>{x}</option>)}</select>
      </Head>
      {!data ? <Loading /> : <LogRows list={data} tz={s.settings.timezone} />}
    </div>
  );
}
function SettingsPage({ s, reload, go }) {
  const [busy, act] = useAction(), { notify } = useShell();
  const [g, setG] = useState({ clientId: "", clientSecret: "" }), [testUrl, setTestUrl] = useState("");
  const put = (o) => act("s", async () => { await ws("lectureflow.settings", o); reload(); });
  const row = (title, note, control) => <div className="w-setting"><span><b>{title}</b><small>{note}</small></span>{control}</div>;
  const G = s.google;
  return (
    <div className="lf-page">
      <Head title="Settings" desc="Google account, meeting browser, recording tools and scheduling preferences." />
      <div className="lf-grid2">
        <section className="w-box"><header><h2>Google account for attendance</h2></header>
          <p className="lf-muted">Official attendance comes from the Google Meet REST API. Create an OAuth client of type <b>Desktop app</b> in your organisation's Google Cloud project, enable the Google Meet REST API, and enter the client here (see the Google OAuth guide in the documentation). Tokens are stored with Windows credential protection, never in plain text. This connection does not sign in the meeting browser.</p>
          {row("Status", G.connected ? "Connected as " + (G.account || "the account") + " · scopes: " + G.scopes.filter((x) => x.includes("meetings")).join(", ") : G.expired ? "The authorization expired or was revoked." : G.configured ? "Client " + G.clientId + " entered, not connected." : "Not configured.", <span className={G.connected ? "lf-ok" : "lf-warn"}>{G.connected ? "Connected" : "Not connected"}</span>)}
          {!G.protected && <p className="lf-bad">Windows credential protection is not available; Google tokens cannot be stored.</p>}
          <div className="w-params"><label className="w-field"><span>OAuth client ID</span><input value={g.clientId} placeholder={G.clientId || "…apps.googleusercontent.com"} onChange={(e) => setG({ ...g, clientId: e.target.value })} /></label><label className="w-field"><span>Client secret <small>(Google issues one for Desktop clients; it is not confidential)</small></span><input type="password" value={g.clientSecret} onChange={(e) => setG({ ...g, clientSecret: e.target.value })} /></label></div>
          <div className="w-row">
            <button className="ctl" disabled={!g.clientId || !!busy} onClick={() => act("c", async () => { await ws("lectureflow.googleConfigure", g); setG({ clientId: "", clientSecret: "" }); notify("Client saved."); reload(); })}>Save client</button>
            <button className="ctl primary" disabled={!G.configured || !!busy} onClick={() => act("g", async () => { notify("Continue in your web browser."); await ws("lectureflow.googleConnect"); notify("Google account connected."); reload(); })}>{busy === "g" ? <Loader2 className="spin" /> : <Globe />}{G.connected ? "Reconnect" : "Connect Google account"}</button>
            {G.connected && <button className="ctl danger" onClick={() => act("d", async () => { await ws("lectureflow.googleDisconnect"); reload(); })}><Power />Disconnect</button>}
          </div>
          {G.connected && <div className="w-row"><input aria-label="Meeting link to test" placeholder="https://meet.google.com/abc-defg-hij" value={testUrl} onChange={(e) => setTestUrl(e.target.value)} /><button className="ctl" onClick={() => act("t", async () => { const r = await ws("lectureflow.googleTest", { url: testUrl }); notify("Google Meet API answered: " + r.space + " (" + r.code + ")"); })}>Test API</button></div>}
        </section>
        <section className="w-box"><header><h2>Meeting browser</h2></header>
          <p className="lf-muted">Google Meet runs inside LectureFlow in its own browser session (persist:lectureflow-google-meet), separate from every other part of this application. Sign in once to the account that hosts the lectures.</p>
          {row("Current page", words(s.meet.state), <button className="ctl" onClick={() => act("o", async () => { await ws("lectureflow.browser", { show: true }); go("live"); })}><MonitorPlay />Open meeting browser</button>)}
          {row("Sign out", "Removes the Google sign-in, cookies and cache of the meeting browser.", <button className="ctl danger" onClick={() => act("x", () => ws("lectureflow.signOut"))}><Power />Sign out</button>)}
        </section>
        <section className="w-box"><header><h2>Recording tools</h2></header>
          {row("FFmpeg", s.tools.ffmpeg ? s.tools.version : "Not found. Install it (for example: winget install Gyan.FFmpeg) or choose its folder. Needed for the size-limited final file and for converting videos.", <span className={s.tools.ffmpeg ? "lf-ok" : "lf-warn"}>{s.tools.ffmpeg ? "Available" : "Missing"}</span>)}
          {row("FFmpeg folder", s.settings.ffmpegFolder || "Found through PATH", <div className="w-row"><button className="ctl" onClick={() => act("f", async () => { await ws("lectureflow.pickFfmpeg"); reload(); })}><FolderOpen />Choose</button>{s.settings.ffmpegFolder && <button className="ctl quiet" onClick={() => put({ ffmpegFolder: "" })}>Use PATH</button>}</div>)}
        </section>
        <section className="w-box"><header><h2>Scheduling</h2></header>
          {row("Time zone for dashboards", "Each setup keeps its own time zone.", <select aria-label="Time zone" value={s.settings.timezone} onChange={(e) => put({ timezone: e.target.value })}>{["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "UTC"].map((z) => <option key={z}>{z}</option>)}</select>)}
          {row("Keep the computer awake", "Windows does not go to sleep by itself when a lecture is due within 24 hours. The screen may still turn off. Off by default; during a lecture the computer is always kept awake.", <input type="checkbox" aria-label="Keep the computer awake" checked={s.settings.keepAwakePlanned} onChange={(e) => put({ keepAwakePlanned: e.target.checked })} />)}
          {s.settings.startup !== null && row("Start with Windows", "Opens 6 Field Lot Lens when you sign in to Windows, so scheduled lectures can start.", <input type="checkbox" aria-label="Start with Windows" checked={s.settings.startup} onChange={(e) => put({ startup: e.target.checked })} />)}
          <p className="lf-note"><CircleAlert size={14} />A lecture runs only while the computer is on, this application is open and you are signed in. LectureFlow does not wake a computer that is switched off and does not change Windows power settings.</p>
        </section>
      </div>
    </div>
  );
}
function Diagnostics() {
  const [list, setList] = useState(null), [busy, act] = useAction(), { notify } = useShell();
  const run = (only) => act(only || "all", async () => { const r = await ws("lectureflow.diagnostics", only ? { only } : {}); setList((old) => (only && old ? old.map((x) => r.find((y) => y.id === x.id) || x) : r)); });
  useEffect(() => { run(); }, []);
  const text = () => (list || []).map((c) => "[" + c.state.toUpperCase() + "] " + c.name + ": " + c.detail + (c.fix ? " → " + c.fix : "")).join("\n");
  return (
    <div className="lf-page">
      <Head title="System Diagnostics" desc="A component is shown as ready only when its check has passed.">
        <button className="ctl" onClick={() => { navigator.clipboard.writeText(text()); notify("Details copied."); }}><Copy />Copy details</button>
        <button className="ctl" onClick={() => act("x", async () => { const f = await ws("lectureflow.exportDiagnostics"); if (f) notify("Saved " + f); })}><Download />Export</button>
        <button className="ctl primary" disabled={!!busy} onClick={() => run()}>{busy === "all" ? <Loader2 className="spin" /> : <RefreshCw />}Run all tests</button>
      </Head>
      {!list ? <Loading rows={8} /> : <section className="lf-checks"><ul>{list.map((c) => <li key={c.id} className={{ passed: "ok", failed: "bad" }[c.state] || "warn"}>{c.state === "passed" ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}<div><b>{c.name}</b><span>{c.detail}</span>{c.fix && <small>{c.fix}</small>}</div><em>{{ passed: "Passed", warning: "Warning", failed: "Failed", manual: "Manual action" }[c.state]}</em><button className="ctl quiet" disabled={!!busy} onClick={() => run(c.id.split(":")[0])}>Test</button></li>)}</ul></section>}
    </div>
  );
}
/** Shown when a lecture ends. The title follows the verified result, never the clock. */
function Done({ id, tz, close, go }) {
  const { data: d } = useLoad(() => ws("lectureflow.session", { id }), [id]);
  if (!d) return null;
  const s = d.session, o = s.outcome || s.state;
  const title = { COMPLETED: "LECTURE COMPLETED SUCCESSFULLY", ATTENDANCE_PENDING: "LECTURE COMPLETED — ATTENDANCE PENDING", PARTIALLY_COMPLETED: "LECTURE PARTIALLY COMPLETED", FAILED: "LECTURE FAILED", CANCELLED: "LECTURE CANCELLED" }[o] || words(o);
  const rec = d.recordings.find((r) => r.kind === "final" && r.status === "valid") || d.recordings.find((r) => r.status === "valid") || d.recordings[0];
  const rep = (k) => d.reports.find((r) => r.kind === k && r.status === "generated");
  return (
    <Dialog title={title} close={close} footer={<>
      <button className="ctl" onClick={() => { close(); go("attendance", { session: id }); }}><Users />View attendance</button>
      <button className="ctl" disabled={!rec?.path} onClick={() => ws("lectureflow.play", { id: rec.id })}><Play />Play recording</button>
      <button className="ctl" onClick={() => { close(); go("screenshots", { session: id }); }}><Camera />View screenshots</button>
      <button className="ctl" disabled={!rep("Excel")} onClick={() => open(rep("Excel").path)}><FileSpreadsheet />Open Excel</button>
      <button className="ctl" disabled={!rep("PDF")} onClick={() => open(rep("PDF").path)}><FileText />Open PDF</button>
      <button className="ctl" disabled={!s.folder} onClick={() => open(s.folder)}><FolderOpen />Open folder</button>
      <button className="ctl primary" onClick={close}>Close</button>
    </>}>
      <div className={"lf-done " + tone(o)}>
        {o === "COMPLETED" ? <CheckCircle2 size={34} /> : <CircleAlert size={34} />}
        {s.reason && <p className="lf-reason">{s.reason}</p>}
        <dl>{[["Lecture", s.name], ["Date", date(s.actualStart || s.scheduledStart, tz)], ["Actual start", time(s.actualStart, tz)], ["Actual end", time(s.actualEnd, tz)], ["Duration", s.actualStart && s.actualEnd ? dur(s.actualEnd - s.actualStart) : "—"], ["Verified participants", d.attendance.rows.filter((x) => x.verified).length || (d.attendance.rows.length ? "0 (observed: " + d.attendance.rows.length + ")" : "—")], ["Present", d.attendance.rows.filter((x) => x.status === "Present").length], ["Screenshots", d.screenshots.filter((x) => x.status === "captured").length], ["Recording", rec ? (rec.duration ? dur(rec.duration * 1000) : "—") + " · " + mb(rec.size) + " · " + rec.status : "None"], ["Attendance report", rep("Excel") ? "Generated" : "Not generated"], ["PDF report", rep("PDF") ? "Generated" : "Not generated"], ["Attendance", d.attendance.status], ["Output folder", s.folder || "—"]].map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
      </div>
    </Dialog>
  );
}
