import Throughput from "../studio/Throughput.jsx";
import React, { useEffect, useMemo, useState } from "react";
import {
  Printer,
  FileDown,
  Download,
  ArrowLeft,
  ChevronRight,
  Check,
  Pause,
  Play,
  Square,
  FolderOpen,
  RotateCw,
  FileCheck2,
  TriangleAlert,
} from "lucide-react";
import { Preview, Modal, num } from "./Review.jsx";
const outputs = {
  combined: "Combined PDF",
  individual: "Individual PDFs",
  zip: "ZIP of individual PDFs",
  company: "PDF per client company",
  site: "PDF per site",
  register: "Combined Excel register",
  print: "Print payslips",
  template: "Filled Excel template",
  errors: "Excel error report",
};
export default function Export({
  rows,
  selected,
  current,
  run,
  step,
  printFirst,
  initialScope,
}) {
  const [mode, choose] = useState(printFirst ? "print" : "combined");
  const [scope, scopeTo] = useState(
      initialScope || (selected.size ? "selected" : "all"),
    ),
    [size, resize] = useState("250"),
    [custom, setCustom] = useState(100);
  const [batchNo, setBatch] = useState(1),
    [from, start] = useState(1),
    [to, end] = useState(rows.length);
  const [index, move] = useState(0),
    [confirm, ask] = useState(false);
  const [printerState, setPrinterState] = useState("loading"),
    [query, requery] = useState(0);
  const [printers, setPrinters] = useState([]),
    [printer, pick] = useState(""),
    [copies, copy] = useState(1),
    [paper, paperSize] = useState("A4");
  const batch = size === "custom" ? Number(custom) : Number(size);
  const valid = Number.isInteger(batch) && batch >= 1 && batch <= 10000,
    printing = mode === "print",
    total = Math.ceil(rows.length / (valid ? batch : 250));
  const group = Math.min(batchNo, total);
  useEffect(() => {
    let active = true;
    if (printing) {
      setPrinterState("loading");
      pick("");
      setPrinters([]);
    }
    if (printing)
      window.payroll
        .request({ type: "printers" })
        .then((ps) => {
          if (active) {
            setPrinterState(ps.length ? "ready" : "empty");
            setPrinters(ps);
            pick((ps.find((x) => x.default) || ps[0])?.name || "");
          }
        })
        .catch(() => {
          if (active) {
            setPrinters([]);
            setPrinterState("error");
          }
        });
    return () => {
      active = false;
    };
  }, [printing, query]);
  const source = useMemo(
    () =>
      rows.filter(
        (r) =>
          scope === "all" ||
          (scope === "selected" && selected.has(r.id)) ||
          (scope === "one" && r.id === current) ||
          (scope === "range" && r.id + 1 >= from && r.id + 1 <= to) ||
          (scope === "batch" &&
            r.id >= (group - 1) * batch &&
            r.id < group * batch),
      ),
    [rows, scope, current, selected, from, to, group, batch],
  );
  const ids = useMemo(
    () => source.filter((r) => r.status === "Ready").map((r) => r.id),
    [source],
  );
  const options = { batch, printer, paper, copies: Number(copies) };
  const amount = ids.length;
  const blocked =
    (scope === "batch" && batchNo > total) ||
    !valid ||
    !amount ||
    (printing &&
      (!printer || !Number.isInteger(+copies) || copies < 1 || copies > 99)) ||
    (scope === "range" &&
      (!Number.isInteger(+from) ||
        !Number.isInteger(+to) ||
        +from < 1 ||
        +to > rows.length ||
        +from > +to));
  const label = printing
    ? "Print " + num(amount) + " payslips"
    : "Generate " +
      (mode === "combined" ? "PDF" : mode === "zip" ? "ZIP" : "PDFs");
  return (
    <>
      <div className="pay-columns export">
        <section className="pay-box pay-options">
          <h2>{printing ? "Print settings" : "Export settings"}</h2>
          <div className="pay-switch">
            {[
              ["combined", "Export", FileDown],
              ["print", "Print", Printer],
            ].map(([k, l, I]) => (
              <button
                key={k}
                onClick={() => choose(k)}
                aria-pressed={printing === (k === "print")}
              >
                <I />
                {l}
              </button>
            ))}
          </div>
          {printing ? (
            <>
              <label>
                Printer
                <select value={printer} onChange={(e) => pick(e.target.value)}>
                  {!printers.length && (
                    <option value="">
                      {printerState === "loading"
                        ? "Looking for printers…"
                        : printerState === "error"
                          ? "Printer list unavailable"
                          : "No system printers found"}
                    </option>
                  )}
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {["empty", "error"].includes(printerState) && (
                <div role="alert" className="pay-error">
                  <span>
                    {printerState === "empty"
                      ? "Connect a system printer or export a PDF."
                      : "The printer service did not respond."}
                  </span>
                  <button className="ctl" onClick={() => requery((x) => x + 1)}>
                    Retry printers
                  </button>
                </div>
              )}
              <div className="pay-pair">
                <label>
                  Paper · Portrait
                  <select
                    value={paper}
                    onChange={(e) => paperSize(e.target.value)}
                  >
                    {["A4", "Letter", "Legal"].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Copies
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={copies}
                    onChange={(e) => copy(e.target.value)}
                  />
                </label>
              </div>
            </>
          ) : (
            <label>
              Save as
              <select value={mode} onChange={(e) => choose(e.target.value)}>
                {Object.entries(outputs)
                  .slice(0, 5)
                  .map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="pay-pair">
            <label>
              Record range
              <select
                value={scope}
                onChange={(e) => {
                  scopeTo(e.target.value);
                  move(0);
                }}
              >
                <option value="all">All valid rows</option>
                <option value="one">Current trainee</option>
                <option value="selected">
                  Selected ({num(selected.size)})
                </option>
                <option value="range">Row range</option>
                <option value="batch">By batch</option>
              </select>
            </label>
            <label>
              Batch size
              <select
                value={size}
                onChange={(e) => {
                  resize(e.target.value);
                  setBatch(1);
                  move(0);
                }}
              >
                {[50, 100, 250, 500].map((n) => (
                  <option key={n}>{n}</option>
                ))}
                <option value="custom">Custom</option>
              </select>
            </label>
          </div>
          {size === "custom" && (
            <label>
              Custom size
              <input
                type="number"
                min="1"
                max="10000"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
          )}
          {scope === "range" && (
            <div className="pay-pair">
              <label>
                First row
                <input
                  type="number"
                  min="1"
                  value={from}
                  onChange={(e) => start(e.target.value)}
                />
              </label>
              <label>
                Last row
                <input
                  type="number"
                  value={to}
                  onChange={(e) => end(e.target.value)}
                />
              </label>
            </div>
          )}
          {scope === "batch" && valid && (
            <label>
              Batch {num(group)} of {num(total)} · Rows{" "}
              {num((group - 1) * batch + 1)}–
              {num(Math.min(group * batch, rows.length))}
              <input
                type="number"
                min={1}
                max={total}
                step={1}
                value={batchNo}
                onChange={(e) => {
                  setBatch(Math.max(1, Math.floor(+e.target.value)));
                  move(0);
                }}
                onBlur={() => setBatch(group)}
              />
            </label>
          )}
          <p className="pay-note">
            {num(amount)} valid · {num(source.length - amount)} held for review.{" "}
            {scope === "all" && valid
              ? num(total) + " batches of up to " + num(batch) + ". "
              : ""}
            Ranges follow import order.{" "}
            {printing
              ? "The print queue receives up to 50 pages at a time."
              : mode === "company"
                ? "Grouped by Client Name."
                : ""}
          </p>
          <button
            className="ctl primary large"
            disabled={blocked}
            onClick={() => ask(true)}
          >
            {printing ? <Printer /> : <FileDown />}
            {label}
          </button>
        </section>
        <Preview
          ids={ids}
          rows={rows}
          index={Math.min(index, Math.max(0, ids.length - 1))}
          setIndex={move}
        />
      </div>
      <footer className="pay-actions">
        <button className="ctl" onClick={() => step(1)}>
          <ArrowLeft />
          Review data
        </button>
        <button className="ctl push" onClick={() => run("register")}>
          <Download />
          Combined Excel
        </button>
      </footer>
      {confirm && (
        <Modal
          title={printing ? "Confirm print job" : "Confirm export"}
          close={() => ask(false)}
        >
          <p>
            {outputs[mode]} · {num(amount)} records
          </p>
          <p className="st-scope">
            {
              {
                range: "Rows " + from + "–" + to,
                one: "Current trainee",
                all: "All valid rows",
                selected: "Selected records",
                batch: "Batch " + group + " of " + total,
              }[scope]
            }
            {" · "}
            {num(source.length - amount)} excluded · {num(batch)} per batch
            {printing && " · " + num(amount * Number(copies)) + " pages"}
          </p>
          {printing && (
            <p>
              {printer} · {copies} copies · {paper} portrait
            </p>
          )}
          <p>
            Outputs contain the identifiers entered in Excel.{" "}
            {printing
              ? "Collect the documents from the printer."
              : "Choose a private folder."}
          </p>
          <footer>
            <button className="ctl" onClick={() => ask(false)}>
              Cancel
            </button>
            <button
              className="ctl primary"
              onClick={() => {
                ask(false);
                run(mode, ids, options);
              }}
            >
              {printing ? "Confirm print" : "Choose folder"}
              <ChevronRight />
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
export function Job({ progress: p, report, close, retry, fail }) {
  const [paused, pause] = useState(false),
    [stopping, stop] = useState(false);
  const [working, setWorking] = useState(false),
    [askStop, confirmStop] = useState(false),
    [confirmRetry, askRetry] = useState(false);
  const pct = p?.total ? Math.min(100, (100 * p.done) / p.total) : 0;
  const control = async (a) => {
    if (working || report) return;
    fail("");
    setWorking(true);
    try {
      await window.payroll.control(a);
      pause(a === "pause");
      stop(a === "cancel");
    } catch (e) {
      fail(e.message, () => control(a));
    } finally {
      setWorking(false);
    }
  };
  const ok = report?.status === "completed";
  return (
    <div className="pay-job">
      <section className="pay-box st-jobbox">
        <div
          className={"pay-icon " + (ok ? "success" : !report ? "writing" : "")}
        >
          {!report && (
            <svg
              className="pay-progress-ring"
              viewBox="0 0 72 72"
              aria-hidden="true"
            >
              <circle
                cx="36"
                cy="36"
                r="33"
                fill="none"
                stroke="currentColor"
                pathLength="100"
                strokeDasharray="100"
                strokeDashoffset={100 - pct}
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
          )}
          {report ? ok ? <FileCheck2 /> : <TriangleAlert /> : <FileDown />}
        </div>
        <h2>
          {report
            ? ok
              ? report.mode === "print"
                ? "Sent to printer"
                : "Export complete"
              : report.status === "cancelled"
                ? "Job cancelled"
                : "Job needs attention"
            : stopping
              ? "Stopping…"
              : paused
                ? "Processing paused"
                : outputs[p?.mode] || "Preparing files"}
        </h2>
        <Throughput progress={p} report={report} paused={paused || stopping} />
        {report ? (
          <>
            <p>
              {outputs[report.mode]} · {(report.elapsed / 1000).toFixed(1)}{" "}
              seconds
            </p>
            <div className="job-metrics">
              <span>
                Completed<b>{num(report.done)}</b>
              </span>
              <span>
                Remaining<b>{num(report.retry.length)}</b>
              </span>
              <span>
                {report.mode === "print" ? "Print jobs" : "Files"}
                <b>{num(report.outputs)}</b>
              </span>
            </div>
            {report.folder && (
              <p className="pay-path" title={report.folder}>
                Saved in {report.folder.split(/[\\/]/).pop()}
              </p>
            )}
            {!ok && report.retry.length > 0 && (
              <details className="st-retry">
                <summary>
                  Review {num(report.retry.length)} remaining rows
                </summary>
                <p>Import row numbers, starting at 1</p>
                <div>{report.retry.map((id) => id + 1).join(", ")}</div>
              </details>
            )}
            {!ok && (
              <p>
                Check the destination or printer before retrying. A combined
                file must finish before it can be saved.
              </p>
            )}
            <footer className="pay-actions">
              <button className="ctl" onClick={close}>
                Done
              </button>
              {!!report.retry.length && (
                <button className="ctl" onClick={() => askRetry(true)}>
                  <RotateCw />
                  Retry remaining
                </button>
              )}
              {report.folder && (
                <button
                  className="ctl primary"
                  onClick={async () => {
                    try {
                      if (await window.payroll.request({ type: "open" }))
                        fail(
                          "Unable to open the folder. Check folder permissions and try again.",
                        );
                    } catch {
                      fail(
                        "The folder is unavailable. Check the destination and try again.",
                      );
                    }
                  }}
                >
                  <FolderOpen />
                  Open folder
                </button>
              )}
            </footer>
          </>
        ) : (
          <>
            <p>
              {stopping
                ? "Finishing the current operation…"
                : paused
                  ? "Resume when ready. Completed files are safe."
                  : "Processing locally · Keep this window open"}
            </p>
            <div className="job-progress">
              <b>
                {num(p?.done || 0)} of {num(p?.total || 0)}
              </b>
              <strong>{pct.toFixed(1)}%</strong>
            </div>
            <progress aria-label="Job progress" value={pct} max={100} />
            <div className="job-metrics">
              <span>
                Records / sec<b>{p?.speed?.toFixed(1) || "—"}</b>
              </span>
              <span>
                Time left<b>{p?.eta == null ? "—" : p.eta + "s"}</b>
              </span>
              <span>
                Errors<b>{p?.errors || 0}</b>
              </span>
            </div>
            <footer className="pay-actions">
              <button
                className="ctl"
                disabled={stopping || working}
                onClick={() => control(paused ? "resume" : "pause")}
              >
                {paused ? <Play /> : <Pause />}
                {paused ? "Resume" : "Pause"}
              </button>
              <button
                className="ctl"
                disabled={stopping || working}
                onClick={() => confirmStop(true)}
              >
                <Square />
                Cancel
              </button>
            </footer>
          </>
        )}
      </section>
      {askStop && !report && (
        <Modal title="Cancel this job?" close={() => confirmStop(false)}>
          <p>
            {outputs[p?.mode]} · {num(p?.done || 0)} of {num(p?.total || 0)}{" "}
            processed. Completed files stay on disk. Unfinished combined files
            will need to be regenerated. Submitted print jobs cannot be
            recalled.
          </p>
          <footer>
            <button className="ctl" onClick={() => confirmStop(false)}>
              Keep job
            </button>
            <button
              className="ctl st-danger"
              onClick={() => {
                confirmStop(false);
                control("cancel");
              }}
            >
              Cancel remaining
            </button>
          </footer>
        </Modal>
      )}
      {confirmRetry && report && (
        <Modal title="Retry remaining rows?" close={() => askRetry(false)}>
          <p>
            {outputs[report.mode]} · {num(report.retry.length)} rows. Check
            existing files or the printer queue before continuing.
          </p>
          <footer>
            <button className="ctl" onClick={() => askRetry(false)}>
              Back
            </button>
            <button
              className="ctl primary"
              onClick={() => {
                askRetry(false);
                retry(report.mode, report.retry);
              }}
            >
              Continue
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
