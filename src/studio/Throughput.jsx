import React, { useEffect, useId, useRef, useState } from "react";
import { Activity, Pause, Play, RotateCcw } from "lucide-react";

// Samples come from the existing worker. Keep a small rolling window in this job only.
export default function Throughput({ progress, report, paused }) {
  const id = "wave" + useId().replace(/[^a-z0-9]/gi, "");
  const [samples, setSamples] = useState([]),
    [cursor, inspect] = useState(null);
  const [period, rate] = useState(250),
    [replaying, replay] = useState(false),
    [step, seek] = useState(-1);
  const start = useRef(null),
    graph = useRef(null);
  useEffect(() => {
    if (report || paused || !progress || !Number.isFinite(progress.speed))
      return;
    const now = performance.now();
    start.current ??= now;
    const sample = {
      speed: progress.speed,
      done: progress.done,
      ms: now - start.current,
    };
    setSamples((list) => [...list.slice(-119), sample]);
  }, [report, progress, paused]);
  useEffect(() => {
    if (!replaying) return;
    if (step >= samples.length - 1) {
      replay(false);
      return;
    }
    const timer = setTimeout(() => seek((i) => i + 1), period);
    return () => clearTimeout(timer);
  }, [step, replaying, samples.length, period]);
  const visible = step >= 0 ? samples.slice(0, step + 1) : samples;
  const n = visible.length;
  const ceiling = Math.max(1, ...samples.map((s) => s.speed)) * 1.1;
  const last = visible[n - 1];
  const current = cursor == null ? n - 1 : Math.max(0, Math.min(cursor, n - 1));
  const hovered = visible[current];
  const x = (i) => (n <= 1 ? 6 : 6 + (588 * i) / (n - 1)),
    y = (v) => 92 - (v / ceiling) * 84;
  const pts = visible.map(
    (p, i) => x(i).toFixed(1) + "," + y(p.speed).toFixed(1),
  );
  const poly = pts.join(" ");
  const inspectAt = (e) => {
    if (!n || (e.pointerType === "touch" && e.type === "pointermove")) return;
    const rect = graph.current.getBoundingClientRect();
    inspect(
      Math.round(
        ((((e.clientX - rect.left) / rect.width) * 600 - 6) / 588) * (n - 1),
      ),
    );
  };
  if (report && samples.length < 2) return null;
  return (
    <div
      className="st-meter"
      data-state={report ? "complete" : paused ? "paused" : "live"}
    >
      <header>
        <span>
          <Activity size={15} />
          Throughput
        </span>
        {report ? (
          <div>
            <button
              className="st-action"
              disabled={samples.length < 2}
              onClick={() => {
                inspect(null);
                if (!replaying && (step < 0 || step >= samples.length - 1))
                  seek(0);
                replay(!replaying);
              }}
            >
              {replaying ? (
                <Pause size={13} />
              ) : step >= 0 && step < samples.length - 1 ? (
                <Play size={13} />
              ) : (
                <RotateCcw size={13} />
              )}
              {replaying
                ? "Pause replay"
                : step >= 0 && step < samples.length - 1
                  ? "Resume replay"
                  : "Replay graph"}
            </button>
            <select
              aria-label="Graph replay speed"
              value={period}
              onChange={(e) => rate(+e.target.value)}
            >
              <option value="500">2 samples/s</option>
              <option value="250">4 samples/s</option>
              <option value="125">8 samples/s</option>
            </select>
          </div>
        ) : (
          <span className="st-status">{paused ? "Paused" : "Live"}</span>
        )}
      </header>
      {n > 0 ? (
        <>
          <div
            className="st-plot"
            ref={graph}
            role="slider"
            tabIndex={0}
            aria-label="Inspect throughput"
            aria-valuemin={1}
            aria-valuemax={n}
            aria-valuenow={current + 1}
            aria-valuetext={
              hovered.speed.toFixed(1) +
              " records per second, " +
              hovered.done +
              " processed"
            }
            onPointerDown={inspectAt}
            onPointerMove={inspectAt}
            onPointerLeave={() => inspect(null)}
            onBlur={() => inspect(null)}
            onKeyDown={(e) => {
              const choices = {
                ArrowLeft: Math.max(0, current - 1),
                ArrowRight: Math.min(n - 1, current + 1),
                Home: 0,
                End: n - 1,
                Escape: null,
              };
              if (Object.hasOwn(choices, e.key)) {
                e.preventDefault();
                inspect(choices[e.key]);
              }
            }}
          >
            <svg
              viewBox="0 0 600 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="currentColor" stopOpacity=".29" />
                  <stop
                    offset="1"
                    stopColor="currentColor"
                    stopOpacity=".015"
                  />
                </linearGradient>
              </defs>
              {[13, 39, 65, 92].map((v) => (
                <path
                  key={v}
                  d={"M6 " + v + "h588"}
                  stroke="var(--edge)"
                  strokeDasharray="4 5"
                />
              ))}
              <polygon
                points={`6,92 ${poly} ${x(n - 1)},92`}
                fill={"url(#" + id + ")"}
              />
              <polyline
                vectorEffect="non-scaling-stroke"
                points={poly}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <path
                d={"M" + x(current) + " 1v91"}
                stroke="currentColor"
                strokeDasharray="3 3"
                opacity=".7"
              />
            </svg>
            <i
              style={{
                left: x(current) / 6 + "%",
                top: y(hovered.speed) + "%",
              }}
            />
          </div>
          <div className="st-axis">
            <b>
              {hovered.speed.toLocaleString("en-IN", {
                maximumFractionDigits: 1,
              })}{" "}
              rows/s
            </b>
            <span>
              {hovered.done.toLocaleString("en-IN")} rows ·{" "}
              {(hovered.ms / 1000).toFixed(1)}s
            </span>
            <span>
              {cursor !== null
                ? "Inspecting"
                : replaying
                  ? "Replay"
                  : report
                    ? "Last sample"
                    : "Latest"}{" "}
              · {(last.ms / 1000).toFixed(1)}s
            </span>
          </div>
        </>
      ) : (
        <div className="st-meter-empty" role="status">
          Waiting for the first progress sample…
        </div>
      )}
    </div>
  );
}
