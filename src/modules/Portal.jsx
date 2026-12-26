import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import {
  Globe,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  House,
  X,
  Plus,
  Minus,
  Maximize2,
  Minimize2,
  ExternalLink,
  PanelLeft,
  TriangleAlert,
  LoaderCircle,
  AppWindow,
} from "lucide-react";
import "./portal.css";
const api = window.lotTools;
const message = (error) =>
  String(error?.message || error).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    "",
  );
const viewport = (box) => {
  if (!box) return null;
  let { left, top, right, bottom } = box.getBoundingClientRect();
  const clip = box.closest(".ll-browser").getBoundingClientRect();
  left = Math.max(0, left, clip.left);
  top = Math.max(0, top, clip.top);
  right = Math.min(right, window.innerWidth, clip.right);
  bottom = Math.min(bottom, window.innerHeight, clip.bottom);
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
};
export default function Portal({
  active,
  setActive,
  busy,
  onError,
  setPortalReady,
}) {
  const box = useRef(null),
    shell = useRef(null),
    sync = useRef(null);
  const [tabs, setTabs] = useState([]),
    [full, focus] = useState(false),
    [hide, hideFiles] = useState(null);
  const [manual, setManual] = useState(null),
    [zoom, showZoom] = useState(100);
  const [err, problem] = useState(""),
    [hint, explain] = useState("");
  const current = tabs.find((t) => t.active);
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width:1100px)").matches,
  );
  const [retry, attempt] = useState(0);
  useEffect(() => {
    const m = window.matchMedia("(max-width:1100px)");
    const sync = () => setCompact(m.matches);
    sync();
    m.addEventListener("change", sync);
    return () => m.removeEventListener("change", sync);
  }, []);
  const collapsed = active && (hide ?? compact);
  const mode = useRef(manual);
  mode.current = manual;
  const loading = active && (!current || current.phase === "loading") && !err;
  const issue = err || current?.issue;
  useEffect(() => {
    setPortalReady(!!active && !issue && current?.phase === "ready");
  }, [active, current, issue, setPortalReady]);
  useLayoutEffect(() => {
    if (!active) {
      focus(false);
      hideFiles(null);
      setTabs([]);
      problem("");
      explain("");
      return;
    }
    let live = true,
      fr = 0,
      opening = true,
      last = "",
      lastZoom = 0;
    const fail = (e) => {
      if (live) (opening ? problem : explain)(message(e));
    };
    const offTabs = api.portalTabs((next) => {
      if (live) setTabs(next);
    });
    const offError = api.portalError((e) => {
      if (live) explain(message(e));
    });
    const escape = () => focus(false);
    const offKey = api.portalKey?.((action) => {
      if (action === "escape") escape();
      if (action === "fit") setManual(null);
      if (action === "palette") {
        escape();
        window.dispatchEvent(new window.CustomEvent("ll:sidh-find"));
      }
    });
    const key = (e) => {
      if (e.key === "Escape") escape();
      if (e.ctrlKey && e.shiftKey && e.code === "Digit0") {
        e.preventDefault();
        setManual(null);
      }
    };
    // DOM coordinates remain fractional until Electron converts both edges.
    // Observe movement and clipping as well as size. No busy polling.
    const flush = () => {
      if (!live || opening) return;
      const b = viewport(box.current);
      if (!b) return;
      const stamp = JSON.stringify([
        b,
        window.devicePixelRatio,
        window.innerWidth,
        window.innerHeight,
      ]);
      if (stamp !== last) {
        last = stamp;
        api.position(b).catch(fail);
      }
      const percent =
        mode.current ??
        Math.max(72, Math.min(100, Math.floor((b.width / 1200) * 100)));
      if (percent !== lastZoom && b.width > 1) {
        lastZoom = percent;
        showZoom(percent);
        api.portalZoom(percent / 100).catch(fail);
      }
    };
    const schedule = () => {
      if (live && !fr)
        fr = requestAnimationFrame(() => {
          fr = 0;
          flush();
        });
    };
    sync.current = schedule;
    const observer = new ResizeObserver(schedule);
    for (const el of [
      box.current,
      shell.current,
      document.querySelector(".ll-top"),
      document.querySelector(".ll-deck"),
      document.querySelector(".ll-title"),
    ])
      if (el) observer.observe(el);
    const events = ["resize", "scroll", "transitionend", "animationend"];
    events.forEach((e) => window.addEventListener(e, schedule, true));
    window.addEventListener("keydown", key);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    const start = async () => {
      const b = viewport(box.current);
      if (!b || b.width < 1 || b.height < 1)
        throw Error("Enlarge the window to show the SIDH panel.");
      await api.portal(b);
      opening = false;
      if (live) flush();
    };
    start().catch(fail);
    return () => {
      live = false;
      sync.current = null;
      cancelAnimationFrame(fr);
      observer.disconnect();
      events.forEach((e) => window.removeEventListener(e, schedule, true));
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("keydown", key);
      offKey?.();
      offTabs();
      offError();
      api.closePortal().catch(() => {});
    };
  }, [active, retry]);
  useLayoutEffect(() => {
    const selected = shell.current?.querySelector(
      ".sid-tab[aria-pressed=true]",
    );
    if (selected) {
      const strip = selected.parentElement.parentElement;
      if (
        selected.offsetLeft < strip.scrollLeft ||
        selected.offsetLeft + selected.offsetWidth >
          strip.scrollLeft + strip.clientWidth
      )
        strip.scrollLeft = selected.offsetLeft;
    }
    sync.current?.();
  }, [tabs, full, collapsed, manual, hint]);
  function launch() {
    onError("");
    explain("");
    problem("");
    setActive(true);
  }
  async function action(kind, id = current?.id) {
    explain("");
    try {
      if (kind === "browser") {
        await api.portalTab(kind);
        explain(
          "Browser sessions are separate. Use the embedded portal for candidate checks.",
        );
        return;
      }
      if (err && kind === "reload") {
        problem("");
        attempt((n) => n + 1);
        return;
      }
      await api.portalTab(kind, id);
      sync.current?.();
    } catch (e) {
      if (kind === "reload" && issue) problem(message(e));
      else explain(message(e));
    }
  }
  const button = (
    title,
    Icon,
    click,
    disabled = false,
    label = null,
    pressed = undefined,
  ) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      onClick={click}
      disabled={disabled}
    >
      <Icon size={15} />
      {label && <span>{label}</span>}
    </button>
  );
  return (
    <section
      ref={shell}
      className={
        "ll-browser sid-browser" +
        (active ? " sid-active" : "") +
        (full && active ? " sid-full" : "") +
        (collapsed ? " sid-wide" : "")
      }
      aria-label="Skill India Digital portal"
    >
      {active && (
        <>
          <div className="sid-tabs">
            <div className="sid-strip" aria-label="Browser tabs">
              {tabs.map(({ id, title, active: selected }, i) => (
                <div className="sid-tab-shell" key={id}>
                  <button
                    className="sid-tab"
                    disabled={busy}
                    title={title}
                    aria-pressed={selected}
                    onClick={() => action("select", id)}
                  >
                    <Globe size={14} />
                    <span>{title || "Skill India Digital"}</span>
                  </button>
                  {tabs.length > 1 &&
                    button(
                      "Close tab " + (i + 1),
                      X,
                      () => action("close", id),
                      busy,
                    )}
                </div>
              ))}
            </div>
            {button(
              "New tab",
              Plus,
              () => action("new"),
              busy || !current || tabs.length >= 6,
            )}
            <span className="sid-space" />
            {button(
              collapsed ? "Show files" : "Hide files",
              PanelLeft,
              () => hideFiles(!collapsed),
              full,
              collapsed ? "Show files" : "Hide files",
            )}
            {button(
              full ? "Exit focus" : "Focus mode",
              full ? Minimize2 : Maximize2,
              () => focus(!full),
              false,
              full ? "Exit focus" : "Focus mode",
            )}
            {button(
              "Close portal",
              X,
              () => setActive(false),
              busy,
              "Close portal",
            )}
          </div>
          <div className="sid-controls">
            {button(
              "Back",
              ArrowLeft,
              () => action("back"),
              busy || !current?.back,
            )}
            {button(
              "Forward",
              ArrowRight,
              () => action("forward"),
              busy || !current?.forward,
            )}
            {button(
              "Reload portal",
              RotateCw,
              () => action("reload"),
              busy || !current,
            )}
            {button("SIDH home", House, () => action("home"), busy || !current)}
            <span className="sid-domain">skillindiadigital.gov.in</span>
            <span className="sid-space" />
            {button(
              "Zoom out",
              Minus,
              () => setManual(Math.max(25, zoom - 10)),
              zoom <= 25,
            )}
            <button
              title="Reset page zoom to 100%"
              aria-label="Reset page zoom"
              className="sid-zoom"
              onClick={() => setManual(100)}
            >
              {zoom}%
            </button>
            {button(
              "Zoom in",
              Plus,
              () => setManual(Math.min(150, zoom + 10)),
              zoom >= 150,
            )}
            <button
              aria-pressed={manual === null}
              onClick={() => setManual(null)}
            >
              Auto-fit
            </button>
            {window.desktop?.development &&
              button(
                "Developer tools",
                AppWindow,
                () => api.portalTools().catch((e) => explain(message(e))),
                busy,
              )}
            {button(
              "Open official site in browser",
              ExternalLink,
              () => action("browser"),
              busy,
            )}
          </div>
        </>
      )}
      {hint && (
        <div className="sid-hint" role="status">
          {hint}
          {button("Dismiss", X, () => explain(""))}
        </div>
      )}
      <div className="ll-portal" ref={box} aria-busy={loading}>
        {!active ? (
          <div className="sid-start">
            <div className="sid-emblem">
              <Globe size={30} />
            </div>
            <strong>Skill India Digital</strong>
            <p>
              Sign in and open Batch Details with the mobile search field. You
              can choose your Excel file before or after signing in.
            </p>
            <button className="sid-launch" disabled={busy} onClick={launch}>
              <Globe size={16} />
              Open portal
            </button>
            <small>Closing the portal clears its session.</small>
          </div>
        ) : issue ? (
          <div className="sid-start" role="alert">
            <TriangleAlert size={23} />
            <strong>Portal unavailable</strong>
            <p>
              {issue}
              {current?.code < 0 ? " (" + current.code + ")" : ""}
            </p>
            <div>
              <button
                className="sid-launch"
                disabled={busy}
                onClick={() => action("reload")}
              >
                Retry portal
              </button>
              <button disabled={busy} onClick={() => action("browser")}>
                Open in browser
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="sid-start" role="status">
            <LoaderCircle className="sid-spin" size={26} />
            <strong>Opening Skill India Digital…</strong>
            <p>You can close this tab at any time.</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
