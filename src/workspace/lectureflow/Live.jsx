import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Camera, CircleDot, Expand, FolderOpen, Globe, Loader2, LogIn, Minimize2, MonitorPlay, Pause, Play, RefreshCw, RotateCw, ShieldAlert, Square, Users, ZoomIn, ZoomOut, OctagonX, Mic, MicOff, Video, VideoOff, CircleStop } from "lucide-react";
import { useAction } from "../parts.jsx";
import { Volume2 } from "lucide-react";
import { ws } from "../ws.js";
import { clock, dur, mb, stamp, time, tone, words } from "./util.js";

const ZOOM_TEXT = { signin: "Sign in to Zoom", unsupported: "Zoom does not support this browser", denied: "Zoom refused entry", invalid: "Zoom rejected the invitation", offline: "Zoom cannot be reached" };
const MEET_TEXT = { closed: "The meeting browser is closed", loading: "Loading the meeting…", signin: "Sign in to Google in the meeting view", unsupported: "Google refused sign-in inside the application", prejoin: "Ready to join", waiting: "Waiting for the host to admit this account", incall: "In the meeting", denied: "Google Meet refused to let this account join", invalid: "The meeting code is not valid", ended: "The meeting has ended or was left", offline: "Google Meet cannot be reached", crashed: "The meeting page stopped", other: "Another page is open" };

/** The native meeting view follows this box. It steps aside while a menu or dialog of the application is open. */
export function MeetBox({ className = "" }) {
  const area = useRef(null);
  useEffect(() => {
    const e = area.current;
    let last = "", frame = 0;
    const measure = () => {
      frame = 0;
      const r = e.getBoundingClientRect();
      let top = r.top, bottom = r.bottom, left = r.left, right = r.right;
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowY)) continue;
        const c = p.getBoundingClientRect();
        top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); left = Math.max(left, c.left); right = Math.min(right, c.right);
      }
      top = Math.max(top, 0); left = Math.max(left, 0); bottom = Math.min(bottom, window.innerHeight); right = Math.min(right, window.innerWidth);
      const open = document.querySelector("dialog[open]");
      const rect = !window.llViewCovered && !open && bottom - top > 80 && right - left > 120 ? { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) } : null;
      const k = JSON.stringify(rect);
      if (k !== last) { last = k; ws("lectureflow.view", { rect }).catch(() => {}); }
    };
    const ask = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const seen = new ResizeObserver(ask);
    seen.observe(e);
    seen.observe(document.documentElement);
    window.addEventListener("resize", ask);
    window.addEventListener("ll:view-cover", ask);
    document.addEventListener("scroll", ask, true);
    const timer = setInterval(ask, 400);
    ws("lectureflow.view", { show: true }).catch(() => {});
    ask();
    return () => { seen.disconnect(); window.removeEventListener("resize", ask); window.removeEventListener("ll:view-cover", ask); document.removeEventListener("scroll", ask, true); clearInterval(timer); cancelAnimationFrame(frame); ws("lectureflow.view", { rect: null, show: false }).catch(() => {}); };
  }, []);
  return <div ref={area} className={"lf-meetbox " + className}><Loader2 className="spin" /><span>The meeting appears here</span></div>;
}

export default function Live({ s, go }) {
  const [busy, act] = useAction();
  const [now, setNow] = useState(Date.now());
  const [side, setSide] = useState(true), [consoleOpen, setConsole] = useState(true);
  const L = s.live, m = s.meet || { state: "closed" }, tz = s.settings.timezone;
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const ctl = (action) => act(action, () => ws("lectureflow.control", { action }));
  const nav = (n) => ws("lectureflow.view", { nav: n }).catch(() => {});
  const full = (v) => ws("lectureflow.view", { full: v }).catch(() => {});
  // Keyboard: Alt+S screenshot, Alt+P pause/resume, Alt+F full screen, Esc leaves full screen.
  useEffect(() => {
    const k = (e) => {
      if (!e.altKey && e.key !== "Escape") return;
      if (e.key === "Escape" && s.meetFull) { full(false); return; }
      const key = e.key.toLowerCase();
      if (L && key === "s") { e.preventDefault(); ctl("screenshot"); }
      if (L && key === "p") { e.preventDefault(); ctl(L.state === "PAUSED" ? "resume" : "pause"); }
      if (key === "f") { e.preventDefault(); full(!s.meetFull); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [L?.state, s.meetFull]);
  const zoomMeeting = s.zoomLecture || (!L && /^https:\/\/(?:[\w-]+\.)*zoom\.(us|com)\//i.test(m.url || ""));
  const left = L ? L.end - now : 0;
  const rec = L?.recording, pb = L?.playback;
  return (
    <div className={"lf-live" + (side ? "" : " no-side")}>
      <header className="lf-live-head">
        <div className="lf-live-title">
          <h2>{L ? L.name : "No lecture is running"}</h2>
          <div className="w-row">
            {(!L || s.zoomLecture) && !["incall", "waiting"].includes(m.state) && <button className="ctl" disabled={!!busy} onClick={() => act("zoom", () => ws("lectureflow.signIn", { provider: "zoom" }))}><LogIn />{zoomMeeting && m.state !== "signin" ? "Switch Zoom account" : "Sign in to Zoom"}</button>}
            {s.zoomLecture && !["incall", "waiting"].includes(m.state) && <button className="ctl" onClick={() => act("return", () => ws("lectureflow.browser", { show: true }))}>Return to meeting</button>}
            {L && <span className={"lf-badge " + tone(L.state)}>{words(L.state)}</span>}
            <span className={"lf-badge " + (m.state === "incall" ? "ok" : ["denied", "invalid", "unsupported", "offline", "crashed"].includes(m.state) ? "bad" : m.state === "closed" ? "" : "warn")}><Globe size={12} />{zoomMeeting ? (ZOOM_TEXT[m.state] || MEET_TEXT[m.state] || m.state) : (MEET_TEXT[m.state] || m.state)}</span>
            {m.state === "incall" && m.presenting && <span className="lf-badge ok"><MonitorPlay size={12} />Presenting</span>}
            {rec && <span className="lf-badge rec"><CircleDot size={12} />REC {clock(now - rec.started)}</span>}
          </div>
        </div>
        {L && <div className="lf-live-clock"><small>Ends {time(L.end, tz)}</small><b>{left > 0 ? clock(left) : "Ending"}</b><small>remaining</small></div>}
      </header>
      {L?.state === "AUTHENTICATION_REQUIRED" && <p className="lf-alert"><ShieldAlert size={16} />{s.zoomLecture ? "Sign in to Zoom below, then select Return to meeting." : "Sign in to the host Google account in the meeting view below. LectureFlow continues automatically after sign-in."}</p>}
      {L?.state === "WAITING_FOR_ADMISSION" && <p className="lf-alert"><ShieldAlert size={16} />Waiting for the meeting host to admit this account. Nothing is bypassed.</p>}
      {(L?.state === "PRESENTATION_PERMISSION_REQUIRED" || L?.state === "MANUAL_INTERVENTION_REQUIRED") && <p className="lf-alert"><ShieldAlert size={16} />Presenting did not start. Press <b>Present now</b> in the meeting view (LectureFlow answers with the lecture window), or ask the host to allow presenting, then choose <b>Restart presentation</b>.</p>}
      {zoomMeeting && m.state === "invalid" && <div className="lf-alert lf-alert-do"><p>{m.detail === "passcode" ? "Check the meeting passcode, not your account password." : "Zoom rejected this link" + (m.detail === "3001" ? " (3001)" : "") + ". Copy the full invitation from Zoom Meetings, including any ?pwd= value."}</p><button className="ctl" onClick={() => go("setups")}>Lecture Setups</button></div>}
      {m.state === "unsupported" && !zoomMeeting && <p className="lf-alert bad"><ShieldAlert size={16} />Google does not allow signing in inside this application for this account. See System Diagnostics and the known limitations. LectureFlow does not switch to another browser by itself.</p>}
      {m.state === "denied" && !zoomMeeting && <div className="lf-alert bad lf-alert-do"><p><ShieldAlert size={16} /><b>The meeting did not let this account join.</b> {s.signedIn ? "Ask the host to invite or admit the signed-in account, then try again." : "The meeting browser is not signed in. Sign in with an account the host invited."}</p><div className="w-row">{!s.signedIn && <button className="ctl primary" onClick={() => act("si", () => ws("lectureflow.signIn", { url: m.url }))}><LogIn />Sign in to Google</button>}<button className="ctl" onClick={() => nav("reload")}><RotateCw />Try again</button></div></div>}
      {(m.state === "signin" || (m.url || "").includes("accounts.google.")) && !L && !zoomMeeting && <p className="lf-alert"><LogIn size={16} />Sign in below with the Google account that hosts the lectures, or one the host invited. Google then returns to the meeting. LectureFlow never sees or stores the password.</p>}

      <div className="lf-live-grid">
        <section className="lf-stage">
          <div className="lf-browserbar">
            <button className="ctl quiet" title="Back" disabled={!m.canBack} onClick={() => nav("back")}><ArrowLeft /></button>
            <button className="ctl quiet" title="Forward" disabled={!m.canForward} onClick={() => nav("forward")}><ArrowRight /></button>
            <button className="ctl quiet" title="Reload" disabled={m.state === "closed"} onClick={() => nav("reload")}>{m.loading ? <Loader2 className="spin" /> : <RotateCw />}</button>
            <span className="lf-url" title="Meeting address">{m.url ? new URL(m.url).host + new URL(m.url).pathname : "Not open"}</span>
            <button className="ctl quiet" title="Zoom out" onClick={() => nav("zoomOut")}><ZoomOut /></button>
            <button className="ctl quiet" title="Reset zoom" onClick={() => nav("zoomReset")}>{Math.round((m.zoom || 1) * 100)}%</button>
            <button className="ctl quiet" title="Zoom in" onClick={() => nav("zoomIn")}><ZoomIn /></button>
            <button className="ctl quiet" title="Full screen (Alt+F, Esc to leave)" onClick={() => full(!s.meetFull)}>{s.meetFull ? <Minimize2 /> : <Expand />}</button>
            <button className="ctl quiet" title={side ? "Hide the side panel" : "Show the side panel"} onClick={() => setSide(!side)}><Users /></button>
          </div>
          {m.state === "closed" && !L ? (
            <div className="lf-empty-stage">
              <MonitorPlay size={30} />
              <b>Open the meeting browser</b>
              <p>Use Sign in to Zoom above, or open the meeting browser for Google Meet. The sign-in stays on this computer, in the LectureFlow browser only.</p>
              <div className="w-row"><button className="ctl primary" onClick={() => act("open", () => ws("lectureflow.browser", { show: true }))}><LogIn />Open meeting browser</button>{s.next[0] && <button className="ctl" onClick={() => go("setups")}>Lecture setups</button>}</div>
            </div>
          ) : <MeetBox />}
        </section>
        {side && <aside className="lf-side">
          <div className="lf-tile"><small>Participants</small><b>{m.count ?? (L?.observed?.length || "—")}</b><span>{m.count != null ? "shown by the meeting" : L?.observed?.length ? "observed in the People panel" : "not visible yet"}</span></div>
          {L?.observed?.length > 0 && <div className="lf-people"><small>Visible now</small><ul>{L.observed.slice(0, 60).map((n) => <li key={n}>{n}</li>)}</ul></div>}
          <div className="lf-tile"><small>Recording</small>{rec ? <><b>{clock(now - rec.started)}</b><span>{rec.width}×{rec.height} · {mb(rec.size)} · {rec.mime?.split(";")[0]}</span></> : <><b>—</b><span>{L ? "Not recording" : "Idle"}</span></>}</div>
          {L && <AudioPanel recording={!!rec} />}
          {s.encode != null && <div className="lf-tile"><small>Final encode</small><b>{Math.round(s.encode * 100)}%</b><span>to the size limit</span></div>}
          <div className="lf-tile"><small>Screenshots</small><b>{L?.shots.count ?? 0}{L?.shots.failed ? <em className="lf-bad"> ({L.shots.failed} failed)</em> : null}</b><span>{L?.shots.next > now ? "next in " + clock(L.shots.next - now) : "—"}</span></div>
          <div className="lf-tile"><small>Lecture video</small>{pb ? <><b>{clock(pb.time * 1000)} / {clock(pb.duration * 1000)}</b><span>Video {pb.index + 1} of {pb.count} · {pb.paused ? "paused" : pb.state}</span><progress max={pb.duration || 1} value={pb.time} /></> : <><b>—</b><span>Not playing</span></>}</div>
          {L && <div className="lf-tile"><small>Health</small><span>Reconnections: {L.flags.reconnects} · playback stalls: {L.flags.stalls}{L.flags.maxCount != null ? " · most participants: " + L.flags.maxCount : ""}</span><span>Presentation window: {L.presentationWindow ? "open" : "closed"}</span></div>}
        </aside>}
      </div>

      <div className="lf-controls" role="toolbar" aria-label="Lecture controls">
        <button className="ctl" disabled={!L || !!busy || !L.flags.played || L.state === "PAUSED"} onClick={() => ctl("pause")} title="Alt+P"><Pause />Pause</button>
        <button className="ctl" disabled={!L || !!busy || !L.flags.played || L.state !== "PAUSED"} onClick={() => ctl("resume")} title="Alt+P"><Play />Resume</button>
        <button className="ctl" disabled={!L || !!busy || !L.flags.connected} title={L && !L.flags.connected ? "Available after LectureFlow has joined the meeting" : undefined} onClick={() => ctl("restart")}><RefreshCw />Restart presentation</button>
        <button className="ctl" disabled={!L || !!busy} onClick={() => ctl("screenshot")} title="Alt+S"><Camera />Capture screenshot</button>
        <button className="ctl" disabled={!L || !!busy} onClick={() => ctl("attendance")}><Users />Refresh attendance</button>
        <button className="ctl" disabled={!L} onClick={() => ctl("show")}><MonitorPlay />Show presentation</button>
        {rec
          ? <button className="ctl danger" disabled={!!busy} onClick={() => ctl("recStop")} title="Stops only the recording; the lecture goes on"><CircleStop />Stop recording</button>
          : <button className="ctl" disabled={!L || !!busy || !L.flags.connected} onClick={() => ctl("recStart")} title={L && !L.flags.connected ? "Available after LectureFlow has joined the meeting" : "Start a new recording file"}><CircleDot />Start recording</button>}
        <span className="lf-sep" aria-hidden="true" />
        <button className="ctl" aria-pressed={!!L?.devices?.mic} disabled={!L || !!busy || !L.flags.connected} onClick={() => ctl("mic")} title="Microphone of the LectureFlow account">{L?.devices?.mic ? <><Mic />My microphone: on</> : <><MicOff />My microphone: off</>}</button>
        <button className="ctl" aria-pressed={!!L?.devices?.camera} disabled={!L || !!busy || !L.flags.connected} onClick={() => ctl("camera")} title="Camera of the LectureFlow account">{L?.devices?.camera ? <><Video />My camera: on</> : <><VideoOff />My camera: off</>}</button>
        <button className="ctl" disabled={!L || !!busy || !L.flags.connected} onClick={() => ctl("muteAll")} title="Needs host or co-host rights"><MicOff />Mute all participants</button>
        <button className="ctl" disabled={!L || !!busy || !L.flags.connected} onClick={() => ctl("camerasOff")} title="Needs host or co-host rights"><VideoOff />Participants' cameras off</button>
        <button className="ctl" disabled={!L?.folder} onClick={() => act("f", () => ws("lectureflow.open", { path: L.folder }))}><FolderOpen />Open recording folder</button>
        <span className="w-push" />
        <button className="ctl lf-end" disabled={!L || !!busy} onClick={() => ctl("stop")} title="Closing slide, recording saved, meeting left, reports made"><Square />End lecture</button>
        <button className="ctl lf-end lf-emergency" disabled={!L || !!busy} onClick={() => ctl("emergency")} title="Everything closes at once: presenting, recording, the meeting and its windows"><OctagonX />Emergency end</button>
      </div>

      <details className="lf-console" open={consoleOpen} onToggle={(e) => setConsole(e.currentTarget.open)}>
        <summary>Activity console {L ? "(" + L.events.length + ")" : ""}</summary>
        <ol>{(L?.events || []).slice().reverse().map((e, i) => <li key={i} className={e.status}><time>{stamp(e.at, tz)}</time><b>{e.service}</b><span>{e.event}{e.detail ? " – " + e.detail : ""}{e.recovery ? " → " + e.recovery : ""}</span></li>)}{!L && <li>Events appear here while a lecture runs. Only events that actually happened are listed.</li>}</ol>
      </details>
      {L && <p className="lf-muted">Started {L.actualStart ? stamp(L.actualStart, tz) : "—"} · session {L.id} · lecture length {dur(L.end - L.start)}</p>}
    </div>
  );
}

const SOURCES = [["meet", "Meeting sound", "Participants and the meeting"], ["lecture", "Lecture sound", "The lecture video"], ["mic", "My microphone", "Your voice, noise cancelled"]];
/** Sound of the recording while the lecture runs: a level meter and a volume per source, and microphone noise cancelling. */
function AudioPanel({ recording }) {
  const [a, setA] = useState(null), [err, setErr] = useState("");
  useEffect(() => {
    let stop = false;
    const read = () => ws("lectureflow.audio").then((x) => !stop && (setA(x), setErr("")), (e) => !stop && setErr(e.message));
    read();
    const t = setInterval(read, recording ? 250 : 2000);
    return () => { stop = true; clearInterval(t); };
  }, [recording]);
  const put = (o) => ws("lectureflow.audio", o).then(setA, (e) => setErr(e.message));
  if (!a) return null;
  const db = (v) => (v > 0 ? Math.max(0, Math.min(100, ((20 * Math.log10(v)) + 60) / 60 * 100)) : 0);
  return (
    <div className="lf-tile lf-audio"><small><Volume2 size={13} /> Audio</small>
      {!recording && <span className="lf-muted">Meters work while recording. Volumes set now are used when it starts.</span>}
      {SOURCES.filter(([k]) => k !== "mic" || a.mic).map(([k, name, hint]) => {
        const lv = a.levels?.[k], g = a.gains?.[k] ?? 1;
        return <div key={k} className="lf-src">
          <div className="lf-src-head"><b>{name}</b><span>{Math.round(g * 100)}%</span></div>
          <div className="lf-meter" role="meter" aria-label={name + " level"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(db(lv?.rms || 0))}><i style={{ width: db(lv?.rms || 0) + "%" }} /><em style={{ left: db(lv?.peak || 0) + "%" }} /></div>
          <input type="range" min="0" max="200" step="5" value={Math.round(g * 100)} aria-label={name + " volume"} title={hint} onChange={(e) => put({ source: k, gain: Number(e.target.value) / 100 })} />
          <div className="w-row"><button className="ctl quiet" onClick={() => put({ source: k, gain: g > 0 ? 0 : 1 })}>{g > 0 ? "Mute" : "Unmute"}</button></div>
        </div>;
      })}
      {a.mic && <label className="w-field"><span>Noise cancelling</span><select value={a.noise} onChange={(e) => put({ noise: e.target.value })}><option value="off">Off – every sound</option><option value="standard">Standard – voice, less noise</option><option value="strong">Strong – speaker voice only</option></select></label>}
      {!a.mic && <span className="lf-muted">Add your microphone in the setup (Recording) to record your voice with noise cancelling.</span>}
      {err && <span className="lf-bad">{err}</span>}
    </div>
  );
}
