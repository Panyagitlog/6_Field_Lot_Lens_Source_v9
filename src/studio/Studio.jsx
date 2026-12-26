import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
} from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  FileSpreadsheet,
  ListChecks,
  Printer,
  Star,
  X,
  ShieldCheck,
  PanelRight,
  LockKeyhole,
} from "lucide-react";

export const Studio = createContext(null);
export const Appearance = createContext(null);
// Store operation counts and tool names in memory for the signed-in session.
// Do not retain raw progress objects, paths, inputs, identities, or errors.
export function createActivity(note) {
  let app = "desktop",
    data = { items: [], live: null },
    listeners = new Set();
  const set = (next) => {
    data = next;
    for (const f of listeners) f();
  };
  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    current: () => data,
    event(title, kind = "open", id = null) {
      const item = { title, kind, id, at: Date.now() };
      set({ ...data, items: [item, ...data.items].slice(0, 24) });
      // Tool names and outcomes only. Titles never contain names, paths or values.
      note?.({ app: id || app, action: kind === "open" ? "Open application" : title, result: { success: "success", error: "failed" }[kind] || "info" });
      if (kind === "open" && id) app = id;
    },
    tick(p) {
      set({
        ...data,
        live: p
          ? { done: p.done, total: p.total, speed: p.speed, mode: p.mode }
          : null,
      });
    },
  };
}
export function Drawer({
  title,
  eyebrow,
  children,
  close,
  footer,
  icon: Icon = PanelRight,
}) {
  const modal = useRef(null);
  useEffect(() => {
    const el = modal.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={modal}
      aria-label={title}
      className="st-drawer"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (
          e.currentTarget === e.target &&
          e.clientX < e.currentTarget.getBoundingClientRect().left
        )
          close();
      }}
    >
      <header>
        <i>
          <Icon size={21} />
        </i>
        <div>
          <small className="st-caption">{eyebrow}</small>
          <h2>{title}</h2>
        </div>
        <button className="ctl quiet" aria-label="Close panel" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="st-scroll">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
export function Empty({ title, detail, icon: Icon = Star, action, button }) {
  return (
    <div className="st-empty">
      <Icon size={24} />
      <b>{title}</b>
      <p>{detail}</p>
      {action && (
        <button className="ctl primary" onClick={action}>
          {button}
          <ArrowRight size={15} />
        </button>
      )}
    </div>
  );
}
export class WorkspaceBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <Empty
        title="This view could not open"
        detail="Retry this view or use Home to return to your workspace."
        icon={CircleAlert}
        button="Retry view"
        action={() => this.setState({ failed: false })}
      />
    ) : (
      this.props.children
    );
  }
}

// Forward a single shortcut from local module documents. No inputs or frame messages are copied.
export function useFrameKeys(ref, enabled) {
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    let doc;
    const forward = (e) => {
      if (
        e.defaultPrevented ||
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== "k" ||
        doc.querySelector("dialog[open]")
      )
        return;
      e.preventDefault();
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "k",
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
        }),
      );
    };
    const connect = () => {
      doc?.removeEventListener("keydown", forward);
      doc = el.contentDocument;
      doc?.addEventListener("keydown", forward);
    };
    connect();
    el.addEventListener("load", connect);
    return () => {
      el.removeEventListener("load", connect);
      doc?.removeEventListener("keydown", forward);
    };
  }, [ref, enabled]);
}

// Only copy numeric document counts. Progress messages can contain filenames.
export function useDocumentActivity(running, progress) {
  const feed = useContext(Studio);
  const done = progress?.index,
    total = progress?.total;
  useEffect(() => {
    if (running && Number.isFinite(done) && Number.isFinite(total))
      feed?.tick({ done, total });
  }, [feed, running, done, total]);
  useEffect(() => {
    if (!running) return;
    return () => {
      const live = feed?.current().live;
      if (live) feed.event("Processing ended · " + Math.min(live.done + 1, live.total) + " of " + live.total + " documents", "info");
      feed?.tick(null);
    };
  }, [feed, running]);
}
