import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  FolderOpen, ScanText, FileSpreadsheet, ShieldCheck, RefreshCw, Search, CheckCircle2, AlertCircle,
  Play, Download, RotateCcw, XCircle, Copy, RotateCw,
} from "lucide-react";

import { STATUS } from "../shared/constants.mjs";
import { processPdf, runBatch } from "../shared/pipeline.mjs";
import { deriveBatch, summarize } from "../shared/validation.mjs";
import ConfirmDialog from "./components/ConfirmDialog.jsx";
import RenameDialog from "./components/RenameDialog.jsx";
import ResultsTable from "./components/ResultsTable.jsx";
import { pipelineDeps } from "./deps.js";
import { ipc } from "./ipc.js";
import { recordsReducer } from "./state/recordsReducer.js";

const FILTERS = [
  ["ALL", "All records"],
  [STATUS.DISCOVERED, "Not processed"],
  [STATUS.VERIFIED, "Verified"],
  [STATUS.REVIEW_REQUIRED, "Review required"],
  [STATUS.FAILED, "Failed"],
];

/** The record fields the main process needs (no diagnostics / text previews). */
const toPayload = (records) =>
  records.map(({ id, originalName, relativePath, processed, reviewed, textMethod, ocrConfidence, error, pipeline, fields }) => ({
    id, originalName, relativePath, processed, reviewed, textMethod, ocrConfidence, error, pipeline, fields,
  }));

export default function App() {
  const [records, dispatch] = useReducer(recordsReducer, []);
  const recordsRef = useRef(records);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  const [inputFolder, setInputFolder] = useState("");
  const [outputFolder, setOutputFolder] = useState("");
  const [scanErrors, setScanErrors] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [doubleCheck, setDoubleCheck] = useState(true);

  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [busyAction, setBusyAction] = useState(false); // scan / export / rename
  const [activity, setActivity] = useState(null); // { name, stage, percent, index, total }
  const [runProgress, setRunProgress] = useState({ done: 0, total: 0 });
  const [message, setMessage] = useState({ text: "", kind: "info" });
  const [dialog, setDialog] = useState(null); // confirm dialog descriptor
  const [renamePlan, setRenamePlan] = useState(null);
  const [renameResult, setRenameResult] = useState(null);

  const stopRef = useRef(false);
  const busy = running || busyAction;
  useEffect(()=>{ window.suiteState=()=>({busy,dirty:records.some(r=>r.processed)}); },[busy,records]);

  const derived = useMemo(() => deriveBatch(records), [records]);
  const counts = useMemo(() => summarize(records, derived), [records, derived]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return records
      .map((record, index) => ({ record, index }))
      .filter(({ record }) => {
        const verdict = derived.get(record.id);
        if (filter !== "ALL" && verdict.status !== filter) return false;
        if (!query) return true;
        return [record.originalName, record.relativePath, record.fields.studentName.value, record.fields.registerNumber.value, record.fields.courseName.value, verdict.status]
          .join(" ")
          .toLowerCase()
          .includes(query);
      });
  }, [records, derived, search, filter]);

  const say = (text, kind = "info") => setMessage({ text, kind });

  // Folders approved earlier in this session (also used by the automated E2E run).
  useEffect(() => {
    ipc.getFolders().then(({ input, output }) => {
      if (input) setInputFolder(input);
      if (output) setOutputFolder(output);
    }).catch((error) => console.warn("[CertiScan] Could not read approved folders:", error.message));
  }, []);

  const hasWork = records.some((r) => r.processed || r.error);

  /* ---------------- folders & scanning ---------------- */

  const chooseFolder = useCallback(async (purpose) => {
    if (busy) return;
    try {
      const selected = await ipc.selectFolder(purpose);
      if (!selected) return;
      if (purpose === "input") {
        setInputFolder(selected);
        dispatch({ type: "load", files: [] });
        setScanErrors([]);
        setSearch("");
        setFilter("ALL");
        say("Input folder selected. Click “Scan PDF Files”.");
      } else {
        setOutputFolder(selected);
        say("Output folder selected.");
      }
    } catch (error) {
      say(error.message, "error");
    }
  }, [busy]);

  async function runScan() {
    setBusyAction(true);
    say("Scanning nested folders for PDFs…");
    try {
      const result = await ipc.scanPdfs();
      dispatch({ type: "load", files: result.files });
      setScanErrors(result.errors || []);
      setRunProgress({ done: 0, total: 0 });
      say(result.total ? `${result.total} PDF file(s) discovered. Ready to process.` : "No PDF files were found in the input folder.", result.total ? "info" : "warn");
    } catch (error) {
      say(error.message, "error");
    } finally {
      setBusyAction(false);
    }
  }

  function scanFolder() {
    if (busy) return;
    if (!inputFolder) return say("Select the input folder first.", "warn");
    if (hasWork) {
      setDialog({
        title: "Scan again and discard results?",
        body: "Scanning again rebuilds the list from the folder. Extracted results and any manual edits will be lost. Your PDFs are not changed.",
        confirmLabel: "Scan again",
        danger: true,
        onConfirm: () => { setDialog(null); runScan(); },
      });
    } else runScan();
  }

  /* ---------------- processing ---------------- */

  async function processQueue(queue, label) {
    if (running || queue.length === 0) return;
    stopRef.current = false;
    setStopping(false);
    setRunning(true);
    setRunProgress({ done: 0, total: queue.length });
    say(`${label}: ${queue.length} file(s)…`);

    let done = 0;
    const summary = await runBatch({
      records: queue,
      shouldStop: () => stopRef.current,
      onStart: (record, index, total) => setActivity({ name: record.originalName, stage: "Starting", percent: 0, index: index + 1, total }),
      processOne: (record) =>
        processPdf(record, pipelineDeps, {
          doubleCheck,
          onStage: (stage) => setActivity((a) => (a ? { ...a, stage, percent: 0 } : a)),
          onOcrProgress: (percent) => setActivity((a) => (a ? { ...a, percent } : a)),
        }),
      onResult: (record, outcome) => {
        if (outcome.ok) dispatch({ type: "result", id: record.id, patch: outcome.patch });
        else dispatch({ type: "failure", id: record.id, error: outcome.error });
        done += 1;
        setRunProgress({ done, total: queue.length });
      },
    });

    setRunning(false);
    setStopping(false);
    setActivity(null);
    if (summary.stopped) {
      say(`Stopped. ${summary.attempted} file(s) were processed this run; ${summary.remaining} not started. Completed results are kept — press Start to continue.`, "warn");
    } else {
      say(`Finished ${summary.attempted} file(s)${summary.failed ? `, ${summary.failed} failed` : ""}. Review anything marked “Review required” before exporting.`, summary.failed ? "warn" : "info");
    }
  }

  const startProcessing = () => {
    const queue = recordsRef.current.filter((r) => derived.get(r.id)?.status === STATUS.DISCOVERED);
    if (!queue.length) return say("Nothing left to process. Scan again or clear results to start over.", "warn");
    processQueue(queue, "Processing");
  };

  const retryFailed = () => {
    const failed = recordsRef.current.filter((r) => r.error);
    failed.forEach((r) => dispatch({ type: "resetOne", id: r.id }));
    processQueue(failed.map((r) => ({ ...r, error: null })), "Retrying failed files");
  };

  const retryOne = (id) => {
    const record = recordsRef.current.find((r) => r.id === id);
    if (!record) return;
    dispatch({ type: "resetOne", id });
    processQueue([{ ...record, error: null }], "Retrying");
  };
 
  function requestStop() {
    stopRef.current = true;
    setStopping(true);
    say("Stop requested. The current PDF will finish, then processing stops. Completed results are kept.", "warn");
  }

  function clearResults() {
    if (busy) return;
    setDialog({
      title: "Clear all results?",
      body: "This removes every extracted value and manual edit and returns all files to “Not processed”. Your PDFs are not changed.",
      confirmLabel: "Clear results",
      danger: true,
      onConfirm: () => {
        setDialog(null);
        dispatch({ type: "reset" });
        setRunProgress({ done: 0, total: 0 });
        say("Results cleared. Original PDFs are unchanged.");
      },
    });
  }

  /* ---------------- export & rename ---------------- */

  async function exportExcel() {
    if (busy || records.length === 0) return;
    setBusyAction(true);
    try {
      const result = await ipc.exportExcel(toPayload(records));
      say(result.canceled ? "Excel export cancelled." : `Excel report saved: ${result.filePath}`, result.canceled ? "info" : "info");
    } catch (error) {
      say(`Excel export failed: ${error.message}`, "error");
    } finally {
      setBusyAction(false);
    }
  }

  async function exportClean() {
    if (busy || records.length === 0) return;
    setBusyAction(true);
    try {
      const result = await ipc.exportCleanExcel(toPayload(records));
      if (result.canceled) say("Export cancelled.");
      else say(`Clean report saved: ${result.filePath} (${result.included} verified record(s)${result.excluded ? `; ${result.excluded} not included because they are not verified yet` : ""}).`, result.excluded ? "warn" : "info");
    } catch (error) {
      say(`Clean report failed: ${error.message}`, "error");
    } finally {
      setBusyAction(false);
    }
  }

  async function previewRename() {
    if (busy) return;
    if (!outputFolder) return say("Select an output folder first.", "warn");
    setBusyAction(true);
    try {
      setRenameResult(null);
      setRenamePlan(await ipc.previewRename(toPayload(records)));
    } catch (error) {
      say(error.message, "error");
    } finally {
      setBusyAction(false);
    }
  }

  async function executeRename() {
    setBusyAction(true);
    try {
      const result = await ipc.executeRename(toPayload(records));
      setRenameResult(result);
      say(`Renamed copies: ${result.copied} copied, ${result.skipped} skipped, ${result.failed} failed. Mapping report: ${result.reportPath}`, result.failed ? "warn" : "info");
    } catch (error) {
      say(`Could not create renamed copies: ${error.message}`, "error");
      setRenamePlan(null);
    } finally {
      setBusyAction(false);
    }
  }

  /* ---------------- render ---------------- */

  const overall = counts.total ? Math.round((counts.processed / counts.total) * 100) : 0;
  const runPercent = runProgress.total ? Math.round((runProgress.done / runProgress.total) * 100) : 0;

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon"><ScanText size={25} /></div>
          <div>
            <h1>CertiScan</h1>
            <p>Jain University</p>
          </div>
        </div>
        <span className="status">Desktop Edition</span>
      </header>

      <section className="hero">
        <img className="app-art" src="./art/certi.png" alt="" />
        <h2>Certificate Verify</h2>
        <p>Extract student details from Jain University certificates, review uncertain fields and export an Excel report.</p>

        <div className="workflow-guide" aria-label="Quick start guide">
          <div className="workflow-guide-heading"><span className="guide-pulse" /> QUICK START <span className="workflow-guide-hint">Three simple steps</span></div>
          <div className="workflow-steps">
            <div className={`workflow-step ${inputFolder ? "is-complete" : "is-current"}`}><span className="step-number">{inputFolder ? "✓" : "01"}</span><span><strong>Choose source</strong><small>Select the folder containing certificates</small></span></div>
            <div className={`workflow-step ${records.length ? "is-complete" : inputFolder ? "is-current" : ""}`}><span className="step-number">{records.length ? "✓" : "02"}</span><span><strong>Discover PDFs</strong><small>Scan folders to find PDF files</small></span></div>
            <div className={`workflow-step ${counts.processed ? "is-complete" : records.length ? "is-current" : ""}`}><span className="step-number">{counts.processed ? "✓" : "03"}</span><span><strong>Extract & review</strong><small>Process records and export reports</small></span></div>
          </div>
        </div>

        <div className="folder-grid">
          <div className="folder-card">
            <FolderOpen size={22} />
            <h3>Input folder</h3>
            <p title={inputFolder}>{inputFolder || "No input folder selected"}</p>
            <button title="Step 1: choose the folder that contains your PDF certificates" disabled={busy} onClick={() => chooseFolder("input")}>Select Input Folder</button>
          </div>
          <div className="folder-card">
            <FolderOpen size={22} />
            <h3>Output folder</h3>
            <p title={outputFolder}>{outputFolder || "No output folder selected"}</p>
            <button className="secondary" title="Choose where generated reports and renamed copies should be saved" disabled={busy} onClick={() => chooseFolder("output")}>Select Output Folder</button>
          </div>
        </div>

        <div className="actions">
          <button className="action-scan" title="Step 2: find PDF files in the selected input folder" disabled={busy || !inputFolder} onClick={scanFolder}><RefreshCw className={busyAction ? "icon-working" : ""} size={17} />Scan PDF Files</button>
          <button className="action-process" title="Step 3: extract certificate data from discovered PDFs" disabled={busy || counts.pending === 0} onClick={startProcessing}>
            <Play size={17} className={running ? "icon-working" : ""} />{running ? "Processing…" : counts.processed ? `Start / Continue (${counts.pending} left)` : "Start"}
          </button>
          {running && (
            <button className="secondary" disabled={stopping} onClick={requestStop}><XCircle size={17} />{stopping ? "Stopping after current file…" : "Stop"}</button>
          )}
          <button className="secondary" disabled={busy || counts.failed === 0} onClick={retryFailed}><RotateCw size={16} />Retry Failed ({counts.failed})</button>
          <button disabled={busy || counts.verified === 0} onClick={exportClean}><FileSpreadsheet size={17} />Export Clean Report</button>
          <button className="secondary" disabled={busy || records.length === 0} onClick={exportExcel}><Download size={16} />Export Detailed Report</button>
          <button className="secondary" disabled={busy || counts.verified === 0} onClick={previewRename}><Copy size={16} />Create Renamed Copies…</button>
          <button className="secondary" disabled={busy || records.length === 0} onClick={clearResults}><RotateCcw size={16} />Clear Results</button>
        </div>

        <label className="option">
          <input type="checkbox" checked={doubleCheck} disabled={running} onChange={(e) => setDoubleCheck(e.target.checked)} />
          Double-check scanned pages with a second OCR pass (slower, recommended — a value is trusted only when both passes agree)
        </label>

        {message.text && (
          <div className={`notice ${message.kind}`} role={message.kind === "error" ? "alert" : "status"} aria-live="polite">{message.text}</div>
        )}

        {records.length > 0 && (
          <div className="progress-area">
            <div className="progress-label">
              <span>Overall: {counts.processed} of {counts.total} processed</span>
              <strong>{overall}%</strong>
            </div>
            <div className="progress-track" role="progressbar" aria-label="Overall progress" aria-valuenow={overall} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${overall}%` }} />
            </div>
          </div>
        )}

        {running && activity && (
          <div className="progress-area processing-panel">
            <div className="processing-indicator" aria-hidden="true"><span /><span /><span /></div>
            <div className="progress-label">
              <span>File {activity.index} of {activity.total} this run — {activity.name}: {activity.stage}{activity.percent ? ` ${activity.percent}%` : ""}</span>
              <strong>{runPercent}%</strong>
            </div>
            <div className="progress-track slim" role="progressbar" aria-label="Current file progress" aria-valuenow={activity.percent} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${activity.percent}%` }} />
            </div>
          </div>
        )}
      </section>

      <section className="stats">
        <article className="stat-card"><FolderOpen size={22} /><span>Total PDFs</span><strong>{counts.total}</strong></article>
        <article className="stat-card"><ScanText size={22} /><span>Processed</span><strong>{counts.processed}</strong></article>
        <article className="stat-card ok"><CheckCircle2 size={22} /><span>Verified</span><strong>{counts.verified}</strong></article>
        <article className="stat-card warn"><AlertCircle size={22} /><span>Review required</span><strong>{counts.reviewRequired}</strong></article>
        <article className="stat-card bad"><XCircle size={22} /><span>Failed</span><strong>{counts.failed}</strong></article>
      </section>

      <section className="results">
        <div className="results-heading">
          <div>
            <h2>Certificate extraction results</h2>
            <p>Edit any value to correct it (marked “Manual”). “Confirm” records that you checked an uncertain value against the certificate.</p>
          </div>
          <div className="results-tools">
            <label className="select-box">
              <span className="sr-only">Filter by status</span>
              <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                {FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="search-box">
              <Search size={18} />
              <input aria-label="Search records" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search student, register no. or file…" />
            </label>
          </div>
        </div>

        <ResultsTable
          records={visible}
          derived={derived}
          disabled={busy}
          onEdit={(id, field, value) => dispatch({ type: "edit", id, field, value })}
          onConfirm={(id) => dispatch({ type: "confirm", id })}
          onRetryOne={retryOne}
        />

        {scanErrors.length > 0 && (
          <div className="error-list">
            <h3>Folder scanning errors</h3>
            {scanErrors.map((error, index) => (
              <p key={`${error.path}-${index}`}><strong>{error.path}</strong>: {error.message}</p>
            ))}
          </div>
        )}
      </section>

      <section className="features">
        <article className="feature"><ScanText size={23} /><h3>Local OCR</h3><p>Scanned certificates are read with bundled OCR; no internet connection is needed.</p></article>
        <article className="feature"><FileSpreadsheet size={23} /><h3>Excel reporting</h3><p>Summary, all, verified, review-required and failed sheets with sources and remarks.</p></article>
        <article className="feature"><ShieldCheck size={23} /><h3>Safe workflow</h3><p>Original PDFs are never changed. Renamed files are always new copies.</p></article>
      </section>

      <footer>CertiScan Desktop · Local certificate processing</footer>

      {dialog && (
        <ConfirmDialog title={dialog.title} confirmLabel={dialog.confirmLabel} danger={dialog.danger} onConfirm={dialog.onConfirm} onCancel={() => setDialog(null)}>
          <p>{dialog.body}</p>
        </ConfirmDialog>
      )}
      {renamePlan && (
        <RenameDialog plan={renamePlan} result={renameResult} busy={busyAction} onExecute={executeRename} onClose={() => { setRenamePlan(null); setRenameResult(null); }} />
      )}
    </main>
  );
}
