// The voice typing bar. It shows what the desktop reports, and it owns the microphone while a text is spoken.
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CircleAlert, Check, ClipboardCopy, CornerDownLeft, Loader2, Mic, RotateCcw, Settings2, Square, Undo2, X } from "lucide-react";
import "@fontsource-variable/inter";
import "./bar.css";
import { minutes, openMicrophone } from "./sound.js";
const io = window.voxio.io, press = (p, more) => io({ press: p, ...more }).catch(() => {});
function Bar() {
  const [s, set] = useState({ state: "idle", modes: [] }), [level, setLevel] = useState(() => Array(30).fill(0)), [time, tick] = useState(0), [text, edit] = useState(""), mic = useRef(null), run = useRef(0), box = useRef(null);
  useEffect(() => {
    const close = () => { const m = mic.current; mic.current = null; return m?.stop(); };
    async function record(m) {
      const id = ++run.current; setLevel(Array(30).fill(0));
      try {
        const x = await openMicrophone({ device: m.device, onLevel: (v) => setLevel((l) => [...l.slice(1), v]), onData: (d) => { if (run.current === id) io({ pcm: new Uint8Array(d.buffer) }).catch(() => {}); }, onLost: () => run.current === id && io({ failed: "The microphone was disconnected. Connect it, then try again." }) });
        if (run.current !== id) return x.stop();
        mic.current = x;
        if (stopAsked.current) { stopAsked.current = false; await close(); io({ heard: true }).catch(() => {}); }
      } catch (e) { if (run.current === id) io({ failed: e.message }).catch(() => {}); }
    }
    window.voxio.on(async (m) => {
      if (m.microphone === "stop") { if (!mic.current) { stopAsked.current = true; return; } await close(); run.current++; io({ heard: true }).catch(() => {}); return; }
      if (!m.state) return;
      set(m); if (m.state === "review") edit(m.text);
      if (m.state === "listening") { stopAsked.current = false; record(m); } else if (m.state !== "working") { run.current++; close(); }
    });
    io({ ready: true }).catch(() => {});
  }, []);
  const stopAsked = useRef(false);
  useEffect(() => { if (s.state !== "listening") return; const f = () => tick((Date.now() - s.at) / 1000), t = setInterval(f, 250); f(); return () => clearInterval(t); }, [s]);
  useEffect(() => { if (s.state === "review") box.current?.focus(); }, [s]);
  const modes = <select aria-label="Style" value={s.used || s.mode} onChange={(e) => press("again", { mode: e.target.value })}>{s.modes.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>;
  return <div className={"bar " + s.state + (s.light ? " light" : "")}>
    {s.state === "idle" ? <button className="mic" title={"Voice typing, " + (s.keys || "").replace("Control", "Ctrl")} aria-label="Start voice typing" onClick={() => press("start")}><Mic size={22} /></button>
      : s.state === "listening" ? <><i className="dot" /><time>{minutes(time)}</time><span className="wave" aria-hidden="true">{level.map((v, i) => <i key={i} style={{ transform: `scaleY(${Math.max(0.1, v)})` }} />)}</span><small>{s.modes.find((m) => m[0] === s.mode)?.[1]}<br />{{ "": "Any language", en: "English", hi: "Hindi", mr: "Marathi" }[s.language] || s.language}</small><button className="stop" aria-label="Stop and write" title="Stop and write" onClick={() => press("stop")}><Square size={15} /></button><button aria-label="Cancel" title="Cancel, Esc" onClick={() => press("cancel")}><X size={18} /></button></>
      : s.state === "working" ? <><Loader2 className="spin" size={19} /><p role="status">{s.text}</p><button aria-label="Cancel" title="Cancel, Esc" onClick={() => press("cancel")}><X size={18} /></button></>
      : s.state === "done" ? <><Check size={19} className="good" /><p role="status">{s.text}</p>{s.undo && <button className="text" onClick={() => press("undo")}><Undo2 size={15} />Undo</button>}<button aria-label="Close" onClick={() => press("close")}><X size={18} /></button></>
      : s.state === "problem" ? <><CircleAlert size={20} className="bad" /><div className="say"><p role="alert">{s.text}</p><div className="row">{/Models|model/.test(s.text) && <button className="text" onClick={() => press("open")}><Settings2 size={15} />Open Vox Studio</button>}{s.mic && <button className="text" onClick={() => press("windows")}><Settings2 size={15} />Windows Settings</button>}<button className="text" onClick={() => press("start")}><RotateCcw size={15} />Try again</button></div></div><button aria-label="Close" onClick={() => press("close")}><X size={18} /></button></>
      : <><header>{modes}<button aria-label="Close" title="Close, Esc" onClick={() => press("close")}><X size={18} /></button></header>
          <textarea ref={box} aria-label="Your text" value={text} onChange={(e) => edit(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") press("close"); if (e.key === "Enter" && e.ctrlKey) press(s.insert ? "insert" : "copy", { text }); }} />
          {(s.failed || s.lost?.length > 0 || s.added?.length > 0 || s.check) && <p className="warn" role="alert">{s.failed || (s.lost?.length ? "Missing from your words: " + s.lost.join(", ") + ". " : "") + (s.added?.length ? "Not in your words: " + s.added.join(", ") + ". " : "") + (s.check ? "A part was not clear. Read the text." : "")}</p>}
          <details><summary>As heard</summary><p>{s.raw}</p></details>
          <div className="row">{s.insert && <button className="main" onClick={() => press("insert", { text })}><CornerDownLeft size={15} />Insert</button>}<button className={s.insert ? "text" : "main"} onClick={() => press("copy", { text })}><ClipboardCopy size={15} />Copy</button><button className="text" onClick={() => press("start")}><Mic size={15} />Speak again</button></div></>}
  </div>;
}
createRoot(document.getElementById("root")).render(<Bar />);
