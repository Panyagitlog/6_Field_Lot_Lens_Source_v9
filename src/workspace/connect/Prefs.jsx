import React, { useState } from "react";
import { Keyboard, RotateCcw } from "lucide-react";
import { Box, useAction, useShell } from "../parts.jsx";
import { Choice } from "../Settings.jsx";
import { useWorkspace, ws } from "../ws.js";
import { PRESENCE } from "./kit.jsx";
import { bindings, combo, conflict, KEYS } from "./keys.js";
export default function Prefs({ prefs, setPrefs }) {
  const [w, store] = useWorkspace(),
    s = w.connect,
    [, act] = useAction(),
    { notify } = useShell(),
    [rec, record] = useState(""),
    keys = bindings(prefs.keys),
    tell = (k) => (e) => { const v = e.target.checked; act(k, async () => { await ws("connect.notify", { [k]: v }); store.refresh(); }); };
  const press = (e, id) => {
    if (e.key === "Tab" || e.key === "Escape") return record("");
    e.preventDefault();
    e.stopPropagation();
    const v = combo(e);
    if (!v) return;
    const no = conflict(id, v, prefs.keys);
    if (no) return notify(no, { tone: "error" });
    setPrefs({ keys: { ...prefs.keys, [id]: v } });
    record("");
  };
  const row = (title, note, control) => <label className="w-setting"><span><b>{title}</b><small>{note}</small></span>{control}</label>;
  return (
    <div className="c-page c-prefs">
      <Box title="You">
        <div className="w-setting"><span><b>Status</b><small>Colleagues see this while DataHub Connect is running. Do not disturb also stops notifications.</small></span><Choice label="Status" value={s.me.status} onChange={(v) => act("s", async () => { await ws("connect.status", { status: v }); store.refresh(); })} items={["available", "busy", "away", "dnd"].map((k) => [k, PRESENCE[k]])} /></div>
      </Box>
      <Box title="Notifications">
        {row("Windows notifications", "Shown when this window is not in front.", <input type="checkbox" checked={s.notify.desktop} onChange={tell("desktop")} />)}
        {row("Show message text", "Off keeps the text private when others can see your screen.", <input type="checkbox" checked={s.notify.preview} onChange={tell("preview")} />)}
        {row("Sound", "A short sound for new messages.", <input type="checkbox" checked={s.notify.sound} onChange={tell("sound")} />)}
      </Box>
      <Box title="Writing"><div className="w-setting"><span><b>Send with</b><small>Shift+Enter always adds a line.</small></span><Choice label="Send with" value={prefs.enter ? "enter" : "ctrl"} onChange={(v) => setPrefs({ enter: v === "enter" })} items={[["enter", "Enter"], ["ctrl", "Ctrl+Enter"]]} /></div></Box>
      <Box title="Keyboard shortcuts" actions={Object.keys(prefs.keys).length > 0 && <button className="ctl quiet" onClick={() => setPrefs({ keys: {} })}><RotateCcw />Use defaults</button>}>
        {Object.entries(KEYS).map(([id, [t]]) => <div key={id} className="w-setting"><span><b>{t}</b></span><button className="ctl" aria-label={"Change shortcut for " + t} onClick={() => record(id)} onKeyDown={(e) => rec === id && press(e, id)} onBlur={() => rec === id && record("")}>{rec === id ? <><Keyboard />Press the new keys</> : <kbd>{keys[id]}</kbd>}</button></div>)}
      </Box>
      <Box title="Privacy and records">
        <ul className="c-notes">
          <li>Messages, files and tasks are stored on the company NAS and, encrypted, on the computers of the members. They are not sent to the internet.</li>
          <li>There are no private one-to-one messages. The NAS folder is shared, so this application cannot promise that only two people could read them.</li>
          <li>Group membership is checked by this application. Your NAS administrator can open the storage folder, and folder permissions decide who else can.</li>
          <li>The audit log records who sent, shared, opened or removed something, with the time, computer and IP address. It never records message text.</li>
          <li>Edited and removed messages stay in the company record. Messages are kept until the company sets a retention policy.</li>
          <li>The microphone is used only between your press on Record and on Stop. The application does not watch your screen or keyboard.</li>
        </ul>
        {!s.protected && <p className="w-note bad">This computer cannot protect its encryption key, so messages are kept in memory only and are read again from the NAS after each start.</p>}
      </Box>
    </div>
  );
}
