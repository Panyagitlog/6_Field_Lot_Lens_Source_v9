import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CalendarDays, CheckCircle2, CircleAlert, CircleHelp, Clapperboard, FileSpreadsheet, FolderOpen, Info, Play, Plus, RefreshCw, RotateCcw, Save, ShieldCheck, Trash2, Wand2, X } from "lucide-react";
import { Drop, useAction, useShell } from "../parts.jsx";
import { ws } from "../ws.js";
import { WEEK, date, dur, mb, time } from "./util.js";

const ZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Australia/Sydney", "UTC"];
const RES = [["720p", "720p (1280×720)"], ["1080p", "1080p (1920×1080) – recommended"], ["1440p", "1440p (2560×1440)"], ["2160p", "2160p 4K (3840×2160)"]];
const PRESETS = { small: { label: "Small – 1080p, 500 MB per hour", resolution: "1080p", fps: 30, limitMB: 500 }, uhd: { label: "4K – 2160p, 500 MB per hour", resolution: "2160p", fps: 30, limitMB: 500 }, high: { label: "High – 1080p, 1.5 GB per hour", resolution: "1080p", fps: 30, limitMB: 1500 }, light: { label: "Light – 720p, 300 MB per hour", resolution: "720p", fps: 24, limitMB: 300 } };
const FIELDS = [["studentId", "Student ID"], ["enrollment", "Enrollment number"], ["name", "Student name"], ["email", "Email"], ["company", "Company"], ["course", "Course"], ["batch", "Batch"], ["department", "Department"]];
const set = (o, path, v) => { const [k, ...rest] = path.split("."); return { ...o, [k]: rest.length ? set(o[k] || {}, rest.join("."), v) : v }; };
const get = (o, path) => path.split(".").reduce((x, k) => x?.[k], o);

/** Sections A–J of a lecture setup. close(saved id | null) */
export default function SetupForm({ id, copy, close }) {
  const { notify } = useShell();
  const [f, setF] = useState(null), [busy, act] = useAction();
  const [problems, setProblems] = useState([]), [prev, setPrev] = useState(null), [checks, setChecks] = useState(null), [roster, setRoster] = useState(null);
  const first = useRef("");
  useEffect(() => {
    (async () => {
      if (id) { const s = await ws("lectureflow.setup", { id }); const x = { id: copy ? undefined : s.id, name: copy ? s.name + " (copy)" : s.name, enabled: s.enabled, config: s.config, media: s.media, roster: s.roster }; setF(x); first.current = JSON.stringify(x); }
      else { const d = await ws("lectureflow.defaults"); const x = { name: "", enabled: true, config: d, media: [], roster: [] }; setF(x); first.current = JSON.stringify(x); }
    })().catch((e) => notify(e.message, { tone: "error" }));
  }, [id]);
  const put = (path, v) => setF((x) => (path === "name" || path === "media" || path === "roster" || path === "enabled" ? { ...x, [path]: v } : { ...x, config: set(x.config, path, v) }));
  const c = f?.config;
  // Live checks and occurrence preview.
  useEffect(() => {
    if (!f) return;
    const t = setTimeout(() => { ws("lectureflow.check", { setup: f }).then(setProblems, (e) => setProblems([e.message])); ws("lectureflow.preview", { schedule: f.config.schedule, id: f.id }).then(setPrev, () => setPrev(null)); }, 350);
    return () => clearTimeout(t);
  }, [f]);
  const dirty = f && JSON.stringify(f) !== first.current;
  const videos = useMemo(() => (f?.media || []).reduce((n, m) => n + (m.duration || 0), 0), [f?.media]);
  const len = c ? (() => { const [a, b] = [c.schedule.startTime, c.schedule.endTime].map((t) => { const [h, m] = (t || "0:0").split(":").map(Number); return h * 60 + m; }); return Math.max(0, b - a) * 60; })() : 0;
  if (!f) return <div className="lf-form"><p>Loading…</p></div>;

  const provider = c.meet.provider || (/^https:\/\/(?:[\w-]+\.)*zoom\.(us|com)\//i.test(c.meet.url) ? "zoom" : c.meet.url ? "meet" : "");
  const field = (label, path, o = {}) => (
    <label className={"w-field" + (o.wide ? " wide" : "")}><span>{label}{o.req && <em className="lf-req"> *</em>}{o.hint && <small> {o.hint}</small>}</span>
      {o.options ? <select value={get(f.config, path) ?? ""} onChange={(e) => put(path, o.number ? Number(e.target.value) : e.target.value)}>{o.options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        : o.area ? <textarea rows={3} maxLength={o.max || 2000} value={get(f.config, path) ?? ""} onChange={(e) => put(path, e.target.value)} />
        : <input type={o.type || "text"} min={o.min} max={o.maxN} maxLength={o.max || 200} placeholder={o.placeholder} value={get(f.config, path) ?? ""} onChange={(e) => put(path, o.type === "number" ? Number(e.target.value) : e.target.value)} />}
    </label>
  );
  const check = (label, path, hint) => <label className="w-check"><input type="checkbox" checked={!!get(f.config, path)} onChange={(e) => put(path, e.target.checked)} /><span>{label}{hint && <small>{hint}</small>}</span></label>;
  const section = (key, title, children, open = true) => <details className="lf-sec" open={open}><summary><b>{key}</b>{title}</summary><div className="lf-sec-body">{children}</div></details>;

  const addVideos = async (list) => { const info = await ws("lectureflow.videoInfo", { paths: list.map((x) => x.path || x) }); put("media", [...f.media, ...info.filter((n) => !f.media.some((m) => m.path === n.path))]); };
  const pick = () => act("pick", async () => { const r = await ws("lectureflow.pickVideos"); if (r?.length) put("media", [...f.media, ...r.filter((n) => !f.media.some((m) => m.path === n.path))]); });
  const replace = (i) => act("rep", async () => { const r = await ws("lectureflow.pickVideos"); if (r?.[0]) put("media", f.media.map((m, j) => (j === i ? r[0] : m))); });
  const move = (i, d) => { const l = [...f.media]; [l[i], l[i + d]] = [l[i + d], l[i]]; put("media", l); };
  const convert = (i) => act("conv", async () => { const r = await ws("lectureflow.convert", { path: f.media[i].path }); if (r) { put("media", f.media.map((m, j) => (j === i ? r : m))); notify("Converted to " + r.name); } });
  const folder = () => act("folder", async () => { const r = await ws("lectureflow.pickFolder"); if (r) { put("output.folder", r.folder); notify(r.writable ? (r.network ? "Network folder can be written. " : "Folder can be written. ") + mb(r.free) + " free." : "This folder cannot be written: " + r.error, { tone: r.writable ? "" : "error" }); } });
  const importRoster = () => act("roster", async () => { const r = await ws("lectureflow.roster"); if (r) setRoster(r); });
  const applyRoster = () => { const rows = roster.rows.map((r) => Object.fromEntries(FIELDS.map(([k]) => [k, roster.mapping[k] ? String(r[roster.mapping[k]] || "") : ""]))).filter((r) => r.name || r.studentId || r.email || r.enrollment); put("roster", rows); put("attendance.idColumn", roster.mapping.studentId || roster.mapping.enrollment || ""); put("attendance.nameColumn", roster.mapping.name || ""); setRoster(null); notify(rows.length + " students imported."); };
  const save = (schedule, then) => act("save", async () => { const r = await ws("lectureflow.save", { setup: f, schedule }); first.current = JSON.stringify(f); if (r.conflicts?.length) notify(r.conflicts.length + " overlapping lecture(s) found. Only one lecture runs at a time.", { tone: "error" }); else notify(schedule ? "Saved and scheduled." : "Saved."); if (then) await then(r.id); else close(r.id); });
  const test = () => act("test", async () => setChecks(await ws("lectureflow.test", { setup: f })));
  const runNow = () => save(undefined, async (newId) => { const r = await ws("lectureflow.runNow", { id: newId }); if (r) close(newId, true); });
  const days = c.schedule.days || [];
  const toggleDay = (d) => put("schedule.days", days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);
  const preset = Object.entries(PRESETS).find(([, p]) => p.resolution === c.recording.resolution && p.limitMB === c.recording.limitMB && p.fps === c.recording.fps)?.[0] || "custom";
  const perHour = c.recording.limitMB, expected = len ? (perHour * len) / 3600 : 0;

  return (
    <div className="lf-form">
      <header className="lf-form-head">
        <div><h2>{f.id ? "Edit lecture setup" : "New lecture setup"}</h2><p>Fields marked * are required. Times are in {c.schedule.tz}.</p></div>
        <div className="w-row">
          <button className="ctl quiet" disabled={!!busy} onClick={() => { if (!dirty || window.confirm("Discard the changes?")) close(null); }}><X />Cancel</button>
          <button className="ctl quiet" disabled={!!busy || !dirty} onClick={() => { if (window.confirm("Reset the form to its last saved state?")) setF(JSON.parse(first.current)); }}><RotateCcw />Reset form</button>
          <button className="ctl" disabled={!!busy} onClick={test}><ShieldCheck />{busy === "test" ? "Testing…" : "Test setup"}</button>
          <button className="ctl" disabled={!!busy || problems.length > 0} onClick={() => save(false)}><Save />Save setup</button>
          <button className="ctl" disabled={!!busy || problems.length > 0} onClick={runNow} title="Saves the setup, then starts the lecture now"><Play />Run now</button>
          <button className="ctl primary" disabled={!!busy || problems.length > 0} onClick={() => save(true)}><CalendarDays />Save and schedule</button>
        </div>
      </header>
      {problems.length > 0 && <div className="lf-problems" role="alert"><CircleAlert size={16} /><div><b>Complete these before saving:</b><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div></div>}
      {checks && <Checklist list={checks} close={() => setChecks(null)} />}

      {section("A", "Lecture information", <div className="w-params">
        <label className="w-field wide"><span>Lecture setup name<em className="lf-req"> *</em></span><input maxLength={120} value={f.name} onChange={(e) => put("name", e.target.value)} placeholder="WILP Automated Training Demo" /></label>
        {field("Description", "info.description", { wide: true, area: true })}
        {field("Organization", "info.organization")}{field("Company", "info.company")}{field("Course or program", "info.course")}{field("Subject", "info.subject")}{field("Trainer", "info.trainer")}{field("Category", "info.category")}{field("Internal reference", "info.reference")}
      </div>)}

      {section("B", "Meeting (Google Meet or Zoom)", <>
        <div className="w-params">
          <label className="w-field"><span>Meeting platform</span>
            <select value={provider} onChange={(e) => put("meet.provider", e.target.value)}>
              <option value="" disabled>Choose a platform</option>
              <option value="zoom">Zoom</option>
              <option value="meet">Google Meet</option>
            </select>
          </label>
          {field(provider === "zoom" ? "Zoom meeting link" : provider ? "Google Meet link" : "Meeting link", "meet.url", { max: 2048, wide: true, req: true, placeholder: provider === "zoom" ? "https://zoom.us/j/123456789?pwd=?" : provider ? "https://meet.google.com/abc-defg-hij" : "Paste a Zoom or Google Meet link", hint: provider === "zoom" ? "You can reuse your recurring Zoom link." : "" })}
          {provider === "zoom" && <>{field("Name shown in Zoom", "meet.name", { placeholder: "LectureFlow" })}{!/[?&]pwd=[^&#]+/i.test(c.meet.url) && field("Zoom passcode", "meet.passcode", { hint: "optional meeting passcode, not your account password" })}</>}
          {field("Join as", "meet.role", { hint: "a host can present, admit and end", options: [["host", "Host or co-host"], ["participant", "Participant"]] })}
          {field("Admission of participants", "meet.admit", { hint: "automatic needs host rights", options: [["manual", "Host admits people"], ["auto", "Admit automatically"]] })}
          {field("At the end", "meet.end", { options: [["leave", "Leave the meeting"], ["end-all", "End for everyone"]] })}
        </div>
        <div className="w-checks">{check("Microphone on", "meet.mic", "Off by default: the lecture sound reaches participants through presenting.")}{check("Camera on", "meet.camera", "Off by default.")}</div>
        <div className="w-checks">{check("Mute all participants after joining", "meet.muteAll", "Needs host or co-host rights.")}{check("Turn off participants' cameras after joining", "meet.camerasOff", "Needs host or co-host rights; Zoom: participants may not start video.")}</div>
        <p className="lf-note"><Info size={14} />{provider === "zoom" ? "The test opens the original invitation in your LectureFlow Zoom session. Use Join from your browser if prompted." : "Sign in to Google once in Live Studio ? Open meeting browser."} LectureFlow never types passwords and never bypasses waiting rooms or host decisions.</p>
        <div className="w-row"><button className="ctl" disabled={!c.meet.url} onClick={() => act("open", () => ws("lectureflow.browser", { url: c.meet.url, show: true }))}><RefreshCw />Test meeting connection</button><small className="lf-muted">Opens the meeting in Live Studio without joining.</small></div>
      </>)}

      {section("C", "Lecture video", <>
        <Drop kind="media" onFiles={(l) => act("drop", () => addVideos(l))} className="lf-drop"><Clapperboard size={22} /><b>Drop video files here</b><span>MP4, MKV, MOV, AVI, WebM or M4V · several files play one after another</span><button className="ctl" onClick={pick}><Plus />Select video files</button></Drop>
        {f.media.length > 0 && <div className="w-table"><table><thead><tr><th>#</th><th>File</th><th>Duration</th><th>Resolution</th><th>Size</th><th>Sound</th><th>Compatibility</th><th /></tr></thead><tbody>
          {f.media.map((m, i) => <tr key={m.path}><td>{i + 1}</td><td className="w-path" title={m.path}>{m.name || m.path.split(/[\\/]/).pop()}<code>{m.path}</code></td><td>{m.duration ? dur(m.duration * 1000) : "—"}</td><td>{m.width ? m.width + "×" + m.height : "—"}</td><td>{mb(m.size)}</td><td>{m.audio === true ? "Yes" : m.audio === false ? <span className="lf-bad">No sound</span> : "—"}</td>
            <td>{m.playable ? <span className="lf-ok"><CheckCircle2 size={13} /> Plays</span> : <span className="lf-bad"><CircleAlert size={13} /> {m.error || "Not checked"}</span>}</td>
            <td className="w-row">
              <button className="ctl quiet" title="Preview" onClick={() => act("pv", () => ws("lectureflow.previewVideo", { path: m.path }))}><Play /></button>
              {!m.playable && <button className="ctl quiet" title="Convert to MP4 with FFmpeg" onClick={() => convert(i)}><Wand2 /></button>}
              <button className="ctl quiet" title="Move up" disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></button>
              <button className="ctl quiet" title="Move down" disabled={i === f.media.length - 1} onClick={() => move(i, 1)}><ArrowDown /></button>
              <button className="ctl quiet" title="Replace" onClick={() => replace(i)}><RefreshCw /></button>
              <button className="ctl quiet" title="Remove" onClick={() => put("media", f.media.filter((_, j) => j !== i))}><Trash2 /></button>
            </td></tr>)}
        </tbody></table></div>}
        {videos > 0 && len > 0 && <p className={"lf-note" + (videos > len + 5 ? " warn" : "")}><Info size={14} />Videos: {dur(videos * 1000)} · lecture: {dur(len * 1000)}. {videos > len + 5 ? "The video is longer than the lecture: playback stops at the scheduled end unless “Stop after video completion” is chosen below." : videos < len - 60 ? "The video ends " + dur((len - videos) * 1000) + " before the scheduled end (see section I)." : "The video fits the lecture."}</p>}
      </>)}

      {section("D", "Output", <>
        <div className="w-params">
          <label className="w-field wide"><span>Output folder<em className="lf-req"> *</em><small> Local folder, mapped NAS drive or \\server\share path</small></span><div className="w-row"><input value={c.output.folder} onChange={(e) => put("output.folder", e.target.value)} placeholder="D:\Lectures" /><button className="ctl" onClick={folder}><FolderOpen />Choose</button><button className="ctl quiet" disabled={!c.output.folder} onClick={() => act("t", async () => { const r = await ws("lectureflow.testFolder", { folder: c.output.folder }); notify(r.writable ? "Write test passed · " + mb(r.free) + " free" : "Write test failed: " + r.error, { tone: r.writable ? "" : "error" }); })}>Test write access</button></div></label>
          {field("Recording file name", "output.recordingName", { hint: "without extension" })}{field("Screenshot file name", "output.screenshotName", { hint: "{n} number, {time} clock time" })}{field("Report file name", "output.reportName", { hint: "{lecture} and {date}" })}
        </div>
        <div className="w-checks">{check("Create lecture subfolders", "output.subfolders", "LectureFlow / Lecture name / date / session")}{check("Record on this computer first, then copy to the output folder", "output.localFirst", "Recommended for NAS and network paths. The local copy stays until every file is verified.")}</div>
      </>)}

      {section("E", "Schedule", <>
        <div className="lf-seg" role="radiogroup" aria-label="Type of schedule">{[["once", "One-time lecture"], ["recurring", "Recurring lecture"], ["custom", "Custom dates"]].map(([v, t]) => <button key={v} role="radio" aria-checked={c.schedule.mode === v} className={c.schedule.mode === v ? "on" : ""} onClick={() => put("schedule.mode", v)}>{t}</button>)}</div>
        <div className="w-params">
          {c.schedule.mode !== "custom" && field(c.schedule.mode === "once" ? "Date" : "Start date", "schedule.startDate", { type: "date", req: true })}
          {c.schedule.mode === "recurring" && field("End date", "schedule.endDate", { type: "date", req: true })}
          {field("Daily start time", "schedule.startTime", { type: "time", req: true })}
          {field("Daily end time", "schedule.endTime", { type: "time", req: true })}
          {field("Time zone", "schedule.tz", { options: [...new Set([c.schedule.tz, ...ZONES])].map((z) => [z, z]) })}
          {field("Preparation time (minutes)", "schedule.prepMinutes", { type: "number", min: 0, maxN: 60, hint: "LectureFlow joins this early; playback starts on time." })}
        </div>
        {c.schedule.mode === "recurring" && <div className="lf-days">
          {WEEK.map(([d, n]) => <label key={d} className={days.includes(d) ? "on" : ""}><input type="checkbox" checked={days.includes(d)} onChange={() => toggleDay(d)} />{n}</label>)}
          <button className="ctl quiet" onClick={() => put("schedule.days", [0, 1, 2, 3, 4, 5, 6])}>All days</button><button className="ctl quiet" onClick={() => put("schedule.days", [1, 2, 3, 4, 5])}>Weekdays</button><button className="ctl quiet" onClick={() => put("schedule.days", [0, 6])}>Weekends</button>
        </div>}
        {c.schedule.mode === "custom" && <DateList label="Lecture dates" value={c.schedule.dates} onChange={(v) => put("schedule.dates", v)} />}
        <DateList label="Excluded dates and holidays" value={c.schedule.excluded} onChange={(v) => put("schedule.excluded", v)} />
        {prev && <div className="lf-preview">
          <b>{prev.problems.length ? "Fix the schedule to see the lectures." : prev.count + " lecture" + (prev.count === 1 ? "" : "s") + " in this schedule" + (prev.list.length < prev.count ? ", the next " + prev.list.length + " are shown" : "")}</b>
          {prev.list.length > 0 && <ol>{prev.list.slice(0, 40).map((o) => <li key={o.date}>{date(o.start, c.schedule.tz)}<span>{time(o.start, c.schedule.tz)} – {time(o.end, c.schedule.tz)}</span></li>)}</ol>}
          {prev.conflicts?.length > 0 && <p className="lf-bad"><CircleAlert size={14} />Overlaps with {prev.conflicts.length} lecture(s) of other setups, for example “{prev.conflicts[0].name}” on {date(prev.conflicts[0].start, c.schedule.tz)}. Only one lecture runs at a time.</p>}
          <p className="lf-muted">The computer must be on, with this application running and you signed in, at each lecture time.</p>
        </div>}
      </>)}

      {section("F", "Recording", <>
        <div className="w-checks">{check("Record the lecture automatically", "recording.enabled")}</div>
        {c.recording.enabled && <>
          <div className="w-params">
            <label className="w-field"><span>Quality preset</span><select value={preset} onChange={(e) => { const p = PRESETS[e.target.value]; if (p) { put("recording.resolution", p.resolution); setF((x) => ({ ...x, config: set(set(set(x.config, "recording.resolution", p.resolution), "recording.fps", p.fps), "recording.limitMB", p.limitMB) })); } }}>{Object.entries(PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}<option value="custom">Custom</option></select></label>
            {field("Resolution", "recording.resolution", { options: RES })}
            {field("Frame rate", "recording.fps", { options: [[15, "15 fps"], [24, "24 fps"], [25, "25 fps"], [30, "30 fps"], [60, "60 fps"]], number: true })}
            {field("Size limit (MB per hour)", "recording.limitMB", { type: "number", min: 0, maxN: 100000, hint: "0 = no limit" })}
            {!c.recording.limitMB && field("Bitrate (kbit/s)", "recording.bitrateKbps", { type: "number", min: 0, maxN: 100000, hint: "0 = automatic" })}
            {field("Final file codec", "recording.codec", { options: [["hevc", "HEVC / H.265 – smallest for the quality"], ["h264", "H.264 – plays everywhere"]] })}
            {field("Split into parts every (minutes)", "recording.segmentMin", { type: "number", min: 0, maxN: 600, hint: "0 = one file" })}
          </div>
          <div className="w-checks">{check("Include the sound of the meeting", "recording.meetAudio")}{check("Include the lecture sound", "recording.lectureAudio")}{check("Remove the high-quality master after the size-limited file is verified", "recording.deleteMaster", "The master is kept whenever the final file fails a check.")}</div>
          <div className="w-checks">{check("Record my microphone with noise cancelling (your voice in the file)", "recording.micAudio")}</div>
          {c.recording.micAudio && field("Noise cancelling", "recording.micNoise", { options: [["off", "Off – every sound"], ["standard", "Standard – voice, less background noise"], ["strong", "Strong – speaker voice only"]] })}
          {c.recording.limitMB > 0 && <p className="lf-note"><Info size={14} />About {Math.round(expected)} MB for this {dur(len * 1000)} lecture. With FFmpeg installed, LectureFlow records a high-quality master and then encodes the final MP4 to stay under {c.recording.limitMB} MB per hour. Without FFmpeg the live recording itself is capped.</p>}
          {c.recording.resolution === "2160p" && <p className="lf-note warn"><Info size={14} />Google Meet sends a presentation at 1080p at most, and the recording captures the meeting view at its size on screen. A 4K file is allowed but mostly holds enlarged pixels; at {c.recording.limitMB || "this"} MB per hour 1080p gives the sharpest real picture.</p>}
        </>}
      </>, false)}

      {section("G", "Screenshots", <>
        <div className="w-checks">{check("Take screenshots automatically", "screenshots.enabled")}</div>
        {c.screenshots.enabled && <><div className="w-params">
          {field("Interval", "screenshots.intervalSec", { options: [[60, "Every minute"], [120, "Every 2 minutes (default)"], [300, "Every 5 minutes"], [600, "Every 10 minutes"], ...(![60, 120, 300, 600].includes(c.screenshots.intervalSec) ? [[c.screenshots.intervalSec, "Every " + c.screenshots.intervalSec + " s"]] : [])], number: true })}
          {field("Custom interval (seconds)", "screenshots.intervalSec", { type: "number", min: 15, maxN: 3600 })}
          {field("Format", "screenshots.format", { options: [["png", "PNG (exact)"], ["jpeg", "JPEG (smaller)"]] })}
          {c.screenshots.format === "jpeg" && field("JPEG quality", "screenshots.quality", { type: "number", min: 40, maxN: 100 })}
        </div><div className="w-checks">{check("At the lecture start", "screenshots.atStart")}{check("At the lecture end", "screenshots.atEnd")}{check("After a reconnection", "screenshots.afterReconnect")}</div><p className="lf-muted">Manual screenshots are always available in Live Studio.</p></>}
      </>, false)}

      {section("H", "Attendance", <>
        <div className="w-checks">{check("Track attendance", "attendance.enabled")}{check("Official attendance from the Google Meet API", "attendance.api", "Needs a connected Google account (LectureFlow → Settings). Marked as verified.")}{check("Observe the People panel of the meeting", "attendance.observe", "Supplementary and marked as observed: it shows who was visible, not complete history.")}</div>
        <div className="w-params">{field("Attendance threshold (%)", "attendance.threshold", { type: "number", min: 1, maxN: 100 })}{field("Late joining grace (minutes)", "attendance.graceMin", { type: "number", min: 0, maxN: 240 })}{field("Early leaving threshold (minutes)", "attendance.earlyMin", { type: "number", min: 0, maxN: 240 })}</div>
        <div className="w-row"><button className="ctl" onClick={importRoster}><FileSpreadsheet />{f.roster?.length ? "Replace expected student list" : "Import expected student list"}</button>{f.roster?.length > 0 && <><span className="lf-muted">{f.roster.length} students</span><button className="ctl quiet" onClick={() => put("roster", [])}><Trash2 />Remove list</button></>}</div>
        {roster && <div className="lf-map"><b>Match the columns of {roster.file} ({roster.rows.length} rows)</b><div className="w-params">{FIELDS.map(([k, label]) => <label key={k} className="w-field"><span>{label}</span><select value={roster.mapping[k] || ""} onChange={(e) => setRoster({ ...roster, mapping: { ...roster.mapping, [k]: e.target.value } })}><option value="">Not in the file</option>{roster.columns.map((col) => <option key={col} value={col}>{col}</option>)}</select></label>)}</div><div className="w-row"><button className="ctl primary" disabled={!roster.mapping.name && !roster.mapping.studentId && !roster.mapping.email} onClick={applyRoster}>Use this list</button><button className="ctl quiet" onClick={() => setRoster(null)}>Cancel</button></div><p className="lf-muted">Students are matched by email (verified). A unique equal name is offered for review, never counted as verified. Students are marked absent only when official attendance is complete.</p></div>}
      </>, false)}

      {section("I", "Completion", <>
        <div className="w-params">
          {field("Stop the lecture", "completion.stopAt", { options: [["scheduled", "At the scheduled end time"], ["video", "After the video finishes"]] })}
          {field("When the video ends before the scheduled end", "completion.afterVideo", { options: [["closing", "Show the closing slide until the end"], ["wait", "Stay in the meeting until the end"], ["end", "End the lecture"]] })}
          {field("Opening slide (seconds)", "completion.openingSec", { type: "number", min: 0, maxN: 600, hint: "shows the prerecorded and recording notice" })}
          {field("Opening title", "presentation.openingTitle", { placeholder: f.name || "Lecture name" })}{field("Opening text", "presentation.openingText")}{field("Closing title", "presentation.closingTitle")}{field("Closing text", "presentation.closingText")}
        </div>
        <div className="w-checks">{check("Play videos one after another", "completion.autoNext")}{check("Show the closing slide", "completion.closingSlide")}{check("Leave the meeting automatically", "completion.leave")}{check("End the meeting for everyone (host only)", "completion.endForAll")}{check("Generate reports automatically", "completion.reports")}{check("Show the completion window", "completion.popup")}{check("Windows notification", "completion.notify")}{check("Show the notice badge in the presentation", "presentation.badge", "“Prerecorded lecture · This session is recorded · Attendance is collected”")}{check("Show the presentation window on this screen", "presentation.showWindow", "Most reliable. It may be moved behind other windows, but not closed or minimized.")}</div>
      </>, false)}

      {section("J", "Failure recovery", <div className="w-params">
        {field("Maximum retry attempts", "recovery.retries", { type: "number", min: 0, maxN: 10 })}
        {field("Retry interval (seconds)", "recovery.retryIntervalSec", { type: "number", min: 5, maxN: 600, hint: "doubles after each attempt" })}
        {field("If the application starts late", "recovery.missed", { options: [["join-late", "Join late, until the scheduled end"], ["skip", "Skip when later than the limit"]] })}
        {field("Late limit (minutes)", "recovery.lateLimitMin", { type: "number", min: 0, maxN: 240 })}
        {field("If recording fails", "recovery.recording", { options: [["restart", "Continue the lecture and report it"], ["continue", "Continue the lecture"]] })}
        <p className="lf-muted wide">Network interruptions are retried with growing pauses, a stalled video resumes from its last position, and the operator is notified when a step needs a person (sign-in, admission, presenting permission).</p>
      </div>, false)}
    </div>
  );
}
function DateList({ label, value = [], onChange }) {
  const [d, setD] = useState("");
  return (
    <div className="lf-dates"><span>{label}</span>
      <div className="w-row"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /><button className="ctl" disabled={!d || value.includes(d)} onClick={() => { onChange([...value, d].sort()); setD(""); }}><Plus />Add</button></div>
      {value.length > 0 && <div className="lf-chips">{value.map((x) => <span key={x}>{x}<button aria-label={"Remove " + x} onClick={() => onChange(value.filter((y) => y !== x))}><X size={12} /></button></span>)}</div>}
    </div>
  );
}
const ICON = { passed: [CheckCircle2, "ok"], warning: [CircleHelp, "warn"], failed: [CircleAlert, "bad"], manual: [Info, "warn"] };
export function Checklist({ list, close }) {
  const blocked = list.some((c) => c.critical);
  return (
    <section className="lf-checks" aria-label="Readiness check">
      <header><b>{blocked ? "The lecture cannot start until the failed checks are fixed" : list.some((c) => c.state !== "passed") ? "Ready, with points to review" : "Ready"}</b>{close && <button className="ctl quiet" onClick={close}><X />Close</button>}</header>
      <ul>{list.map((c) => { const [I, t] = ICON[c.state] || ICON.warning; return <li key={c.id} className={t}><I size={15} /><div><b>{c.name}</b><span>{c.detail}</span>{c.fix && c.state !== "passed" && <small>{c.fix}</small>}</div><em>{{ passed: "Passed", warning: "Warning", failed: "Failed", manual: "Manual action" }[c.state]}</em></li>; })}</ul>
    </section>
  );
}
