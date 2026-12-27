import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Activity, ClipboardList, CloudOff, FolderOpen, FolderSync, Loader2, Megaphone, MessagesSquare, Search, Settings2, X } from "lucide-react";
import { Blank, Kind, Loading, Problem, useAction, useShell } from "./parts.jsx";
import { AppIcon } from "./art.jsx";
import { bytes, count, useLoad, useWorkspace, when, ws } from "./ws.js";
import Chats, { Directory, NewConversation } from "./connect/Chat.jsx";
import Library from "./connect/Library.jsx";
import Tasks, { TaskDialog } from "./connect/Tasks.jsx";
import News from "./connect/News.jsx";
import Centre from "./connect/Centre.jsx";
import Prefs from "./connect/Prefs.jsx";
import { Avatar, ext, ShareDialog, useFileMenu, usePrefs } from "./connect/kit.jsx";
import { combo, bindings } from "./connect/keys.js";

const SyncStudio = React.lazy(() => import("./Sync.jsx"));
const TABS = [["chats", "Chats", MessagesSquare], ["files", "Shared Files", FolderOpen], ["tasks", "Tasks", ClipboardList], ["sync", "MasterSync AI", FolderSync], ["news", "Announcements", Megaphone], ["activity", "Activity", Activity], ["settings", "Settings", Settings2]];

/** Search across every conversation the employee belongs to. */
function Finder({ first, close, tools, go }) {
  const [q, set] = useState(first || ""),
    [late, wait] = useState(first || ""),
    box = useRef(null);
  useEffect(() => { const t = setTimeout(() => wait(q), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => { const e = box.current; e.showModal(); return () => e.close(); }, []);
  const r = useLoad(async () => (late.trim().length > 1 ? ws("connect.search", { q: late }) : null), [late]),
    d = r.data,
    none = d && !["messages", "files", "tasks", "people", "conversations"].some((k) => d[k].length),
    group = (k, t, f) => d[k].length > 0 && <section key={k}><h3>{t}<span>{d[k].length}</span></h3><ul className="c-lines">{d[k].slice(0, 30).map(f)}</ul></section>,
    pick = (fn) => () => { close(); fn(); };
  return (
    <dialog ref={box} className="st-dialog w-dialog wide c-finder" aria-label="Search all communication" onCancel={(e) => { e.preventDefault(); close(); }}>
      <label className="c-search"><Search size={17} /><input autoFocus type="text" aria-label="Search all communication" placeholder="Try “Excel files shared last week” or “pending tasks”" value={q} onChange={(e) => set(e.target.value)} />{r.loading && late.trim().length > 1 && <Loader2 size={15} className="spin" />}<button className="ctl quiet" aria-label="Close" onClick={close}><X /></button></label>
      <div>
        {r.error ? <Problem text={r.error} /> : !d ? <p className="w-muted c-none">Search messages, files, tasks, employees and conversations. You see only what you may read.</p> : <>
          {d.filters.length > 0 && <div className="c-chips" aria-label="Understood as">{d.filters.map((f) => <span key={f}>{f}</span>)}</div>}
          {none && <Blank art="empty" title="No results">Try fewer words or a longer period.</Blank>}
          {group("conversations", "Conversations", (c) => <li key={c.id}><button onClick={pick(() => tools.jump(c.id))}><Avatar id={c.id} name={c.name} size={28} /><span><b>{c.name}</b><small>{c.desc}</small></span></button></li>)}
          {group("messages", "Messages", (m) => <li key={m.id}><button onClick={pick(() => tools.jump(m.conv, m.id))}><Avatar id={m.user} name={m.name} size={28} /><span><b>{m.title || m.name}</b><small>{m.place} · {when(m.at)}</small><p>{m.text.slice(0, 200)}</p></span></button></li>)}
          {group("files", "Files", (f) => <li key={f.id}><button onClick={pick(() => tools.files.open(f))}><Kind ext={ext(f.name)} size={20} /><span><b>{f.name}</b><small>{f.by} · {f.place} · {when(f.at)} · {bytes(f.size)}</small></span></button></li>)}
          {group("tasks", "Tasks", (t) => <li key={t.id}><button onClick={pick(() => go({ tab: "tasks", id: t.id }))}><ClipboardList size={20} /><span><b>{t.title}</b><small>{t.assignee.name} · {t.place}</small></span></button></li>)}
          {group("people", "Employees", (p) => <li key={p.id}><button onClick={pick(() => go({ tab: "chats", people: true }))}><Avatar id={p.id} name={p.name} state={p.state} size={28} /><span><b>{p.name}</b><small>{[p.designation, p.department].filter(Boolean).join(", ")}</small></span></button></li>)}
        </>}
      </div>
    </dialog>
  );
}
function Status({ s }) {
  const [, act] = useAction(),
    moving = s.transfers.filter((t) => ["waiting", "running"].includes(t.state)).length;
  if (!s.online) return <button className="c-net off" title={s.error || "The NAS cannot be reached"} onClick={() => act("s", () => ws("connect.sync"))}><CloudOff size={14} />NAS not connected{s.waiting ? ". " + count(s.waiting, "item") + " waiting" : ""}</button>;
  if (!s.ready) return <span className="c-net"><Loader2 size={14} className="spin" />Reading new messages</span>;
  if (s.failed) return <span className="c-net off">{count(s.failed, "message")} not sent</span>;
  return <span className="c-net" role="status">{moving ? <><Loader2 size={14} className="spin" />{count(moving, "transfer")}</> : s.waiting ? <><Loader2 size={14} className="spin" />Sending {s.waiting}</> : <><i data-state="available" />Connected</>}</span>;
}
export default function Connect({ input, handoff, crumb, user, settings }) {
  const [w, store] = useWorkspace(),
    s = w.connect,
    { notify } = useShell(),
    [prefs, setPrefs] = usePrefs(user),
    [tab, setTab] = useState("chats"),
    [at, setAt] = useState(() => window.sessionStorage.getItem("ll.connect.at") || ""),
    [target, aim] = useState(null),
    [dialog, show] = useState(null),
    api = useRef(null);
  const go = useCallback((t) => {
    const next = t.tab || (t.kind === "announcement" ? "news" : ["task", "review", "decision", "due"].includes(t.kind) ? "tasks" : "chats");
    setTab(next);
    if (next === "chats" && t.conv) setAt(t.conv);
    aim({ ...t, tab: next });
    if (t.people) show({ type: "people" });
    if (t.compose) show({ type: "share", compose: true });
    if (t.search != null) show({ type: "find", q: t.search });
  }, []);
  useEffect(() => { if (input) go(input); }, [input]);
  useEffect(() => { try { window.sessionStorage.setItem("ll.connect.at", at); } catch { /* Optional. */ } }, [at]);
  useEffect(() => { crumb?.(TABS.find((t) => t[0] === tab)[1]); return () => crumb?.(""); }, [tab]);
  useEffect(() => { store.refresh(); }, []);
  const files = useFileMenu({ handoff, share: (x) => show({ type: "share", ...x }), review: (f) => show({ type: "task", start: { kind: "review", file: f, conv: f.conv || "", title: "Review " + f.name } }), version: (f) => { setTab("chats"); setAt(f.conv); setTimeout(() => api.current?.version(f), 250); } });
  const tools = { files, api, share: (x) => show({ type: "share", ...x }), task: (start) => show({ type: "task", start }), search: (q) => show({ type: "find", q }), jump: (conv, id) => go(s?.conversations.find((c) => c.id === conv)?.kind === "announce" ? { tab: "news", id } : { tab: "chats", conv, id }) };
  const next = useRef(null);
  next.current = () => { const c = s?.conversations.find((x) => x.unread && x.id !== at) || s?.conversations.find((x) => x.unread); c ? go(c.kind === "announce" ? { tab: "news" } : { conv: c.id }) : notify("You have read everything."); };
  useEffect(() => {
    const f = (e) => {
      const v = combo(e),
        id = v && Object.entries(bindings(prefs.keys)).find(([, k]) => k === v)?.[0];
      if (!id || id === "open" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (id === "compose") show({ type: "share", compose: true });
      if (id === "search") show({ type: "find", q: "" });
      if (id === "unread") next.current();
      if (id === "attach") tab === "chats" && at ? api.current?.attach() : notify("Open a conversation first.");
      if (id === "find" && tab === "chats") at ? api.current?.find() : show({ type: "find", q: "" });
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [prefs.keys, tab, at]);
  const frame = (body) => <div className="c-app">{body}</div>;
  if (w.boot && !w.boot.config.workspace) return frame(<Blank art="offline" title="The DataHub workspace is not set" action={w.boot.role === "SUPER_ADMIN" && <button className="ctl primary" onClick={settings}>Open settings</button>}>An administrator must choose the workspace folder on the NAS first.</Blank>);
  // Say why it cannot open instead of loading for ever.
  const stop = w.connectError?.message || w.error || (w.boot && !w.boot.permissions.connect ? "You do not have permission to use DataHub Connect. Ask an administrator." : w.boot && !w.boot.config.workspace ? "The DataHub workspace is not set. Ask an administrator to set it in Settings, Workspace policy." : "");
  if (!s) return frame(stop ? <Blank art="offline" title="DataHub Connect is not available" action={<button className="ctl primary" onClick={() => (w.boot ? store.refresh() : store.load())}>Try again</button>}>{stop}</Blank> : <div className="c-page"><Loading rows={6} label="Opening DataHub Connect" /></div>);
  const badge = { chats: s.conversations.filter((c) => c.kind !== "announce" && !c.muted).reduce((n, c) => n + c.unread, 0), news: s.conversations.filter((c) => c.kind === "announce").reduce((n, c) => n + c.unread, 0) };
  const aimed = target?.tab === tab ? target : null;
  return frame(<>
    <header className="c-top">
      <span className="c-brand"><AppIcon id="connect" size={38} /><span><b>DataHub Connect</b><small>Work together. Share securely.</small></span></span>
      <div className="c-tabs" role="tablist" aria-label="DataHub Connect">{TABS.filter(([id]) => id !== "sync" || w.boot?.permissions.sync).map(([id, t, I]) => <button key={id} role="tab" aria-label={t} aria-selected={tab === id} onClick={() => { setTab(id); aim(null); }}><I size={16} /><span>{t}</span>{badge[id] > 0 && <em aria-label={badge[id] + " unread"}>{badge[id] > 99 ? "99+" : badge[id]}</em>}</button>)}</div>
      <span className="w-push w-row"><Status s={s} /><button className="ctl" onClick={() => show({ type: "find", q: "" })}><Search />Search</button></span>
    </header>
    {!s.online && s.ready !== undefined && <p className="c-offline" role="status"><CloudOff size={15} />{s.lastSync ? "You are reading the state of " + when(s.lastSync).toLowerCase() + "." : "The NAS has not been reached yet."} New messages are kept on this computer and sent when the NAS returns.</p>}
    {tab === "chats" ? <Chats {...{ at, setAt, target: aimed, prefs, setPrefs, tools }} create={() => show({ type: "new" })} directory={() => show({ type: "people" })} /> : <div className="c-body-scroll" key={tab}>{tab === "files" ? <Library {...{ tools, prefs, setPrefs }} /> : tab === "tasks" ? <Tasks tools={tools} target={aimed} /> : tab === "sync" ? <Suspense fallback={<div className="c-page"><Loading rows={6} label="Opening MasterSync AI" /></div>}><SyncStudio target={aimed} /></Suspense> : tab === "news" ? <News tools={tools} target={aimed} /> : tab === "activity" ? <Centre target={aimed} /> : <Prefs {...{ prefs, setPrefs }} />}</div>}
    {files.node}
    {dialog?.type === "share" && <ShareDialog files={dialog.files} forward={dialog.forward} compose={dialog.compose} name={dialog.name} close={() => show(null)} />}
    {dialog?.type === "task" && <TaskDialog start={dialog.start} close={() => show(null)} />}
    {dialog?.type === "new" && <NewConversation close={() => show(null)} done={(id) => { store.refresh(); go({ conv: id }); }} />}
    {dialog?.type === "people" && <Directory close={() => show(null)} />}
    {dialog?.type === "find" && <Finder first={dialog.q} close={() => show(null)} tools={tools} go={go} />}
  </>);
}
