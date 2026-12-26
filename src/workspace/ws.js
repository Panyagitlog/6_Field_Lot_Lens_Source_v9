import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";

/** Call one permission-checked desktop operation. */
export async function ws(op, args = {}) {
  if (!window.workspace) throw Error("This feature needs the desktop application.");
  const r = await window.workspace.call(op, args);
  if (!r?.ok) throw Object.assign(Error(r?.error || "The operation failed."), { code: r?.code });
  return r.data;
}
export const Ws = createContext(null);
const active = (j) => ["queued", "running", "stopping"].includes(j.status);
export { active as isActive };

/** One store per signed-in employee. It holds real events from the desktop process and nothing simulated. */
export function createWorkspace() {
  let data = { boot: null, error: "", jobs: [], scan: null, health: null, output: "", notices: [], revision: 0, connect: null, connectError: null, connectRev: 0, connectGo: null, outgoing: [] };
  const listeners = new Set(),
    set = (patch) => {
      data = { ...data, ...patch };
      for (const f of listeners) f();
    };
  const notice = (n) => set({ notices: [{ id: crypto.randomUUID(), at: Date.now(), read: false, tone: "info", ...n }, ...data.notices].slice(0, 60) });
  let waiting = 0,
    again = false,
    asking = 0;
  /** The running LectureFlow lecture, for the indicator in the main bar. Several events close together cause one read. */
  const live = () => {
    if (!data.boot?.permissions.lectureflow || asking) return;
    asking = setTimeout(async () => { asking = 0; try { set({ lfLive: await ws("lectureflow.live") }); } catch { /* Signed out or offline: keep the last state. */ } }, 250);
  };
  /** Read the Connect state again. Several events close together cause one read. */
  const refresh = () => {
    if (!data.boot?.permissions.connect || !data.boot.config.workspace) return;
    if (waiting) return void (again = true);
    waiting = setTimeout(async () => {
      try {
        set({ connect: await ws("connect.state"), connectError: null, connectRev: data.connectRev + 1 });
      } catch (e) {
        set({ connectError: { message: e.message, code: e.code } });
      }
      waiting = 0;
      if (again) (again = false), refresh();
    }, 90);
  };
  const api = {
    refresh,
    goConnect: (go) => set({ connectGo: go }),
    /** Send now, or copy the files first and send when they are verified. A failed message stays visible until the employee decides. */
    async sendMessage(m) {
      if (!m.paths?.length) return ws("connect.send", m);
      const key = m.key || crypto.randomUUID(),
        put = (x) => set({ outgoing: [...data.outgoing.filter((o) => o.key !== key), ...(x ? [x] : [])] }),
        item = { ...m, key, at: Date.now(), error: "" };
      put(item);
      try {
        const { key: _, at: _a, error: _e, names: _n, ...args } = item;
        const id = await ws("connect.send", args);
        put(null);
        return id;
      } catch (e) {
        put({ ...item, error: e.message });
      }
    },
    dropMessage: (key) => set({ outgoing: data.outgoing.filter((o) => o.key !== key) }),
    subscribe: (f) => (listeners.add(f), () => listeners.delete(f)),
    current: () => data,
    goVox: () => set({ voxGo: null }),
    goWhatsApp: () => set({ whatsappGo: false }),
    goLectureFlow: () => set({ lfGo: null }),
    notice,
    read: () => set({ notices: data.notices.map((n) => ({ ...n, read: true })) }),
    clear: () => set({ notices: [] }),
    async load() {
      try {
        const boot = await ws("bootstrap");
        set({ boot, jobs: boot.jobs, scan: boot.scan, output: boot.output, error: "" });
        live();
        api.check();
        refresh();
      } catch (e) {
        set({ error: e.message });
      }
    },
    async check() {
      try {
        set({ health: await ws("health") });
      } catch {
        /* The next check reports the state. */
      }
    },
    async pickOutput() {
      const output = await ws("output.pick");
      set({ output });
      return output;
    },
    async workspaceOutput() {
      set({ output: await ws("output.workspace") });
    },
    start() {
      const off = window.workspace?.onEvent(({ type, data: d }) => {
        if (type === "job") {
          const i = data.jobs.findIndex((j) => j.id === d.id);
          set({ jobs: i < 0 ? [d, ...data.jobs] : data.jobs.map((j) => (j.id === d.id ? d : j)) });
        } else if (type === "job-removed") set({ jobs: data.jobs.filter((j) => j.id !== d.id) });
        else if (type === "scan") set({ scan: d ? { ...d } : null });
        else if (type === "finished") {
          if (d.status !== "cancelled") notice({ title: d.title, detail: d.error || d.summary || "Finished", tone: d.status === "done" ? "success" : "error", job: d.id });
          api.check();
        } else if (type === "scan-done") {
          notice(d.ok ? { title: d.state === "stopped" ? "Scan stopped" : "Index updated", detail: d.found != null ? d.found.toLocaleString("en-IN") + " files, " + (d.indexed ?? 0).toLocaleString("en-IN") + " read" : "", tone: "success", app: "datahub" } : { title: "Index scan failed", detail: d.error, tone: "error", app: "datahub" });
          set({ revision: data.revision + 1 });
          api.check();
        } else if (type === "hub-changed") set({ revision: data.revision + 1 });
        else if (type === "health") api.check();
        else if (type === "connect-changed" || type === "connect-fault") refresh();
        else if (type === "connect-transfers") data.connect && set({ connect: { ...data.connect, transfers: d } });
        else if (type === "legal") set({ legal: (data.legal || 0) + 1 });
        else if (type === "vox") set({ vox: (data.vox || 0) + 1 });
        else if (type === "data") set({ data: (data.data || 0) + 1 });
        // Master Sync Studio: a counter for page refresh (not for progress), and the recent events for the live monitor. Publish and error also become notices.
        else if (type === "sync") {
          set({ sync: (data.sync || 0) + (d?.type === "progress" ? 0 : 1), syncLog: [{ ...d, at: d?.at || Date.now() }, ...(data.syncLog || [])].slice(0, 300) });
          if (d?.type === "published" || d?.type === "error") notice({ title: d.type === "published" ? "Master workbook published" : "Master Sync problem", detail: d.text || "", tone: d.type === "published" ? "success" : "error", app: "connect", go: { tab: "sync", project: d.id, view: "live" } });
        }
        else if (type === "vox-live") window.dispatchEvent(new window.CustomEvent("vox-live", { detail: d }));
        else if (type === "vox-open") set({ voxGo: d });
        else if (type === "legal-live") set({ legalLive: d });
        else if (type === "whatsapp") set({ whatsapp: (data.whatsapp || 0) + 1 });
        else if (type === "whatsapp-open") set({ whatsappGo: true });
        // LectureFlow: page refresh, the running lecture for the main bar, opening Live Studio, notices and the completion window.
        else if (type === "lectureflow") { set({ lectureflow: (data.lectureflow || 0) + 1 }); live(); }
        else if (type === "lectureflow-open") set({ lfGo: d || { tab: "live" } });
        else if (type === "lectureflow-done") { set({ lfDone: d.session }); live(); }
        else if (type === "lectureflow-notice") { notice({ title: d.title, detail: d.body, tone: "error", app: "lectureflow", go: { tab: "live" } }); chime(); }
        // Exam Tracker: a screenshot taken from a tracked WhatsApp group has been read.
        else if (type === "exam-notice") { notice({ title: d.title, detail: d.text, tone: d.ok ? "success" : "error", app: "exam" }); chime(); }
        else if (type === "whatsapp-notice") {
          notice({ title: d.title, detail: d.body, tone: /sent$/.test(d.title) ? "success" : "error", app: "whatsapp", go: { tab: "history" } });
          chime();
        } else if (type === "connect-open") set({ connectGo: d });
        else if (type === "connect-notice") {
          notice({ title: { announcement: "Announcement from " + d.from, mention: d.from + " mentioned you", due: "Task reminder", decision: "Review decision", review: "Review requested by " + d.from, task: "Task from " + d.from }[d.kind] || d.from + " in " + d.name, detail: d.preview || !["message", "mention", "file"].includes(d.kind) ? d.text : d.kind === "file" ? "Shared a file" : "New message", app: "connect", go: { conv: d.conv, id: d.id, kind: d.kind }, quiet: d.quiet });
          if (d.sound && !d.quiet && document.hasFocus()) chime();
          refresh();
        }
      });
      api.load();
      const timer = setInterval(() => !document.hidden && api.check(), 60000);
      return () => {
        off?.();
        clearInterval(timer);
      };
    },
  };
  return api;
}
/** Two soft notes, made here so no sound file is needed. */
function chime() {
  try {
    const a = new window.AudioContext(),
      t = a.currentTime;
    for (const [f, at] of [[659, 0], [880, 0.09]]) {
      const o = a.createOscillator(),
        g = a.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(0.06, t + at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.28);
      o.connect(g).connect(a.destination);
      o.start(t + at);
      o.stop(t + at + 0.3);
    }
    setTimeout(() => a.close(), 700);
  } catch {
    /* No audio device. */
  }
}
export function useWorkspace() {
  const s = useContext(Ws);
  return [useSyncExternalStore(s.subscribe, s.current), s];
}
/** Load data for a screen with loading and error states. */
export function useLoad(fn, deps) {
  const [s, set] = useState({ loading: true, data: null, error: "" }),
    [n, again] = useState(0);
  useEffect(() => {
    let live = true;
    set((x) => ({ ...x, loading: true, error: "" }));
    fn().then((data) => live && set({ loading: false, data, error: "" }), (e) => live && set({ loading: false, data: null, error: e.message, code: e.code }));
    return () => {
      live = false;
    };
  }, [...deps, n]);
  return { ...s, reload: () => again((x) => x + 1) };
}
export const bytes = (n) => (n == null ? "" : n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(n < 104857600 ? 2 : 1) + " MB" : (n / 1073741824).toFixed(2) + " GB");
export const count = (n, one, many) => Number(n || 0).toLocaleString("en-IN") + " " + (n === 1 ? one : many || one + "s");
export const when = (t) => {
  const d = new Date(t),
    s = (Date.now() - d) / 1000;
  if (s < 60) return "Just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  const clock = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? "Today, " + clock : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) + ", " + clock;
};
export const span = (ms) => (ms < 1000 ? "under 1 s" : ms < 60000 ? Math.round(ms / 1000) + " s" : Math.floor(ms / 60000) + " min " + Math.round((ms % 60000) / 1000) + " s");
export const base = (p) => String(p || "").split(/[\\/]/).pop();
export const folder = (p) => String(p || "").replace(/[\\/][^\\/]*$/, "");

/** Recent documents: paths only, kept for this employee on this computer. The desktop checks access on every open. */
export function recentFiles(user) {
  const k = "lotlens." + user + ".documents";
  const get = () => {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      return Array.isArray(v) ? v.filter((x) => typeof x?.path === "string").slice(0, 20) : [];
    } catch {
      return [];
    }
  };
  return {
    get,
    add(path) {
      try {
        localStorage.setItem(k, JSON.stringify([{ path, at: Date.now() }, ...get().filter((x) => x.path !== path)].slice(0, 20)));
        window.dispatchEvent(new Event("ll:recent"));
      } catch {
        /* Storage is full or off. Recents are optional. */
      }
    },
    clear() {
      localStorage.removeItem(k);
      window.dispatchEvent(new Event("ll:recent"));
    },
  };
}
