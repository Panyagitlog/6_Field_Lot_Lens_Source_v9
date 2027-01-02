import { AppIcon } from "./workspace/art.jsx";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Activity, Bell, ChevronRight, Clock3, HeartPulse, House, LayoutGrid, MessagesSquare, Minus, Monitor, Moon, RotateCw, Search, Settings2, Share2, ShieldCheck, Square, Sun, X } from "lucide-react";
import { Workbench } from "./modules/Applications.jsx";
import { useFrameKeys, Appearance, Studio, createActivity, WorkspaceBoundary, Drawer } from "./studio/Studio.jsx";
import AppFinder from "./components/AppFinder.jsx";
import AuthGate from "./auth/AuthGate.jsx";
import AccountMenu from "./components/AccountMenu.jsx";
import { useSoftwareUpdates } from "./hooks/useSoftwareUpdates.js";
import { adminTools, appName, catalog } from "./workspace/catalog.js";
import { combo, readKeys } from "./workspace/connect/keys.js";
import { Pop, Shell } from "./workspace/parts.jsx";
import { createWorkspace, isActive, recentFiles, useWorkspace, when, ws, Ws } from "./workspace/ws.js";
import Home, { Health, RecentFiles } from "./workspace/Home.jsx";
import Settings, { Choice, THEMES, StyleChoice, STYLE_NAMES } from "./workspace/Settings.jsx";
import { api } from "./services/api.js";
import { supabase } from "./services/supabase.js";
import "./styles/application-selector.css";
import "./styles/bulk-mail-embed.css";
const Workspace = React.lazy(() => import("./Checker.jsx"));
const ExtractionPage = React.lazy(() => import("./pages/ExtractionPage.jsx"));
const ReleaseAdmin = React.lazy(() => import("./admin/ReleaseAdmin.jsx"));
const Compress = React.lazy(() => import("./workspace/Compress.jsx"));
const DocumentStudio = React.lazy(() => import("./workspace/Studio.jsx"));
const DataHub = React.lazy(() => import("./workspace/DataHub.jsx"));
const Connect = React.lazy(() => import("./workspace/Connect.jsx"));
const WhatsApp = React.lazy(() => import("./workspace/WhatsApp.jsx"));
const LectureFlow = React.lazy(() => import("./workspace/LectureFlow.jsx"));
const ExamTracker = React.lazy(() => import("./workspace/ExamTracker.jsx"));
const Data = React.lazy(() => import("./workspace/Data.jsx"));
const MasterSync = React.lazy(() => import("./workspace/Sync.jsx"));
const VoiceStudio = React.lazy(() => import("./applications/vox-studio/Studio.tsx"));
const Vox = React.lazy(() => import("./workspace/Vox.jsx"));
const Legal = React.lazy(() => import("./workspace/Legal.jsx"));
const ShareDialog = React.lazy(() => import("./workspace/connect/kit.jsx").then((m) => ({ default: m.ShareDialog })));
const loadActivity = () => import("./workspace/Activity.jsx");
const ActivityPage = React.lazy(() => loadActivity().then((m) => ({ default: m.ActivityPage })));
const AuditPage = React.lazy(() => loadActivity().then((m) => ({ default: m.AuditPage })));

/* =========================================
   ACCOUNT DISPLAY NAMES
========================================= */

const ACCOUNT_DISPLAY_NAMES = {
  "wilpteam@dmcfs.co.in": "WILP Team",
};

function getDisplayName(auth) {
  const email = String(auth?.user?.email || "")
    .trim()
    .toLowerCase();

  const metadata = auth?.user?.user_metadata || {};

  const candidates = [
    ACCOUNT_DISPLAY_NAMES[email],
    metadata.display_name,
    auth?.profile?.name,
    metadata.full_name,
    metadata.name,
    auth?.profile?.full_name,
  ];

  const displayName = candidates.find(
    (value) =>
      typeof value === "string" &&
      value.trim() &&
      value.trim().toLowerCase() !== email,
  );

  return displayName?.trim() || email || "Employee";
}

/* =========================================
   WORKSPACE SHELL
========================================= */

// New applications keep running jobs in the background, so leaving them needs no confirmation.
const BACKGROUND = ["compress", "studio", "datahub", "connect", "whatsapp", "lectureflow", "exam", "legal", "vox", "vox_studio", "data", "sync"];
// Applications whose saved files can be offered for sharing.
const SAVES = ["checker", "extraction", "certi", "sort", "payslip", "letter", "ojt", "sidh", "split"];
const OWN_GUARD = ["checker", "extraction", "payslip", ...BACKGROUND];
const ADMIN_TAB = { releases: "publish", users: "users", devices: "devices" };

export function ApplicationSelector(props) {
  const [store] = useState(createWorkspace);
  useEffect(() => store.start(), [store]);
  return <Ws.Provider value={store}><WorkspaceShell {...props} /></Ws.Provider>;
}
function WorkspaceShell({ auth, light, theme, setTheme, look, setLook, density, setDensity }) {
  const [w, store] = useWorkspace();
  const [application, setApplication] = useState(null),
    [view, setView] = useState("home"),
    [input, setInput] = useState(null),
    [crumb, setCrumb] = useState("");
  const [busy, setBusy] = useState(false),
    [hasRows, setRows] = useState(false),
    [status, setStatus] = useState("");
  const [feed] = useState(() => createActivity((e) => ws("activity.note", e).catch(() => {})));
  const live = React.useSyncExternalStore(feed.subscribe, feed.current).live;
  const [accountSlot, setAccountSlot] = useState(null);
  const [palette, search] = useState(false),
    [pop, setPop] = useState(""),
    [toast, setToast] = useState(null);
  const key = "lotlens." + auth.user.id + ".";
  const [favs, fav] = useState(() => read(key + "favs", [])),
    [recent, rec] = useState(() => read(key + "recent", []));
  const [listMode, listLayout] = useState(() => read(key + "listMode", false));
  const [reduce, setReduce] = useState(() => read(key + "motionOff", false));
  const files = useMemo(() => recentFiles(auth.user.id), [auth.user.id]);
  const [, redraw] = useState(0);
  const navigating = useRef(false),
    frame = useRef(null),
    guard = useRef(null);
  const isAdmin = auth.role === "SUPER_ADMIN",
    admin = isAdmin && view.startsWith("admin:") ? view.slice(6) : "";
  const assigned = useMemo(() => isAdmin || auth.allowedApps === null ? catalog :
    catalog.filter(([id]) => Array.isArray(auth.allowedApps) && auth.allowedApps.includes(id)), [isAdmin, auth.allowedApps]);
  const surprises = useMemo(() => isAdmin ? [] : assigned.filter(([id]) =>
    auth.surpriseApps?.includes(id)).map(([id]) => id), [assigned, isAdmin, auth.surpriseApps]);
  const apps = useMemo(() => isAdmin ? assigned : assigned.filter(([id]) =>
    !auth.surpriseApps?.includes(id)), [assigned, isAdmin, auth.surpriseApps]);
  const permits = (id) => apps.some(([key]) => key === id);
  const update = useSoftwareUpdates({ auto: auth.role === "HO" && !application && !admin });
  const name = getDisplayName(auth),
    displayAuth = { ...auth, profile: { ...auth.profile, name } };
  const active = catalog.find((t) => t[0] === application),
    running = w.jobs.filter(isActive).length,
    unread = w.notices.filter((n) => !n.read).length,
    worst = !w.health ? "" : w.health.checks.some((c) => c.state === "error") ? "error" : w.health.checks.some((c) => c.state === "warning") ? "warning" : "ok";
  const tell = useCallback((text, o = {}) => setToast({ text, id: Math.random(), ...o }), []);

  useEffect(() => {
    api.workspace(false).catch(() => {});
    const f = () => redraw((n) => n + 1);
    window.addEventListener("ll:recent", f);
    return () => {
      api.workspace(false).catch(() => {});
      window.removeEventListener("ll:recent", f);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), toast.action ? 8000 : 4000);
    return () => clearTimeout(id);
  }, [toast]);
  // Files that finished jobs created appear in Recent files.
  const known = useRef(new Set());
  useEffect(() => {
    for (const j of w.jobs) if (j.status === "done" && j.outputs?.[0] && !known.current.has(j.id)) { known.current.add(j.id); files.add(j.outputs[0]); }
  }, [w.jobs, files]);
  const announced = useRef("");
  useEffect(() => {
    const u = update.updates;
    if (u.status === "available" && announced.current !== u.version) { announced.current = u.version; store.notice({ title: "Version " + u.version + " is available", detail: "Review it in Settings.", view: "settings" }); }
  }, [update.updates.status]);
  const latest = useRef({});
  useEffect(() => {
    const fn = (e) => {
      const dialog = document.querySelector("dialog[open]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (!dialog) { setPop(""); search(true); } }
      const k = !dialog && !e.defaultPrevented && Object.entries(readKeys(latest.current.user)).find(([, v]) => v === combo(e))?.[0];
      if (k && latest.current.connect && (k === "open" || (["compose", "search", "unread"].includes(k) && latest.current.application !== "connect"))) { e.preventDefault(); latest.current.open("connect", { open: {}, compose: { compose: true }, search: { search: "" }, unread: {} }[k]); }
      if (e.altKey && e.key === "Home" && !dialog) { e.preventDefault(); latest.current.leave(null, "home"); }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);
  const save = (k, v, set) => {
    try { localStorage.setItem(key + k, JSON.stringify(v)); } catch { tell("The setting will last until you close this window."); }
    set(v);
  };
  useLayoutEffect(() => {
    // SIDH, WhatsApp Scheduler, LectureFlow and Exam Tracker show a native view inside this window.
    if (application !== "sidh" && application !== "whatsapp" && application !== "lectureflow" && application !== "exam") return;
    const sidh = application === "sidh";
    const showSearch = () => search(true);
    if (sidh) window.addEventListener("ll:sidh-find", showSearch);
    // Native views sit above HTML menus and dialogs, even at higher z-index.
    const shell = document.querySelector(".ll-shell");
    let last;
    const sync = () => {
      const visible = !palette && !pop && !shell?.querySelector(".account-popover, .w-popover, .w-menu, .st-drawer[open]");
      if (last === visible) return;
      last = visible;
      if (sidh) window.lotTools?.portalVisible?.(visible).catch(() => {});
      else { window.llViewCovered = !visible; window.dispatchEvent(new Event("ll:view-cover")); }
    };
    sync();
    const watch = new MutationObserver(sync);
    if (shell) watch.observe(shell, { childList: true, subtree: true });
    return () => { watch.disconnect(); window.removeEventListener("ll:sidh-find", showSearch); window.llViewCovered = false; };
  }, [application, palette, pop]);
  const star = (id) => {
    const on = favs.includes(id), next = on ? favs.filter((x) => x !== id) : [...favs, id];
    save("favs", next, fav);
    tell(on ? "Removed from favourites" : "Added to favourites", { action: "Undo", run: () => save("favs", favs, fav) });
  };
  const [peek, setPeek] = useState(false);
  const leave = async (next = null, target = "home", fromChild = false, data = null) => {
    search(false);
    setPop("");
    if (next && !permits(next)) { tell("This application is not assigned to you."); return false; }
    if (navigating.current) return false;
    // Looking at activity must not close the work in progress, so it opens beside it.
    if (application && !next && target === "activity") { setPeek(true); return true; }
    if (busy) { tell("Finish or cancel the active job first."); return false; }
    if (application && next === application) { if (data) setInput({ ...data }); return true; }
    if (application) {
      const state = frame.current?.contentWindow?.suiteState?.();
      if (state?.busy) { tell("Finish the active job first."); return false; }
      if (!fromChild && guard.current && !guard.current()) return false;
      if ((hasRows || state?.dirty || (!fromChild && !OWN_GUARD.includes(application))) && !window.confirm("Leave this workspace? Unsaved changes will be cleared.")) return false;
    }
    navigating.current = true;
    try {
      if (application) { await api.workspace(false); await api.setDirty(false); }
      if (next) {
        await api.workspace(true, next);
        save("recent", [next, ...recent.filter((x) => x !== next)].slice(0, 6), rec);
        feed.event(appName(next), "open", next);
      }
      setInput(data);
      setApplication(next);
      setView(next ? "home" : target);
      setCrumb("");
      setRows(false);
      setStatus("");
      return true;
    } catch (e) {
      tell(e.message, { tone: "error" });
      return false;
    } finally {
      navigating.current = false;
    }
  };
  latest.current.leave = leave;
  const back = () => leave(null, "home", true);
  /** Reload the application page. Leaving the open application first asks about unsaved work and closes embedded sites (SIDH, WhatsApp). */
  const refresh = async () => {
    if (busy || running > 0) { tell("Finish or cancel the active job first."); return; }
    if (application && !(await leave(null, "home"))) return;
    window.location.reload();
  };
  const open = (id, data = null) => leave(id, "home", false, data);
  Object.assign(latest.current, { open, application, user: auth.user.id, connect: !!(permits("connect") && w.boot?.permissions.connect) });
  /** Share from any application. The dialog shows files and recipients before anything is copied. */
  const [sharing, setSharing] = useState(null);
  const share = (permits("connect") && w.boot?.permissions.connect) && w.boot.config.workspace ? (list) => setSharing(list) : null;
  const shareResults = async () => {
    try {
      const list = await ws("connect.results", { app: application });
      list.length ? setSharing(list.slice(0, 50)) : tell("Nothing has been saved by " + appName(application) + " since you signed in.");
    } catch (e) {
      tell(e.message, { tone: "error" });
    }
  };
  // A Windows notification or a notice opens the conversation it belongs to.
  useEffect(() => { if (w.connectGo) { const go = w.connectGo; store.goConnect(null); open("connect", go); } }, [w.connectGo]);
  useEffect(() => { if (w.whatsappGo) { store.goWhatsApp(); open("whatsapp", { tab: "history" }); } }, [w.whatsappGo]);
  // A LectureFlow notification, the tray or the indicator opens Live Studio; the meeting itself keeps running.
  useEffect(() => { if (w.lfGo) { const go = w.lfGo; store.goLectureFlow(); open("lectureflow", go); } }, [w.lfGo]);
  useEffect(() => { if (w.voxGo) { const go = w.voxGo; store.goVox(); open("vox", go); } }, [w.voxGo]);
  const talk = (w.connect?.conversations || []).reduce((n, c) => n + (c.muted ? c.mentions : c.unread), 0);
  const openFile = (path) => open("datahub", { path });
  /** Give DataHub files to an existing application. It receives the same file records as its own picker. */
  const handoff = async (id, paths) => {
    if (!(await open(id))) return;
    try {
      const r = await ws("hub.handoff", { app: id, paths });
      setInput({ incoming: r });
    } catch (e) {
      tell(e.message, { tone: "error" });
    }
  };
  const theming = { light, theme, setTheme, toggle: () => setTheme(light ? "dark" : "light") };
  const common = { ...theming, auth: displayAuth, version: update.version, onTheme: theming.toggle, onUpdates: () => leave(null, "settings"), busy: busy || !!admin || update.busy || !!application || running > 0 };
  const shared = { guard, setBusy, auth: displayAuth, accountSlot, accountProps: common, onBack: back, incoming: input?.incoming };
  const panel =
    application && !permits(application) ? <section className="w-page"><h2>Application locked</h2><button className="ctl" onClick={back}>Return home</button></section>
    : application === "checker" ? <Workspace {...shared} />
    : application === "extraction" ? <ExtractionPage {...shared} />
    : application === "bulk-mail" ? <BulkMailEmbed onBack={back} light={light} />
    : application === "compress" ? <Compress key={input?.files?.length || 0} input={input} />
    : application === "studio" ? <DocumentStudio key={(input?.tool || "") + (input?.files?.[0]?.path || "")} input={input} go={open} user={auth.user.id} crumb={setCrumb} />
    : application === "datahub" ? <DataHub input={input} go={open} handoff={handoff} crumb={setCrumb} settings={() => leave(null, "policy")} />
    : application === "connect" ? <Connect input={input} handoff={handoff} crumb={setCrumb} user={auth.user.id} settings={() => leave(null, "policy")} />
    : application === "whatsapp" ? <WhatsApp input={input} guard={guard} />
    : application === "lectureflow" ? <LectureFlow input={input} />
    : application === "exam" ? <ExamTracker light={light} />
    : application === "vox_studio" ? <VoiceStudio light={light} /> : application === "vox" ? <Vox input={input} light={light} />
    : application === "data" ? <Data input={input} crumb={setCrumb} />
    : application === "sync" ? <MasterSync target={input} />
    : application === "legal" ? <Legal input={input} />
    : application ? <Workbench {...{ id: application, light, setBusy, frame, setRows, setStatus, incoming: input?.incoming }} />
    : admin === "audit" ? <AuditPage />
    : ADMIN_TAB[admin] ? <ReleaseAdmin key={admin} start={ADMIN_TAB[admin]} onBack={back} />
    : view === "activity" ? <ActivityPage feed={{ live }} />
    : view === "settings" || view === "policy" ? <Settings key={view} section={view === "policy" ? "policy" : ""} admin={isAdmin} {...{ theme, setTheme, look, setLook, density, setDensity, reduce, setReduce: (v) => save("motionOff", v, setReduce), update }} />
     : <Home surprises={surprises} announcement={auth.announcement} catalog={apps} permits={permits} {...{ name, favs, star, recent, look, go: open, handoff, search: () => search(true), listMode, setListMode: (v) => save("listMode", v, listLayout), only: view === "applications", files, openFile, showActivity: () => leave(null, "activity") }} />;
  const place = active ? active[1] : admin ? adminTools.find((t) => t[0] === admin)[1] : { applications: "Applications", activity: "Activity", settings: "Settings", policy: "Settings" }[view];
  const popup = (id) => ({ open: pop === id, setOpen: (v) => setPop(v ? id : "") });
  const link = (id, text, Icon, extra) => <button className="w-top" aria-current={!application && view === id ? "page" : undefined} title={text} onClick={() => leave(null, id)}><Icon size={17} /><span>{text}</span>{extra}</button>;
  return (
    <Studio.Provider value={feed}>
      <Shell.Provider value={{ notify: tell, open, seen: files.add, guard, share }}>
        <div className={"ll-shell " + (reduce ? "still " : "") + (light ? "lotlens-light" : "")}>
          <header className="ll-top">
            <button className="w-brand" aria-label="6 Field Lot Lens, go to Home" onClick={() => leave(null, "home")}><img src="./brand/dmcfs-mark.png" alt="" /><span>6 Field Lot Lens<small>DMC Finishing School</small></span></button>
            <nav aria-label="Main">
              {link("home", "Home", House)}
              <Pop label="Applications" text="Applications" icon={LayoutGrid} wide {...popup("apps")}>
                <div className="w-apps">{apps.map(([id, n]) => <button key={id} aria-current={application === id ? "page" : undefined} onClick={() => open(id)}><AppIcon id={id} size={30} />{n}</button>)}</div>
                <button className="ctl quiet" onClick={() => leave(null, "applications")}>View all applications</button>
              </Pop>
              {permits("datahub") && <Pop label="Recent files" text="Recent" icon={Clock3} {...popup("recent")}><h3>Recent files</h3><RecentFiles files={files} onOpen={openFile} />{files.get().length > 0 && <button className="ctl quiet" onClick={files.clear}>Clear list</button>}</Pop>}
              {link("activity", "Activity", Activity, (busy || running > 0) && <em aria-label={(running || 1) + " active"}>{running || 1}</em>)}
              {isAdmin && <Pop label="Administration" text="Admin" icon={ShieldCheck} {...popup("admin")}><h3>Administration</h3><div className="w-apps one">{adminTools.map(([id, n]) => <button key={id} aria-current={admin === id ? "page" : undefined} onClick={() => leave(null, "admin:" + id)}><AppIcon id={id} size={30} />{n}</button>)}</div></Pop>}
            </nav>
            {permits("lectureflow") && w.lfLive && <button className="w-top ll-lecture" title={"LectureFlow: " + w.lfLive.name + " is running. Open Live Studio."} aria-label={"Lecture running: " + w.lfLive.name + ". Open Live Studio"} onClick={() => open("lectureflow", { tab: "live" })} style={{ gap: 7, maxWidth: 260, border: "1px solid color-mix(in srgb, #e5484d 45%, transparent)", borderRadius: 999, paddingInline: 10 }}><i aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: "#e5484d", flex: "none" }} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 }}>{w.lfLive.recording ? "REC" : "LIVE"} · {w.lfLive.name}</span></button>}
            <button className={"ll-find" + (!application && view === "home" ? " at-home" : "")} aria-label="Search the workspace" onClick={() => search(true)}><Search size={16} /><span>Search</span><kbd>Ctrl K</kbd></button>
            {(permits("connect") && w.boot?.permissions.connect) && <button className="w-top" aria-label={talk ? "DataHub Connect, " + talk + " unread" : "DataHub Connect"} title="DataHub Connect" aria-current={application === "connect" ? "page" : undefined} onClick={() => open("connect")}><MessagesSquare size={17} />{talk > 0 && <em>{talk > 99 ? "99+" : talk}</em>}</button>}
            <Pop label={unread ? "Notifications, " + unread + " unread" : "Notifications"} icon={Bell} badge={unread > 0 && <em>{unread}</em>} {...popup("bell")}>
              <div className="w-row"><h3>Notifications</h3>{w.notices.length > 0 && <button className="ctl quiet w-push" onClick={store.clear}>Clear all</button>}</div>
              <Notices list={w.notices} read={store.read} go={(n) => (n.go ? open(n.app, n.go) : leave(n.app || null, n.view || "activity"))} />
            </Pop>
            <Pop label="System health" icon={HeartPulse} badge={worst && worst !== "ok" && <i className={"w-dot " + worst} />} {...popup("health")}><h3>System health</h3><Health /></Pop>
            <Pop label="Theme" icon={theme === "system" ? Monitor : light ? Sun : Moon} {...popup("theme")}><h3>Theme</h3><Choice label="Theme" value={theme} items={THEMES} onChange={setTheme} /><h3 className="w-subhead">Style</h3><StyleChoice value={look} onChange={setLook} /></Pop>
            <button className="w-top" title="Refresh the application" aria-label="Refresh the application" onClick={refresh}><RotateCw size={17} /></button>
            <button className="w-top" title="Settings" aria-label="Settings" aria-current={!application && view === "settings" ? "page" : undefined} onClick={() => leave(null, "settings")}><Settings2 size={17} /></button>
            {["checker", "extraction"].includes(application) ? <div ref={setAccountSlot} className="st-profile-slot" /> : <AccountMenu {...common} />}
          </header>
          {place && (
            <nav className="ll-crumb" aria-label="Breadcrumb">
              <button onClick={() => leave()} disabled={busy}><House size={14} />Home</button><ChevronRight size={13} />
              {admin && <><span>Administration</span><ChevronRight size={13} /></>}
              <b aria-current="page">{(active || admin) && <AppIcon id={active ? application : admin} size={24} />}{place}</b>
              {crumb && <><ChevronRight size={13} /><b>{crumb}</b></>}
              {status && <span className="w-push" role="status">{status}</span>}
              {share && SAVES.includes(application) && <button className={status ? "" : "w-push"} disabled={busy} onClick={shareResults}><Share2 size={14} />Share saved files</button>}
              <small className={status || (share && SAVES.includes(application)) ? "" : "w-push"}>Version {update.version || "…"}</small>
            </nav>
          )}
          {auth.error && <div role="alert" className="w-problem">{auth.error}</div>}
          {update.updates.status === "available" && view !== "settings" && <button className="ll-banner" onClick={() => leave(null, "settings")}>Version {update.updates.version} available. Review in Settings.</button>}
          <main className={"ll-deck " + (application === "connect" || (application && !BACKGROUND.includes(application)) ? "inside" : "")} key={application || view}>
            <WorkspaceBoundary><React.Suspense fallback={<Skeleton />}>{panel}</React.Suspense></WorkspaceBoundary>
          </main>
          {!place && <footer className="w-foot"><span>6 Field Lot Lens · Version {update.version || "…"}</span><span>Developed by Pranav Phalke · Software Engineer, AI &amp; Automation</span></footer>}
          {peek && <Drawer title="Activity" close={() => setPeek(false)}><ActivityPage feed={{ live }} /></Drawer>}
          {palette && <AppFinder catalog={apps} permits={permits} open={open} light={light} close={() => search(false)} stars={favs} recent={recent} admin={isAdmin} files={files} openFile={openFile} actions={{ home: () => leave(), settings: () => leave(null, "settings"), theme: theming.toggle, activity: () => leave(null, "activity"), admin: (id) => leave(null, "admin:" + id) }} />}
          {sharing && <React.Suspense fallback={null}><ShareDialog files={sharing} close={() => setSharing(null)} /></React.Suspense>}
          {toast && <div role={toast.tone === "error" ? "alert" : "status"} key={toast.id} className={"ll-toast " + (toast.tone || "")}><span>{toast.text}</span>{toast.action && <button onClick={() => { setToast(null); toast.run(); }}>{toast.action}</button>}<button aria-label="Dismiss" onClick={() => setToast(null)}><X size={14} /></button></div>}
        </div>
      </Shell.Provider>
    </Studio.Provider>
  );
}
function Notices({ list, read, go }) {
  useEffect(() => () => read(), []);
  if (!list.length) return <p className="w-muted">Finished jobs, scans and updates appear here.</p>;
  return <ul className="w-notices">{list.map((n) => <li key={n.id} className={n.tone + (n.read ? "" : " unread")}><button onClick={() => go(n)}><b>{n.title}</b>{n.detail && <span>{n.detail}</span>}<time>{when(n.at)}</time></button></li>)}</ul>;
}
function read(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(fallback))
      return Array.isArray(value)
        ? value.filter((x) => catalog.some(([id]) => id === x))
        : fallback;
    return typeof value === typeof fallback ? value : fallback;
  } catch {
    return fallback;
  }
}
function Skeleton() {
  return (
    <div className="ll-skeleton" aria-label="Opening workspace" role="status">
      <i />
      <i />
      <i />
    </div>
  );
}
function WindowBar() {
  const command = (x) => window.desktop?.action(x);
  return (
    <div className="ll-title">
      <span>6 Field Lot Lens</span>
      <small>DMCFS</small>
      {window.desktop?.platform !== "win32" && (
        <div>
          {[
            ["minimize", Minus],
            ["maximize", Square],
            ["close", X],
          ].map(([a, I]) => (
            <button title={a} key={a} onClick={() => command(a)}>
              <I size={a === "maximize" ? 12 : 16} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const MAIL_TOKENS = ["canvas", "panel", "raise", "edge", "ink", "muted", "accent", "cta", "cta-edge", "on", "success", "warning", "danger", "info", "radius-card", "radius-control"].map((n) => "--" + n);
function BulkMailEmbed({ onBack, light }) {
  const frameRef = useRef(null);
  useFrameKeys(frameRef, true);
  const syncTheme = React.useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    doc.documentElement.dataset.suite = light ? "light" : "dark";
    // Mail Studio is a separate page, so hand it the colours of the chosen style.
    const host = getComputedStyle(frameRef.current);
    for (const name of MAIL_TOKENS) { const value = host.getPropertyValue(name).trim(); if (value) doc.documentElement.style.setProperty(name, value); }
  }, [light]);
  useLayoutEffect(syncTheme, [syncTheme]);
  useEffect(() => {
    const frame = frameRef.current?.closest(".ll-frame");
    if (!frame) return undefined;
    const watch = new MutationObserver(syncTheme);
    watch.observe(frame, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, [syncTheme]);
  const [ready, setReady] = useState(0);
  const [session, setSession] = useState(null);
  const source = new URL("/bulk-mail/index.html", window.location.href).href;
  const targetOrigin =
    window.location.origin === "null" ? "app://local" : window.location.origin;

  // Loading the iframe can finish before React registers the child listener.
  // Wait for a signal from this exact frame at the same origin.
  useLayoutEffect(() => {
    const onReady = (event) => {
      if (
        event.origin !== targetOrigin ||
        event.source !== frameRef.current?.contentWindow ||
        event.data?.source !== "lotlens-mail" ||
        event.data?.type !== "bulk-mail-ready"
      )
        return;
      setReady((n) => n + 1);
    };
    window.addEventListener("message", onReady);
    return () => window.removeEventListener("message", onReady);
  }, [targetOrigin]);

  useEffect(() => {
    let active = true;
    if (!supabase) return undefined;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setSession(data.session);
      })
      .catch(() => {});
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, next) => {
      if (active) setSession(next);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!ready || !session?.access_token || !session.refresh_token) return;
    frameRef.current?.contentWindow?.postMessage(
      {
        source: "lotlens-shell",
        type: "bulk-mail-session",
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        },
      },
      targetOrigin,
    );
  }, [ready, session, targetOrigin]);

  return (
    <div className="bulk-mail-embed-shell">
      <div className="bulk-mail-embed-toolbar">
        <button type="button" className="btn ghost sm" onClick={onBack}>
          Home
        </button>
        <div>
          <b>Mail Studio</b>
          <small>RTHC mail workspace</small>
        </div>
      </div>
      <iframe
        ref={frameRef}
        onLoad={syncTheme}
        title="Mail Studio"
        src={source}
      />
    </div>
  );
}

/* =========================================
   ROOT APPLICATION
========================================= */

const THEME_NAMES = ["system", "light", "dark"];
// 8.2.x briefly stored the Luxe style inside the theme as "luxe-light" or "luxe-dark".
const stored = () => { const t = localStorage.getItem("ll-appearance") || "", m = /^luxe-(light|dark)$/.exec(t); return m ? { theme: m[1], look: "luxe" } : { theme: THEME_NAMES.includes(t) ? t : "dark", look: STYLE_NAMES.includes(localStorage.getItem("ll-style")) ? localStorage.getItem("ll-style") : "classic" }; };
export default function App() {
  const [theme, setTheme] = useState(() => stored().theme),
    [look, setLook] = useState(() => stored().look),
    [density, setDensity] = useState(() => (localStorage.getItem("ll-density") === "compact" ? "compact" : "comfortable")),
    [system, setSystem] = useState(() => window.matchMedia("(prefers-color-scheme: light)").matches);
  useEffect(() => {
    const m = window.matchMedia("(prefers-color-scheme: light)"),
      f = () => setSystem(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  const light = theme === "system" ? system : theme === "light";
  useEffect(() => localStorage.setItem("ll-appearance", theme), [theme]);
  useEffect(() => localStorage.setItem("ll-style", look), [look]);
  useEffect(() => localStorage.setItem("ll-density", density), [density]);
  useEffect(() => void window.desktop?.action(light ? "light" : "dark"), [light]);
  return (
    <div className={"ll-frame " + (light ? "day" : "night") + (look !== "classic" ? " " + look : "") + (density === "compact" ? " compact" : "")}>
      <WindowBar />
      <div className="ll-stage">
        <Appearance.Provider value={{ light, toggle: () => setTheme(light ? "dark" : "light") }}>
          <AuthGate>{(auth) => <ApplicationSelector key={auth.user.id} {...{ auth, light, theme, setTheme, look, setLook, density, setDensity }} />}</AuthGate>
        </Appearance.Provider>
      </div>
    </div>
  );
}
