import React, { useEffect, useMemo, useRef, useState } from "react";
import { Boxes, Captions, CircleHelp, Copy, Download, FileAudio, FileDown, FolderCog, FolderOpen, House, Keyboard, Mic, Pause, Play, Plus, Replace, RotateCcw, Save, Search, Sparkles, Square, Star, Trash2, Volume2, X } from "lucide-react";
import { AppJobs, Blank, Box, Files, Loading, Output, Page, Problem, Progress, Tabs, useAction, useShell } from "./parts.jsx";
import { AppIcon, Art } from "./art.jsx";
import { Choice } from "./Settings.jsx";
import { base, bytes, count, isActive, useLoad, useWorkspace, when, ws } from "./ws.js";
import { minutes, openMicrophone } from "../vox/sound.js";
import "./vox.css";
const TOOLS = [
  ["typing", "Voice typing", "Speak in any program. Your words appear where the cursor is.", "vox-typing", Keyboard],
  ["transcribe", "Transcribe", "Turn recordings, videos and meetings into text and subtitles.", "vox-transcribe", Captions],
  ["voice", "Voice generator", "Turn text or a document into natural speech.", "vox-voice", Volume2],
  ["clean", "Clean audio", "Remove noise and bring a voice to an even level.", "vox-clean", Sparkles],
  ["convert", "Convert audio", "Change the format or take the sound out of a video.", "vox-convert", Replace],
  ["models", "Models", "The free voice models on this computer.", "vox-models", Boxes],
];
const EXPORT = [["docx", "Word"], ["pdf", "PDF"], ["txt", "Text"], ["srt", "Subtitles, SRT"], ["vtt", "Subtitles, VTT"], ["ass", "Subtitles, ASS"], ["xlsx", "Excel"], ["csv", "CSV"], ["md", "Markdown"], ["json", "JSON"]];
const FORMAT = { mp3: "MP3", wav: "WAV", flac: "FLAC, lossless", ogg: "OGG (Opus)", m4a: "M4A (AAC)" };
const gb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB");
const keyText = (k) => k.replace("Control", "Ctrl").split("+").join(" + ");
const Field = ({ label, children, hint }) => <label className="w-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
const Check = ({ label, hint, ...p }) => <label className="w-check"><input type="checkbox" {...p} /><span>{label}{hint && <small>{hint}</small>}</span></label>;

/** Reads a file through the desktop, which checks the access, and gives a local address for the player. */
function useSound(args) {
  const [s, set] = useState({ url: "", error: "", loading: false }), key = JSON.stringify(args);
  useEffect(() => { set({ url: "", error: "", loading: false }); return () => set((x) => { if (x.url) URL.revokeObjectURL(x.url); return x; }); }, [key]);
  const live = useRef(key); live.current = key;
  async function load() {
    if (s.url || s.loading) return;
    set({ url: "", error: "", loading: true });
    try {
      const parts = []; let at = 0, r;
      do { r = await ws("vox.audio", { ...args, at }); parts.push(r.data); at += r.data.length; } while (at < r.size && r.data.length && live.current === key);
      if (live.current === key) set({ url: URL.createObjectURL(new Blob(parts, { type: r.type })), error: "", loading: false });
    } catch (e) { if (live.current === key) set({ url: "", error: e.message, loading: false }); }
  }
  return { ...s, load };
}
function Player({ args, label, audio, onTime }) {
  const s = useSound(args), own = useRef(null), ref = audio || own, first = useRef(false);
  useEffect(() => { if (s.url && first.current) ref.current?.play().catch(() => {}); }, [s.url]);
  if (s.error) return <Problem text={s.error} />;
  if (!s.url) return <button className="ctl vx-load" disabled={s.loading} onClick={() => { first.current = true; s.load(); }}><Play />{s.loading ? "Opening" : label || "Play recording"}</button>;
  return <audio ref={ref} controls src={s.url} aria-label={label || "Recording"} onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)} />;
}
function NeedModel({ s, id, text, go }) {
  const m = s.models.find((x) => x.id === id);
  return <div className="vx-need"><Art name="vox-get" width={150} /><div><h2>{m.name} is needed</h2><p>{text} Download {gb(m.size)} once. After that it works without internet and without cost.</p><button className="ctl primary" onClick={() => go("models")}><Boxes />Open Models</button></div></div>;
}
const Meter = ({ level }) => <span className="vx-meter" aria-hidden="true">{level.map((v, i) => <i key={i} style={{ transform: `scaleY(${Math.max(0.08, v)})` }} />)}</span>;

function Home({ s, go, open }) {
  const ready = s.listen || s.models.some((m) => m.installed);
  return <>
    <section className="vx-hero">
      <div><h1>Vox Studio</h1><p className="vx-tag">Speak. Create. Transform.</p><p>Everything runs on this computer. No recording and no text leaves it.</p>
        <div className="w-row">{ready ? <><button className="ctl primary" onClick={() => go("transcribe")}><Captions />Transcribe a file</button><button className="ctl" onClick={() => go("transcribe", { record: true })}><Mic />Record</button></> : <button className="ctl primary" onClick={() => go("models")}><Download />Get the voice models</button>}</div></div>
      <Art name="vox-hero" width={430} />
    </section>
    <ul className="vx-tools">{TOOLS.map(([id, t, d, art]) => <li key={id}><button onClick={() => go(id)}><AppIcon id={art} size={74} /><span><b>{t}</b><small>{d}</small></span></button></li>)}</ul>
    {s.transcripts.length > 0 && <Box title="Latest transcripts"><Transcripts list={s.transcripts.slice(0, 5)} open={open} /></Box>}
  </>;
}
const Transcripts = ({ list, open, current }) => <ul className="vx-list">{list.map((t) => <li key={t.id}><button aria-current={current === t.id || undefined} onClick={() => open(t.id)}><span><b>{t.name}</b><small>{t.status === "working" ? "Working on it" : t.start || "No speech was found"}</small></span><small>{minutes(t.seconds || 0)}<br />{t.status === "partial" ? "Not finished" : when(t.at)}</small></button></li>)}</ul>;

/* ---- Transcription ---- */
function Recorder({ s, act, busy, reload, opened, language }) {
  const [r, set] = useState(null), [agreed, agree] = useState(false), [level, setLevel] = useState(() => Array(48).fill(0)), [time, setTime] = useState(0), [parts, setParts] = useState([]), [paused, pause] = useState(false), [device, setDevice] = useState(s.settings.device), [devices, setDevices] = useState([]);
  const live = useRef(null), { notify, guard } = useShell(), box = useRef(null);
  useEffect(() => { const f = () => navigator.mediaDevices?.enumerateDevices().then((l) => setDevices(l.filter((d) => d.kind === "audioinput" && d.deviceId && !["default", "communications"].includes(d.deviceId)))); f(); navigator.mediaDevices?.addEventListener("devicechange", f); return () => navigator.mediaDevices?.removeEventListener("devicechange", f); }, [r]);
  useEffect(() => { const f = (e) => { if (live.current?.id === e.detail.id) setParts((p) => [...p, { ...e.detail.segment, delay: e.detail.delay }]); }; window.addEventListener("vox-live", f); return () => window.removeEventListener("vox-live", f); }, []);
  useEffect(() => { box.current?.scrollTo({ top: 1e9 }); }, [parts]);
  // Leaving the page would lose the microphone, so the recording is finished first.
  useEffect(() => { if (guard && r) { guard.current = () => { notify("Stop the recording first."); return false; }; return () => { guard.current = null; }; } }, [r]);
  useEffect(() => () => { const x = live.current; if (x) { live.current = null; x.mic?.stop().then(x.flush).then(() => ws("vox.rec.stop", { id: x.id })).catch(() => {}); } }, []);
  const start = () => act("rec", async () => {
    const x = { buffer: [], n: 0, chain: Promise.resolve(), paused: false, seconds: 0 };
    x.flush = () => { if (!x.n) return x.chain; const a = new Float32Array(x.n); let o = 0; for (const b of x.buffer) { a.set(b, o); o += b.length; } x.buffer = []; x.n = 0; return (x.chain = x.chain.then(() => ws("vox.rec.pcm", { id: x.id, pcm: new Uint8Array(a.buffer) })).catch((e) => { if (!x.bad) { x.bad = true; notify(e.message, { tone: "error" }); } })); };
    const mic = await openMicrophone({ device, onLevel: (v) => setLevel((l) => [...l.slice(1), x.paused ? 0 : v]), onLost: () => { notify("The microphone was disconnected. The recording is saved.", { tone: "error" }); stop(); }, onData: (d) => { if (x.paused || !x.id) return; x.buffer.push(d); x.n += d.length; x.seconds += d.length / 16000; setTime(x.seconds); if (x.n >= 16000) x.flush(); } });
    try { Object.assign(x, await ws("vox.rec.start", { agreed, live: !!s.listen, language })); } catch (e) { await mic.stop(); throw e; }
    x.mic = mic; live.current = x; setParts([]); setTime(0); pause(false); set({ id: x.id, live: x.live, name: mic.label });
  });
  const stop = (discard) => act("stop", async () => {
    const x = live.current; if (!x) return;
    x.paused = true;
    if (!discard) { x.paused = false; await x.mic.stop(); await x.flush(); }
    const d = await ws("vox.rec.stop", { id: x.id, discard: discard === true });
    if (discard && !d) { const still = await ws("vox.rec.pcm", { id: x.id, pcm: new Uint8Array(0) }).then(() => true, () => false); if (still) { x.paused = paused; return; } await x.mic.stop(); }
    live.current = null; set(null); setLevel(Array(48).fill(0)); reload();
    if (d) { notify(d.warning || "Recording saved", { action: "Show in folder", run: () => ws("reveal", { path: d.file }).catch(() => {}) }); if (d.transcript) opened(d.transcript); }
  });
  if (!r) return <Box title="Record" className="vx-record">
    <Field label="Microphone"><select value={device} onChange={(e) => { setDevice(e.target.value); act("", () => ws("vox.set", { device: e.target.value })); }}><option value="">Windows standard microphone</option>{devices.filter((d) => d.label).map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></Field>
    <Check checked={agreed} onChange={(e) => agree(e.target.checked)} label="Everybody who is recorded knows about it and agrees." />
    <button className="ctl primary" disabled={!agreed || !!busy} onClick={start}><Mic />Start recording</button>
    <p>{s.listen ? "Text appears after each pause in the speech." : "Without a speech to text model, only the sound is saved."}</p>
  </Box>;
  return <Box className="vx-rec" title={paused ? "Paused" : "Recording"} actions={<b className="vx-time" role="timer">{minutes(time)}</b>}>
    <Meter level={level} />
    {r.live && <div className="vx-live" ref={box} aria-live="polite" tabIndex={0} aria-label="Live text">{parts.length ? parts.map((p, i) => <p key={i}><time>{minutes(p.start)}</time>{p.text}</p>) : <p className="w-muted">Speak. The text follows after a pause.</p>}</div>}
    <div className="w-row"><button className="ctl primary" disabled={busy === "stop"} onClick={() => stop()}><Square />Stop and save</button><button className="ctl" onClick={() => { live.current.paused = !paused; pause(!paused); }}>{paused ? <Play /> : <Pause />}{paused ? "Continue" : "Pause"}</button><button className="ctl quiet" disabled={!!busy} onClick={() => stop(true)}><Trash2 />Delete</button></div>
    {r.live && parts.length > 0 && <p className="w-muted">The last part appeared {Math.max(0, parts.at(-1).delay || 0).toFixed(1)} s after it was spoken.</p>}
  </Box>;
}
function Segment({ x, i, names, on, seek, change, speakers }) {
  return <li className={(on ? "on " : "") + (x.mark ? "mark" : "")} id={"vx" + i}>
    <button className="vx-at" title="Play from here" onClick={() => seek(x.start)}>{minutes(x.start)}</button>
    <div>
      {(speakers || x.check || x.was) && <div className="vx-meta">
        {speakers && <select aria-label="Speaker" value={x.speaker ?? 0} onChange={(e) => change(i, { speaker: Number(e.target.value) })}>{names.map((n, k) => <option key={k} value={k}>{n}</option>)}</select>}
        {x.check && <em>Not clear. Listen again.</em>}
        {x.was && x.was !== x.text && <button className="ctl quiet" title={"As heard: " + x.was} onClick={() => change(i, { text: x.was })}><RotateCcw />As heard</button>}
      </div>}
      <textarea aria-label={"Text at " + minutes(x.start)} rows={1} value={x.text} onChange={(e) => change(i, { text: e.target.value })} />
    </div>
    <button className="ctl quiet" aria-pressed={!!x.mark} aria-label="Mark as important" title="Mark as important" onClick={() => change(i, { mark: !x.mark })}><Star /></button>
  </li>;
}
function Transcript({ id, removed, job }) {
  const { data, error, reload } = useLoad(() => ws("vox.get", { id }), [id, job?.status]), [d, set] = useState(null), [busy, act] = useAction(), { notify } = useShell(), [q, find] = useState(""), [to, put] = useState(""), [format, pick] = useState("docx"), [now, tick] = useState(-1), audio = useRef(null), timer = useRef(0), latest = useRef(null), [saved, setSaved] = useState(true), [shown, more] = useState(300);
  useEffect(() => { set(data); latest.current = data; setSaved(true); more(300); }, [data]);
  useEffect(() => { const f = (e) => { if (e.detail.id === id) set((x) => (x ? { ...x, segments: [...x.segments, e.detail.segment] } : x)); }; if (job && isActive(job)) window.addEventListener("vox-live", f); return () => window.removeEventListener("vox-live", f); }, [id, job?.status]);
  const store = async () => { clearTimeout(timer.current); timer.current = 0; const x = latest.current; if (!x) return; try { await ws("vox.save", { id, segments: x.segments.map(({ text, speaker, mark }) => ({ text, speaker, mark })), speakers: x.speakers, name: x.name || "Transcript" }); setSaved(true); } catch (e) { notify(e.message, { tone: "error" }); } };
  const edit = (next) => { set(next); latest.current = next; setSaved(false); clearTimeout(timer.current); timer.current = setTimeout(store, 900); };
  useEffect(() => () => { if (timer.current) store(); }, [id]);
  const at = useMemo(() => (d ? d.segments.findIndex((x) => now >= x.start && now < x.end) : -1), [now, d]);
  if (error) return <Problem text={error} retry={reload} />;
  if (!d) return <Loading />;
  const live = job && isActive(job), speakers = d.segments.some((x) => x.speaker != null), n = Math.max(0, ...d.segments.map((x) => x.speaker ?? 0)) + 1, names = Array.from({ length: Math.min(30, n + (speakers ? 1 : 0)) }, (_, i) => d.speakers[i] || "Speaker " + (i + 1)),
    seek = (t) => { const a = audio.current; if (a) { a.currentTime = t; a.play().catch(() => {}); } else notify("Select Play recording first."); },
    change = (i, p) => edit({ ...d, segments: d.segments.map((x, k) => (k === i ? { ...x, ...p, ...("text" in p ? { was: x.was ?? x.text, check: false } : {}) } : x)) }),
    hits = q.trim() ? d.segments.map((x, i) => i).filter((i) => d.segments[i].text.toLowerCase().includes(q.trim().toLowerCase())) : null,
    replace = () => { const old = d, r = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"); let c = 0; const next = { ...d, segments: d.segments.map((x) => { const t = x.text.replace(r, () => (c++, to)); return t === x.text ? x : { ...x, text: t, was: x.was ?? x.text }; }) }; edit(next); notify(count(c, "change") + " made", { action: "Undo", run: () => edit({ ...old }) }); };
  const list = (hits || d.segments.map((_, i) => i)).slice(0, shown);
  return <article className="w-box vx-doc" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === "e") { e.preventDefault(); act("x", async () => { await store(); await ws("vox.export", { id, format }); }); } if (e.ctrlKey && e.key.toLowerCase() === "s") { e.preventDefault(); store(); } if (e.key === " " && !/TEXTAREA|INPUT|SELECT|BUTTON|AUDIO/.test(e.target.tagName) && audio.current) { e.preventDefault(); audio.current.paused ? audio.current.play() : audio.current.pause(); } }}>
    <header><div><input className="vx-name" aria-label="Name of the transcript" value={d.name} disabled={live} maxLength={150} onChange={(e) => edit({ ...d, name: e.target.value })} /><small>{minutes(d.seconds)}, {d.model}, {when(d.at)}{!live && (saved ? ", saved" : ", saving")}</small></div>
      {!live && <div className="w-row"><select aria-label="File type" value={format} onChange={(e) => pick(e.target.value)}>{EXPORT.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><button className="ctl primary" disabled={!!busy || !d.segments.length} onClick={() => act("x", async () => { await store(); await ws("vox.export", { id, format }); })}><FileDown />Save</button><button className="ctl quiet" aria-label="Copy the text" title="Copy the text" onClick={() => act("c", async () => { await navigator.clipboard.writeText(d.segments.map((x) => x.text).join("\n")); notify("Text copied"); })}><Copy /></button><button className="ctl quiet" aria-label="Delete this transcript" title="Delete" onClick={() => act("d", async () => { clearTimeout(timer.current); timer.current = 0; if (await ws("vox.remove", { id })) removed(); })}><Trash2 /></button></div>}</header>
    {d.status === "partial" && !live && !d.working && <div className="w-problem"><span>This transcript is not finished. The text up to {minutes(d.reached || d.segments.at(-1)?.end || 0)} is here.</span><button className="ctl" disabled={!!busy} onClick={() => act("r", () => ws("vox.resume", { id }).then(reload))}><Play />Continue</button></div>}
    <Player args={{ id }} audio={audio} onTime={tick} />
    {speakers && !live && <details className="vx-speakers"><summary>Names of the speakers</summary><div className="w-params">{names.slice(0, n).map((x, i) => <Field key={i} label={"Speaker " + (i + 1)}><input maxLength={60} value={d.speakers[i] || ""} placeholder="Name" onChange={(e) => edit({ ...d, speakers: { ...d.speakers, [i]: e.target.value } })} /></Field>)}</div><p>The computer found the speakers by the sound of their voices. Check them.</p></details>}
    {d.segments.length > 0 && !live && <div className="w-row vx-find"><label><Search size={15} /><input aria-label="Search in the text" placeholder="Search" value={q} onChange={(e) => find(e.target.value)} /></label>{q.trim() && <><small>{count(hits.length, "part")}</small><input aria-label="Replace with" placeholder="Replace with" value={to} onChange={(e) => put(e.target.value)} /><button className="ctl" disabled={!hits.length} onClick={replace}>Replace all</button></>}</div>}
    {!d.segments.length && !live && <Blank art="vox-empty" title="No speech was found">The recording may be silent, or the voice may be too quiet. Try Clean audio first.</Blank>}
    <fieldset disabled={live} className="vx-lines"><ol>{list.map((i) => <Segment key={i} i={i} x={d.segments[i]} {...{ names, seek, change, speakers }} on={i === at} />)}</ol></fieldset>
    {(hits || d.segments).length > shown && <button className="ctl" onClick={() => more(shown + 500)}>Show more ({((hits || d.segments).length - shown).toLocaleString("en-IN")} left)</button>}
  </article>;
}
function Transcribe({ s, w, act, busy, reload, go, input }) {
  const [files, setFiles] = useState(input?.files || []), [shown, open] = useState(input?.id || ""), [language, setLanguage] = useState(s.settings.language), [speakers, setSpeakers] = useState("0"), [q, find] = useState(""), can = s.models.find((m) => m.id === "speakers").installed,
    jobs = w.jobs.filter((j) => j.app === "vox" && isActive(j) && /^(Transcribe|Continue)/.test(j.title)), job = jobs.find((j) => j.transcripts?.includes(shown)), [ids, setIds] = useState({});
  useEffect(() => { if (input?.id) open(input.id); }, [input?.id]);
  const mine = job || w.jobs.find((j) => ids[j.id]?.includes(shown)), start = () => act("run", async () => { const r = await ws("vox.transcribe", { files: files.map((f) => f.path), language, speakers: speakers === "auto" ? true : Number(speakers) || false }); setIds((x) => ({ ...x, [r.job]: r.ids })); open(r.ids[0]); setFiles([]); });
  const list = s.transcripts.filter((t) => !q || (t.name + " " + t.start).toLowerCase().includes(q.toLowerCase())), exists = s.transcripts.some((t) => t.id === shown);
  if (!s.listen) return <><NeedModel s={s} id="turbo" text="It turns speech into text in English, Hindi and Marathi." go={go} /><div className="vx-cols"><div className="vx-side"><Recorder {...{ s, act, busy, reload, language }} opened={open} /></div></div></>;
  return <div className="vx-cols">
    <div className={"vx-side" + (input?.record ? " rec" : "")}>
      <Box title="Files"><Files files={files} setFiles={setFiles} kind="media" hint="MP3, WAV, M4A, AAC, FLAC, OGG, OPUS, MP4, MKV, MOV or WEBM." />
        <div className="w-params"><Field label="Language" hint={["", "en", "hi", "mr"].includes(language) ? undefined : "Not tested by us. Check the result."}><select value={language} onChange={(e) => setLanguage(e.target.value)}>{Object.entries(s.languages).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
          <Field label="Speakers"><select value={speakers} disabled={!can} onChange={(e) => setSpeakers(e.target.value)}><option value="0">Do not separate</option><option value="auto">Find automatically</option>{[2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{n} speakers</option>)}</select></Field></div>
        {!can && <p>To separate speakers, download Speaker detection in <button className="vx-link" onClick={() => go("models")}>Models</button>.</p>}
        <button className="ctl primary" disabled={!files.length || !!busy} onClick={start}><Play />Transcribe</button></Box>
      <Recorder {...{ s, act, busy, reload, language }} opened={open} />
      {s.recovered.map((r) => <div className="w-problem" key={r.id}><span>A recording of {minutes(r.seconds)} was interrupted.</span><button className="ctl" onClick={() => act("rc", () => ws("vox.rec.recover", { id: r.id, keep: true }).then(reload))}><Save />Keep</button><button className="ctl quiet" aria-label="Delete the interrupted recording" onClick={() => act("rc", () => ws("vox.rec.recover", { id: r.id, keep: false }).then(reload))}><Trash2 /></button></div>)}
    </div>
    <div className="vx-main">
      {jobs.map((j) => <Box key={j.id} title={j.title} actions={<button className="ctl" onClick={() => act("x", () => ws("jobs.cancel", { id: j.id }))}><Square />Stop</button>}><Progress p={j.progress} live /></Box>)}
      {mine && !isActive(mine) && mine.status === "failed" && !exists && <Problem text={mine.error} />}
      {shown && (exists || mine) && !(mine && !exists) ? <Transcript key={shown} id={shown} job={mine} removed={() => { open(""); reload(); }} /> : mine && isActive(mine) ? <LiveText id={shown} /> : !s.transcripts.length && !jobs.length && <Blank art="vox-empty" title="No transcript yet">Add a recording or a video, then select Transcribe.</Blank>}
      {s.transcripts.length > 0 && <Box title="Transcripts" actions={s.transcripts.length > 6 && <label className="vx-search"><Search size={15} /><input aria-label="Search transcripts" placeholder="Search" value={q} onChange={(e) => find(e.target.value)} /></label>}><Transcripts list={list.slice(0, 100)} open={open} current={shown} /></Box>}
    </div>
  </div>;
}
function LiveText({ id }) {
  const [l, set] = useState([]);
  useEffect(() => { set([]); const f = (e) => e.detail.id === id && set((x) => [...x.slice(-60), e.detail.segment]); window.addEventListener("vox-live", f); return () => window.removeEventListener("vox-live", f); }, [id]);
  return l.length ? <Box title="Text so far"><div className="vx-live tall">{l.map((p, i) => <p key={i}><time>{minutes(p.start)}</time>{p.text}</p>)}</div></Box> : null;
}

/* ---- Voice typing ---- */
function Keys({ value, save, busy }) {
  const [on, listen] = useState(false);
  return <button className="ctl vx-keys" disabled={busy} aria-label="Shortcut" onBlur={() => listen(false)} onClick={() => listen(true)} onKeyDown={(e) => { if (!on || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return; if (e.key === "Tab") return; e.preventDefault(); e.stopPropagation(); if (e.key === "Escape") return listen(false); const k = e.code === "Space" ? "Space" : /^Key[A-Z]$/.test(e.code) ? e.code[3] : /^Digit\d$/.test(e.code) ? e.code[5] : /^F\d{1,2}$/.test(e.code) ? e.code : ""; if (!k) return; listen(false); save([e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", k].filter(Boolean).join("+")); }}><Keyboard />{on ? "Press the new keys" : keyText(value)}</button>;
}
function Pairs({ list, save, a, b, label }) {
  const [x, set] = useState({ heard: "", write: "" });
  return <div className="vx-pairs"><form className="w-row" onSubmit={(e) => { e.preventDefault(); if (x.heard.trim() && x.write.trim()) { save([...list.filter((w) => w.heard.toLowerCase() !== x.heard.trim().toLowerCase()), x]); set({ heard: "", write: "" }); } }}><input aria-label={a} placeholder={a} maxLength={80} value={x.heard} onChange={(e) => set({ ...x, heard: e.target.value })} /><input aria-label={b} placeholder={b} maxLength={200} value={x.write} onChange={(e) => set({ ...x, write: e.target.value })} /><button className="ctl" disabled={!x.heard.trim() || !x.write.trim()}><Plus />Add</button></form>
    {list.length > 0 && <ul aria-label={label}>{list.map((w) => <li key={w.heard}><span>{w.heard}</span><b>{w.write}</b><button className="ctl quiet" aria-label={"Remove " + w.heard} onClick={() => save(list.filter((y) => y !== w))}><X /></button></li>)}</ul>}</div>;
}
function Typing({ s, act, busy, reload, go }) {
  const f = s.settings, { notify } = useShell(), put = (p) => act("set", async () => { const r = await ws("vox.set", p); if (r.warning) notify(r.warning, { tone: "error" }); await reload(); }), h = useLoad(() => ws("vox.history"), [s]), [text, setText] = useState(f.instruction);
  if (!s.listen) return <NeedModel s={s} id="turbo" text="Voice typing turns your speech into text on this computer." go={go} />;
  return <div className="vx-cols">
    <div className="vx-side">
      <Box title="Voice typing" className="vx-switch" actions={<button role="switch" aria-checked={s.typing.on} aria-label="Voice typing" className="vx-toggle" disabled={!!busy} onClick={() => put({ typing: !s.typing.on })}><i /></button>}>
        <p>{s.typing.on ? "On. Put the cursor where you want the text, then press the keys and speak." : "Off. The microphone is not used."}</p>
        <Field label="Shortcut" hint="Press once to start and again to stop, or hold the keys while you speak."><Keys value={f.keys} busy={!!busy} save={(keys) => put({ keys })} /></Field>
        {s.typing.on && !s.typing.shortcut && <Problem text="Another program uses this shortcut. Choose another one, or use the microphone button." />}
        {!s.typing.windows && <p className="w-note">On this system, the text is copied. Typing into other programs works on Windows.</p>}
      </Box>
      <Box title="Writing">
        <Field label="Style"><select value={f.mode} onChange={(e) => put({ mode: e.target.value })}>{s.modes.map(([k, t, ai]) => <option key={k} value={k} disabled={ai && !s.ai}>{t}</option>)}</select></Field>
        {!s.ai && <p>The other styles rewrite your words with the free AI of AI Legal Agent. Download it there to use them.</p>}
        {f.mode === "custom" && <Field label="My instruction"><textarea rows={3} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== f.instruction && put({ instruction: text })} placeholder="For example: write it as a formal notice to students." /></Field>}
        <Field label="I speak"><select value={f.language} onChange={(e) => put({ language: e.target.value })}>{Object.entries(s.languages).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
        <Check checked={f.review} onChange={(e) => put({ review: e.target.checked })} label="Show the text before it is inserted" hint="Rewritten text is always shown first." />
        <Check checked={f.button} onChange={(e) => put({ button: e.target.checked })} label="Show the microphone button on the screen" />
        <Check checked={f.tray} onChange={(e) => put({ tray: e.target.checked })} label="Keep it available when I close the window" hint="The application then stays next to the Windows clock." />
        <Check checked={f.history} onChange={(e) => put({ history: e.target.checked })} label="Keep a history of the last 200 texts" hint="Stored encrypted, only for you." />
      </Box>
    </div>
    <div className="vx-main">
      <Box title="My words"><p>Names and terms that are written wrongly. The computer replaces them for you.</p><Pairs list={f.words} save={(words) => put({ words })} a="Heard as" b="Write as" label="My words" /></Box>
      <Box title="History" actions={h.data?.length > 0 && <button className="ctl quiet" onClick={() => act("hc", async () => { if (await ws("vox.history.clear")) h.reload(); })}><Trash2 />Clear</button>}>
        {h.data?.length ? <ul className="vx-history">{h.data.slice(0, 50).map((x) => <li key={x.id}><div><p>{x.text}</p>{x.raw !== x.text && <details><summary>As heard</summary><p>{x.raw}</p></details>}<small>{when(x.at)}</small></div><button className="ctl quiet" aria-label="Copy this text" title="Copy" onClick={() => act("c", async () => { await navigator.clipboard.writeText(x.text); notify("Text copied"); })}><Copy /></button></li>)}</ul> : <p className="w-muted">Texts that you speak appear here.</p>}
      </Box>
      <Box title="Good to know"><ul className="vx-notes"><li>Say “new line” or “new paragraph” to start one.</li><li>Press Esc to cancel. Nothing is inserted.</li><li>Text is never put into password fields or into programs with administrator rights.</li><li>The microphone works only while the red bar is visible, for at most five minutes.</li></ul></Box>
    </div>
  </div>;
}

/* ---- Voice generator ---- */
const SAMPLE = { en: "Good morning. This is how I sound. I can read your letters, notices and training material.", hi: "नमस्ते। मेरी आवाज़ ऐसी है। मैं आपके पत्र और सूचनाएँ पढ़ सकती हूँ।", mr: "नमस्कार. माझा आवाज असा आहे. मी तुमची पत्रे आणि सूचना वाचू शकते." };
function Voice({ s, act, busy, reload, go, formats }) {
  const [f, set] = useState(() => { try { return { text: "", language: "en", voice: 3, speed: 1, pause: 1, format: "mp3", ...JSON.parse(localStorage.getItem("lotlens.vox.voice")) }; } catch { return { text: "", language: "en", voice: 3, speed: 1, pause: 1, format: "mp3" }; } }), put = (k) => (v) => set((x) => ({ ...x, [k]: v?.target ? v.target.value : v })), [heard, hear] = useState(null), audio = useRef(null), stars = s.settings.stars, { notify } = useShell();
  useEffect(() => { try { localStorage.setItem("lotlens.vox.voice", JSON.stringify({ ...f, text: "" })); } catch { /* The choice is optional. */ } }, [f]);
  useEffect(() => { if (heard) audio.current?.play().catch(() => {}); return () => { if (heard) URL.revokeObjectURL(heard.url); }; }, [heard]);
  const list = s.voices.filter((v) => v[2] === (f.language === "en" ? "en" : "hi")).sort((a, b) => stars.includes(b[0]) - stars.includes(a[0])), voice = list.find((v) => v[0] === f.voice) || list[0],
    args = { language: f.language, voice: voice[0], speed: Number(f.speed), pause: Number(f.pause) },
    preview = (v, text) => act("p" + v, async () => { const r = await ws("vox.preview", { ...args, voice: v, text }); hear({ url: URL.createObjectURL(new Blob([r.wav], { type: "audio/wav" })), name: s.voices.find((x) => x[0] === v)[1], part: r.part, guessed: r.guessed }); });
  if (!s.models.find((m) => m.id === "kokoro").installed) return <NeedModel s={s} id="kokoro" text="It speaks English and Hindi with natural voices." go={go} />;
  return <div className="vx-cols wide">
    <div className="vx-main">
      <Box title="Text" actions={<button className="ctl" disabled={!!busy} onClick={() => act("doc", async () => { const [x] = await ws("pick", { kind: "script", multiple: false }); if (!x) return; const r = await ws("vox.document", { path: x.path }); if (!r.text.trim()) return notify("This document has no text.", { tone: "error" }); set((o) => ({ ...o, text: r.text, name: x.name.replace(/\.[^.]+$/, "") })); })}><FolderOpen />{busy === "doc" ? "Reading" : "Open a document"}</button>}>
        <textarea className="vx-script" aria-label="Text to speak" rows={11} maxLength={300000} value={f.text} onChange={put("text")} placeholder={"Write or paste your text here.\n\n" + SAMPLE[f.language]} />
        <div className="w-row"><button className="ctl" disabled={!f.text.trim() || !!busy} onClick={() => preview(voice[0], f.text)}><Play />{busy === "p" + voice[0] ? "Speaking" : "Listen to the beginning"}</button><button className="ctl primary" disabled={!f.text.trim() || !!busy} onClick={() => act("go", () => ws("vox.speak", { ...args, text: f.text, format: f.format, name: f.name }))}><FileAudio />Create {f.format.toUpperCase()}</button><small className="w-push w-muted">{f.text.length.toLocaleString("en-IN")} characters</small></div>
        {heard && <div className="vx-heard"><audio ref={audio} controls src={heard.url} aria-label="Preview" /><small>{heard.name}{heard.part ? ", the beginning only" : ""}</small>{heard.guessed.length > 0 && <p>Not in the dictionary, so check the sound: <b>{heard.guessed.join(", ")}</b></p>}</div>}
      </Box>
      <Output /><AppJobs app="vox" title="Work" limit={4} />
    </div>
    <div className="vx-side">
      <Box title="Voice"><Choice label="Language" value={f.language} onChange={(v) => set((x) => ({ ...x, language: v, voice: v === "en" ? 3 : 31 }))} items={[["en", "English"], ["hi", "Hindi"], ["mr", "Marathi"]]} />
        {f.language === "mr" && <p className="w-note">There is no free Marathi voice for company use yet. A Hindi voice reads the Marathi text, so the accent is not native.</p>}
        <ul className="vx-voices" role="radiogroup" aria-label="Voice">{list.map((v) => <li key={v[0]} className={v[0] === voice[0] ? "on" : ""}><button role="radio" aria-checked={v[0] === voice[0]} onClick={() => put("voice")(v[0])}><i data-g={v[3]} data-n={v[0] % 4}>{v[1][0]}</i><span><b>{v[1]}</b><small>{v[3] === "f" ? "Female" : "Male"}, {v[4]}</small></span></button><button className="ctl quiet" aria-label={"Listen to " + v[1]} title="Listen" disabled={!!busy} onClick={() => preview(v[0], SAMPLE[f.language])}><Play /></button><button className="ctl quiet" aria-label={"Favourite " + v[1]} aria-pressed={stars.includes(v[0])} title="Favourite" onClick={() => act("st", async () => { await ws("vox.set", { stars: stars.includes(v[0]) ? stars.filter((x) => x !== v[0]) : [...stars, v[0]] }); await reload(); })}><Star /></button></li>)}</ul></Box>
      <Box title="How it sounds">
        <Field label={"Speed, " + Number(f.speed).toFixed(2)}><input type="range" min={0.6} max={1.6} step={0.05} value={f.speed} onChange={put("speed")} /></Field>
        <Field label={"Pauses, " + Number(f.pause).toFixed(1)}><input type="range" min={0} max={3} step={0.1} value={f.pause} onChange={put("pause")} /></Field>
        <Field label="File type"><select value={f.format} onChange={put("format")}>{formats.map((x) => <option key={x} value={x}>{FORMAT[x]}</option>)}</select></Field></Box>
      <Box title="Pronunciation"><p>Write a word the way it should sound.</p><Pairs list={s.settings.sounds} save={(sounds) => act("sn", async () => { await ws("vox.set", { sounds }); await reload(); })} a="Word" b="Say as" label="Pronunciation" /></Box>
      <p className="w-muted">Every file is marked as a computer voice in its name and its details.</p>
    </div>
  </div>;
}

/* ---- Clean and convert ---- */
function Compare({ jobs, title }) {
  const j = jobs.find((x) => x.app === "vox" && x.status === "done" && x.title.startsWith(title)), { data } = useLoad(async () => (j ? ws("jobs.get", { id: j.id }) : null), [j?.id]), r = data?.result?.items;
  if (!r?.length) return null;
  return <Box title="Result"><ul className="vx-results">{r.slice(0, 20).map((x) => <li key={x.out}><b>{base(x.out)}</b><small>{bytes(x.before)} before, {bytes(x.after)} after</small><Player args={{ path: x.out }} label="Play the new file" /></li>)}</ul></Box>;
}
function Change({ s, w, act, busy, go, formats, clean, input }) {
  const [files, setFiles] = useState(input?.files || []), [f, set] = useState({ format: clean ? "wav" : "mp3", kbps: 128, rate: 0, mono: false, strength: 100, level: true }), put = (k) => (v) => set((x) => ({ ...x, [k]: v })), lossy = ["mp3", "ogg", "m4a"].includes(f.format);
  if (clean && !s.models.find((m) => m.id === "denoise").installed) return <NeedModel s={s} id="denoise" text="It removes fans, traffic and other background noise from speech." go={go} />;
  const run = () => act("go", async () => { await ws(clean ? "vox.clean" : "vox.convert", { files: files.map((x) => x.path), format: f.format, kbps: Number(f.kbps), rate: Number(f.rate) || undefined, mono: f.mono, ...(clean ? { strength: Number(f.strength), level: f.level } : {}) }); setFiles([]); });
  return <div className="vx-cols wide">
    <div className="vx-main"><Box title="Files"><Files files={files} setFiles={setFiles} kind="media" hint={clean ? "Recordings of speech. Music is not suitable, because it is removed as noise." : "Sound files, or videos to take the sound out of."} /></Box><AppJobs app="vox" title="Work" limit={4} /><Compare jobs={w.jobs} title={clean ? "Clean" : "Convert"} /></div>
    <div className="vx-side"><Box title={clean ? "Cleaning" : "New file"}>
      {clean && <><Field label={"Strength, " + f.strength + "%"} hint="Less than 100% keeps a part of the original sound."><input type="range" min={10} max={100} step={5} value={f.strength} onChange={(e) => put("strength")(e.target.value)} /></Field><Check checked={f.level} onChange={(e) => put("level")(e.target.checked)} label="Bring the voice to an even level" /></>}
      <Field label="File type"><select value={f.format} onChange={(e) => put("format")(e.target.value)}>{formats.map((x) => <option key={x} value={x}>{FORMAT[x]}</option>)}</select></Field>
      {lossy ? <Field label="Quality" hint="A smaller number gives a smaller file and less quality. This cannot be undone in the new file."><select value={f.kbps} onChange={(e) => put("kbps")(e.target.value)}>{[["64", "64 kbit/s, speech"], ["96", "96 kbit/s"], ["128", "128 kbit/s, standard"], ["192", "192 kbit/s"], ["256", "256 kbit/s, music"], ["320", "320 kbit/s"]].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field> : <p>{f.format === "flac" ? "Lossless: smaller than WAV without losing sound." : "Lossless and large."}</p>}
      {!clean && <><Field label="Sample rate"><select value={f.rate} onChange={(e) => put("rate")(e.target.value)}><option value={0}>Same as the original</option><option value={48000}>48,000 Hz</option><option value={44100}>44,100 Hz</option>{f.format !== "ogg" && <option value={22050}>22,050 Hz</option>}<option value={16000}>16,000 Hz, speech</option></select></Field><Check checked={f.mono} onChange={(e) => put("mono")(e.target.checked)} label="Stereo to mono" /></>}
      <Output /><button className="ctl primary" disabled={!files.length || !!busy} onClick={run}><Play />{clean ? "Clean" : "Convert"}</button><p>Your original files are never changed.</p>
    </Box></div>
  </div>;
}

/* ---- Models ---- */
function Models({ s, w, act, busy, reload }) {
  const listen = s.models.filter((m) => m.kind === "listen" && m.installed), rec = s.memory >= 12 ? "turbo" : "base";
  return <div className="vx-models">
    <Box title="Storage" actions={<button className="ctl" disabled={!!busy} onClick={() => act("f", () => ws("vox.folder"))}><FolderCog />Change folder</button>}><p><b>{s.folder}</b></p><p>{gb(s.free)} free. This computer has {s.memory} GB memory{s.cpus ? " and the processor " + s.cpus : ""}. The models work on the processor; a graphics card is not needed.</p>
      {listen.length > 1 && <Field label="Use for speech to text"><select value={s.listen} onChange={(e) => act("l", async () => { await ws("vox.set", { listen: e.target.value }); await reload(); })}>{listen.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>}</Box>
    <ul className="vx-cards">{s.models.map((m) => { const j = w.jobs.find((x) => x.app === "vox" && x.title === "Download " + m.name), live = j && isActive(j);
      return <li key={m.id} className={m.installed ? "in" : ""}><header><h2>{m.name}</h2>{m.installed ? <em>Installed</em> : m.id === rec && <em className="tip">Suited to this computer</em>}</header><p>{m.for}</p>
        <dl><div><dt>Languages</dt><dd>{m.languages}</dd></div><div><dt>Download</dt><dd>{gb(m.size)}</dd></div><div><dt>{m.installed ? "On disk" : "Memory"}</dt><dd>{m.installed ? gb(m.disk) : "about " + m.memory + " GB"}</dd></div><div><dt>License</dt><dd>{m.license}, {m.by}. Company use is allowed.</dd></div></dl>
        {live ? <><Progress p={j.progress} live /><button className="ctl" onClick={() => act("x", () => ws("jobs.cancel", { id: j.id }))}><Pause />Pause</button></> : m.installed ? <button className="ctl quiet" disabled={!!busy} onClick={() => act("d", () => ws("vox.forget", { id: m.id }).then(reload))}><Trash2 />Delete</button>
          : <>{j?.status === "failed" && <Problem text={j.error} />}{m.broken && <p className="w-note">A file is missing or damaged. Download it again to repair it.</p>}<button className="ctl primary" disabled={!!busy} onClick={() => act("dl", () => ws("vox.download", { id: m.id }))}><Download />{m.kept ? "Continue, " + gb(m.size - m.kept) + " left" : m.broken ? "Repair" : "Download"}</button></>}</li>; })}</ul>
    <p className="w-muted"><CircleHelp size={14} /> Models come from sherpa-onnx on GitHub and OpenVoice V2 ONNX on Hugging Face. Only downloads need the internet. Every file is checked before it is used.</p>
  </div>;
}

export default function Vox({ input, light }) {
  const [w] = useWorkspace(), ended = w.jobs.filter((j) => j.app === "vox" && !isActive(j)).length, r = useLoad(() => ws("vox.state", { light: !!light }), [w.vox, ended, light]), [s, keep] = useState(null), [tab, show] = useState(input?.tab || "home"), [extra, give] = useState(input || null), [busy, act] = useAction(), [formats, setFormats] = useState(["mp3", "wav"]), { guard } = useShell();
  useEffect(() => { if (r.data) keep(r.data); }, [r.data]);
  useEffect(() => { if (input?.tab) { show(input.tab); give(input); } }, [input]);
  useEffect(() => { ws("vox.formats").then(setFormats, () => {}); }, []);
  const go = (t, x = null) => { if (t !== tab && guard?.current && guard.current() === false) return; show(t); give(x); };
  useEffect(() => { const f = (e) => { if (!e.ctrlKey || !e.shiftKey) return; const t = { KeyT: "transcribe", KeyR: "transcribe", KeyV: "voice" }[e.code]; if (t) { e.preventDefault(); go(t); } }; window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); });
  if (!s) return <Page title="Vox Studio" art="vox">{r.error ? <Problem text={r.error} retry={r.reload} /> : <Loading />}</Page>;
  const p = { s, w, act, busy, reload: async () => r.reload(), go, formats, input: extra }, tool = TOOLS.find((t) => t[0] === tab), open = (id) => go("transcribe", { id });
  return <div className="vx">
    <Tabs label="Vox Studio" value={tab} onChange={go} items={[["home", "Start", House], ...TOOLS.map(([id, t, , , I]) => [id, t, I])]} />
    {tab === "home" ? <div className="w-page"><Home s={s} go={go} open={open} /></div> : <Page key={tab} title={tool[1]} desc={tool[2]} art={tool[3]}>{r.error && <Problem text={r.error} retry={r.reload} />}
      {tab === "typing" ? <Typing {...p} /> : tab === "transcribe" ? <Transcribe {...p} /> : tab === "voice" ? <Voice {...p} /> : tab === "models" ? <Models {...p} /> : <Change key={tab} {...p} clean={tab === "clean"} />}</Page>}
  </div>;
}
