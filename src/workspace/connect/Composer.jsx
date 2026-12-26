import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bold, Check, Code, CornerUpLeft, FolderPlus, Italic, List, ListOrdered, Mic, Paperclip, Send, Smile, SquareCode, Strikethrough, Trash2, X } from "lucide-react";
import { Drop, Kind, Menu, useAction, useShell } from "../parts.jsx";
import { bytes, useWorkspace, ws } from "../ws.js";
import { Avatar } from "./kit.jsx";
const EMOJI = "😀 😃 😄 😁 😅 😂 🙂 😉 😊 😍 🤩 😎 🤔 😐 😕 😮 😢 😭 😤 😡 🙏 👍 👎 👌 ✌️ 👏 🙌 💪 🤝 👋 ✅ ❌ ❗ ❓ ⚠️ ⏳ ⏰ 📌 📎 📄 📁 📊 📈 📅 ✏️ 🔍 🔒 💡 🔔 📞 💻 🖨️ 🎓 🏢 🎉 🎂 🌟 🔥 ❤️ 💚".split(" ");
const TOOLS = [["Bold", Bold, "**", "**"], ["Italic", Italic, "_", "_"], ["Strikethrough", Strikethrough, "~~", "~~"], ["Inline code", Code, "`", "`"], ["Code block", SquareCode, "```\n", "\n```"], ["Bulleted list", List, "- ", "", true], ["Numbered list", ListOrdered, "1. ", "", true]];

/** Records only between a press on Record and a press on Stop. The microphone is released straight afterwards. */
function useRecorder(done) {
  const [s, set] = useState(null),
    r = useRef(null),
    { notify } = useShell();
  useEffect(() => { if (!s) return; const t = setInterval(() => set((x) => x && (x.paused ? x : { ...x, sec: x.sec + 1 })), 1000); return () => clearInterval(t); }, [!!s]);
  useEffect(() => { if (s?.sec >= 600) stop(true); }, [s?.sec]);
  const off = () => { r.current?.stream.getTracks().forEach((t) => t.stop()); r.current = null; };
  useEffect(() => off, []);
  const stop = (keep) => { const m = r.current; if (!m) return; m.onstop = () => { const n = Math.max(1, m.sec); off(); set(null); if (keep) new Blob(m.parts).arrayBuffer().then((b) => done(new Uint8Array(b), n)); }; m.sec = s.sec; m.stop(); };
  return {
    state: s,
    async start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true }),
          m = new window.MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 32000 });
        m.parts = [];
        m.ondataavailable = (e) => e.data.size && m.parts.push(e.data);
        m.start(1000);
        r.current = m;
        set({ sec: 0, paused: false });
      } catch (e) {
        notify(e.name === "NotFoundError" ? "No microphone was found." : "The microphone is not available. Check Windows microphone privacy settings.", { tone: "error" });
      }
    },
    pause() { const m = r.current; s.paused ? m.resume() : m.pause(); set({ ...s, paused: !s.paused }); },
    stop,
  };
}
export default function Composer({ conv, people, prefs, reply, clearReply, edit, clearEdit, version, clearVersion, api }) {
  const [, store] = useWorkspace(),
    { notify } = useShell(),
    [busy, act] = useAction(),
    box = useRef(null),
    [text, setText] = useState(conv.draft || ""),
    [files, setFiles] = useState([]),
    [nas, setNas] = useState(false),
    [mode, setMode] = useState("copy"),
    [emoji, showEmoji] = useState(false),
    [attach, showAttach] = useState(null),
    [hint, setHint] = useState(null),
    saved = useRef(conv.draft || ""),
    latest = useRef(text);
  latest.current = edit ? saved.current : text;
  const keep = () => { if (latest.current !== saved.current) { saved.current = latest.current; ws("connect.draft", { conv: conv.id, text: latest.current }).catch(() => {}); } };
  useEffect(() => { if (edit) return; const t = setTimeout(keep, 500); return () => clearTimeout(t); }, [text, edit]);
  useEffect(() => () => keep(), []);
  useEffect(() => { setText(edit ? edit.text : saved.current); box.current?.focus(); }, [edit?.id]);
  useEffect(() => { if (reply || version) box.current?.focus(); }, [reply?.id, version?.id]);
  useLayoutEffect(() => { const e = box.current; e.style.height = "0"; e.style.height = Math.min(220, Math.max(42, e.scrollHeight)) + "px"; }, [text]);
  useEffect(() => { files.length ? ws("connect.onNas", { paths: files.map((f) => f.path) }).then(setNas, () => {}) : (setNas(false), setMode("copy")); }, [files]);
  const add = (l) => { if (!l?.length) return; setFiles((old) => (version ? l.slice(0, 1) : [...old, ...l.filter((f) => !old.some((o) => o.path === f.path))].slice(0, 50))); box.current?.focus(); };
  const pick = (folder) => act("pick", async () => add(await ws("pick", { kind: "any", folder, multiple: !version })));
  const rec = useRecorder((data, sec) => act("voice", async () => { const f = await ws("connect.blob", { bytes: data, name: "Voice message (" + sec + " s)" }); setFiles((o) => [...o, { ...f, voice: true, url: URL.createObjectURL(new Blob([data], { type: "audio/webm" })) }]); }));
  if (api) api.current = { pick: () => pick(false), add, focus: () => box.current?.focus() };
  const matches = hint ? [{ id: "all", name: "everyone" }, ...people].filter((p) => p.name.toLowerCase().includes(hint.q.toLowerCase())).slice(0, 6) : [];
  const change = (e) => {
    const v = e.target.value,
      m = /(?:^|\s)@([^\s@]{0,30})$/.exec(v.slice(0, e.target.selectionStart));
    setText(v);
    setHint(m ? { q: m[1], at: e.target.selectionStart - m[1].length, i: 0 } : null);
  };
  const place = (v, a, b = a) => { setText(v); setTimeout(() => { box.current?.focus(); box.current?.setSelectionRange(a, b); }); };
  const mention = (p) => { const end = hint.at + hint.q.length; place(text.slice(0, hint.at) + p.name + " " + text.slice(end), hint.at + p.name.length + 1); setHint(null); };
  const wrap = ([, , a, b, line]) => {
    const { selectionStart: s, selectionEnd: e } = box.current,
      sel = text.slice(s, e);
    if (line) { const from = text.lastIndexOf("\n", s - 1) + 1, body = text.slice(from, e).split("\n").map((l, i) => (a === "1. " ? i + 1 + ". " : a) + l).join("\n"); return place(text.slice(0, from) + body + text.slice(e), from + body.length); }
    place(text.slice(0, s) + a + sel + b + text.slice(e), s + a.length, s + a.length + sel.length);
  };
  const ready = !!text.trim() || (!edit && files.length > 0);
  const send = () => {
    if (!ready || busy || rec.state) return;
    if (edit) return act("edit", async () => { await ws("connect.act", { id: edit.id, type: "edit", text }); clearEdit(); });
    if (version && files.length !== 1) return notify("Choose the new version of " + version.name + " first.");
    const low = text.toLowerCase(),
      m = { conv: conv.id, text, reply: reply?.id, mentions: [...(low.includes("@everyone") ? ["all"] : []), ...people.filter((p) => low.includes("@" + p.name.toLowerCase())).map((p) => p.id)], paths: files.map((f) => f.path), names: files.map((f) => f.name), mode, versionOf: version ? version.versionOf || version.id : undefined, voice: files.length === 1 && !!files[0].voice };
    act("send", async () => {
      const p = store.sendMessage(m);
      if (!files.length) await p; // Text is cleared only after the desktop has stored it.
      for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
      saved.current = "";
      setText("");
      setFiles([]);
      clearReply();
      clearVersion();
      setTimeout(() => box.current?.focus());
    });
  };
  const key = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (hint && matches.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return setHint({ ...hint, i: (hint.i + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length }); }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return mention(matches[Math.min(hint.i, matches.length - 1)]); }
      if (e.key === "Escape") { e.stopPropagation(); return setHint(null); }
    }
    if (e.key === "Enter" && !e.shiftKey && (prefs.enter || e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
    if (e.key === "Escape") { if (edit) clearEdit(); else if (reply) clearReply(); else if (version) clearVersion(); }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { const t = { b: 0, i: 1, e: 3 }[e.key.toLowerCase()]; if (t != null) { e.preventDefault(); wrap(TOOLS[t]); } }
  };
  const paste = (e) => {
    const img = [...e.clipboardData.items].find((i) => i.kind === "file" && /^image\/(png|jpeg)$/.test(i.type));
    if (!img || e.clipboardData.types.includes("text/plain")) return;
    e.preventDefault();
    const f = img.getAsFile();
    act("paste", async () => add([await ws("connect.blob", { bytes: new Uint8Array(await f.arrayBuffer()), name: "Screenshot " + new Date().toLocaleString("en-IN", { hour12: false }).replace(/[/:]/g, "-").replace(",", "") })]));
  };
  if (!conv.canPost) return <p className="c-closed">{conv.closed ? "This conversation is closed. You can still read it." : "Only administrators can post here."}</p>;
  return (
    <Drop onFiles={add} kind="any" className="c-composer" disabled={!!edit}>
      {(reply || edit || version) && <div className="c-context"><CornerUpLeft size={14} /><span><b>{edit ? "Editing your message" : version ? "New version of " + version.name : "Reply to " + reply.name}</b>{!version && <small>{(edit || reply).text || (reply?.files || []).map((f) => f.name).join(", ")}</small>}</span><button className="ctl quiet" aria-label={edit ? "Cancel editing" : version ? "Cancel new version" : "Cancel reply"} onClick={edit ? clearEdit : version ? clearVersion : clearReply}><X /></button></div>}
      {files.length > 0 && !edit && <ul className="c-tray">{files.map((f) => <li key={f.path} title={f.path}><Kind ext={f.ext} dir={f.folder} /><span>{f.name}<small>{f.folder ? "Folder, sent as one ZIP file" : bytes(f.size)}</small></span>{f.url && <audio src={f.url} controls />}<button className="ctl quiet" aria-label={"Remove " + f.name} onClick={() => { if (f.url) URL.revokeObjectURL(f.url); setFiles(files.filter((x) => x !== f)); }}><X /></button></li>)}
        {nas && <li className="c-nas"><label><input type="checkbox" checked={mode === "ref"} onChange={(e) => setMode(e.target.checked ? "ref" : "copy")} /><span>Link to NAS files<small>Shares the location instead of a copy. People need access to the source folder.</small></span></label></li>}</ul>}
      {hint && matches.length > 0 && <div className="c-hints" role="listbox" aria-label="Mention">{matches.map((p, i) => <button key={p.id} role="option" aria-selected={i === hint.i} onMouseDown={(e) => { e.preventDefault(); mention(p); }}><Avatar id={p.id} name={p.name} state={p.state} size={24} />{p.name}{p.id === "all" && <small>Notify all members</small>}</button>)}</div>}
      {rec.state ? <div className="c-rec" role="status"><i className={rec.state.paused ? "" : "live"} /><b>{rec.state.paused ? "Paused" : "Recording"}</b><span className="w-num">{Math.floor(rec.state.sec / 60)}:{String(rec.state.sec % 60).padStart(2, "0")}</span><button className="ctl" onClick={rec.pause}>{rec.state.paused ? "Continue" : "Pause"}</button><button className="ctl danger" onClick={() => rec.stop(false)}><Trash2 />Delete</button><button className="ctl primary" onClick={() => rec.stop(true)}><Check />Stop and review</button></div> : null}
      <textarea ref={box} hidden={!!rec.state} rows={1} maxLength={8000} aria-label={"Message to " + conv.name} placeholder={"Message " + conv.name} value={text} onChange={change} onKeyDown={key} onPaste={paste} onBlur={() => { setHint(null); keep(); }} />
      <div className="c-tools">
        {!edit && <><button className="ctl quiet" aria-label="Attach files" title="Attach files" disabled={busy === "pick"} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); version ? pick(false) : showAttach({ x: r.left, y: r.top - 90 }); }}><Paperclip /></button>
        <button className="ctl quiet" aria-label="Record a voice message" title="Record a voice message" disabled={!!rec.state || !!version} onClick={rec.start}><Mic /></button></>}
        <span className="w-pop"><button className="ctl quiet" aria-label="Emoji" title="Emoji" aria-expanded={emoji} onClick={() => showEmoji(!emoji)}><Smile /></button>{emoji && <><div className="w-shade" onClick={() => showEmoji(false)} /><div className="c-emoji" role="dialog" aria-label="Emoji" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); showEmoji(false); } }}>{EMOJI.map((x) => <button key={x} aria-label={x} onClick={() => { const s = box.current.selectionStart ?? text.length; place(text.slice(0, s) + x + text.slice(box.current.selectionEnd ?? s), s + x.length); showEmoji(false); }}>{x}</button>)}</div></>}</span>
        <span className="c-format">{TOOLS.map((t) => { const I = t[1]; return <button key={t[0]} className="ctl quiet" aria-label={t[0]} title={t[0]} onMouseDown={(e) => e.preventDefault()} onClick={() => wrap(t)}><I /></button>; })}</span>
        <small className="w-push w-muted">{prefs.enter ? "Enter sends, Shift+Enter adds a line" : "Ctrl+Enter sends"}</small>
        <button className="ctl primary" disabled={!ready || !!busy || !!rec.state} onClick={send}>{edit ? <><Check />Save</> : <><Send />Send</>}</button>
      </div>
      {attach && <Menu at={attach} close={() => showAttach(null)} items={[["Files", Paperclip, () => pick(false)], ["Folder", FolderPlus, () => pick(true)]]} />}
    </Drop>
  );
}
