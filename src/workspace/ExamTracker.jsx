import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Problem } from "./parts.jsx";
import { ws } from "./ws.js";

/**
 * DMCFS Exam Tracker inside the Lot Lens window (modules/exam-tracker). Its screens are a native view laid over the box
 * below, like the meeting view of LectureFlow. Leaving this page hides the view; reading screenshots and tracking
 * WhatsApp groups go on in the background, and new results appear among the Lot Lens notices.
 */
export default function ExamTracker({ light }) {
  const box = useRef(null), lightRef = useRef(light);
  const [error, setError] = useState(""), [ready, setReady] = useState(false);
  lightRef.current = light;
  const start = async () => {
    setError("");
    try { await ws("exam.open"); setReady(true); } catch (e) { setError(e.message); }
  };
  useEffect(() => { start(); }, []);
  useEffect(() => { if (ready) ws("exam.place", { rect: null, light }).catch(() => {}); }, [light]);
  useEffect(() => {
    if (!ready) return;
    const e = box.current;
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
      // A Lot Lens menu or dialog is above: the native view steps aside, as it would cover them.
      const covered = window.llViewCovered || document.querySelector("dialog[open]");
      const rect = !covered && bottom - top > 80 && right - left > 120 ? { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) } : null;
      const k = JSON.stringify(rect);
      if (k !== last) { last = k; ws("exam.place", { rect, light: lightRef.current }).catch(() => {}); }
    };
    const ask = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const seen = new ResizeObserver(ask);
    seen.observe(e);
    seen.observe(document.documentElement);
    window.addEventListener("resize", ask);
    window.addEventListener("ll:view-cover", ask);
    document.addEventListener("scroll", ask, true);
    const timer = setInterval(ask, 400);
    ask();
    return () => {
      seen.disconnect(); clearInterval(timer); cancelAnimationFrame(frame);
      window.removeEventListener("resize", ask); window.removeEventListener("ll:view-cover", ask); document.removeEventListener("scroll", ask, true);
      ws("exam.place", { rect: null }).catch(() => {});
    };
  }, [ready]);
  return (
    <section className="et-host">
      {error && <Problem text={error} retry={start} />}
      <div ref={box} className="et-box" aria-label="Exam Tracker">
        {!ready && !error && <div className="et-wait"><Loader2 className="spin" size={22} /><span>Opening Exam Tracker…</span></div>}
      </div>
    </section>
  );
}
