import { AppIcon, Art } from "../workspace/art.jsx";
import Portal from "./Portal.jsx";
import { Studio } from "../studio/Studio.jsx";
import React, { useEffect, useState, useRef } from "react";
import {
  FolderOpen,
  FileSpreadsheet,
  FileText,
  Play,
  Download,
  CheckCircle2,
  Square,
  TriangleAlert,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Pencil,
  ScanSearch,
  Files,
} from "lucide-react";
import initial from "./companies.json";
const bridge = window.lotTools;
const instructions = {
  split: "Choose PDFs and a splitting rule. The original files stay intact.",
  sort: "Match filenames to enrollment codes in Excel. Preview the company assignments before copying.",
  sidh: "Sign in to Skill India Digital and open Batch Details. Searches send mobile numbers to SIDH.",
  letter:
    "Create one letter manually or generate PDFs from Excel using the fixed WILP letterhead.",
};
const labels = {
  split: "Split PDFs",
  sort: "Process PDFs",
  sidh: "Check candidates",
  letter: "Generate letter",
};
const message = (e) =>
  String(e?.message || e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    "",
  );
const today = () => {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
function companies() {
  try {
    return (
      JSON.parse(localStorage.getItem("ll-companies")) || initial.companies
    );
  } catch {
    return initial.companies;
  }
}
function Row({ children }) {
  return <div className="ll-row">{children}</div>;
}
function Field({ label, children }) {
  return (
    <label className="ll-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Panel({ title, children, action }) {
  return (
    <section className="ll-panel">
      <div className="ll-panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function Results({ data }) {
  return (
    <section className="ll-result">
      <div>
        {data.stopped ||
        data.notes?.length ||
        data.rows.some(
          (r) =>
            r.includes("Failed") || r.includes("ERROR") || r.includes("FAILED"),
        ) ? (
          <TriangleAlert size={18} />
        ) : (
          <CheckCircle2 size={18} />
        )}
        <strong>
          {data.stopped ? "Stopped · " : ""}
          {data.summary}
        </strong>
      </div>
      {data.notes?.map((n, i) => (
        <p key={i}>{n}</p>
      ))}
      {data.totalRows > 500 && (
        <p>Showing the first 500 rows of {data.totalRows}.</p>
      )}
      <div className="ll-table">
        <table>
          <thead>
            <tr>
              {data.headers.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, i) => (
              <tr key={i}>
                {row.map((value, j) => (
                  <td key={j}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
function Preview({ items }) {
  const [idx, setIdx] = useState(0),
    [page, setPage] = useState(1),
    [error, fail] = useState(""),
    canvas = useRef();
  const [doc, setDoc] = useState(null);
  const file = items[idx] || items[0];
  useEffect(() => {
    let task,
      active = true;
    setDoc(null);
    fail("");
    (async () => {
      const { pdfjs, pdfOptions } = await import("../services/runtime.js");
      const bytes = await bridge.preview(file.index);
      if (!active) return;
      task = pdfjs.getDocument({
        data: bytes,
        isEvalSupported: false,
        ...pdfOptions(),
      });
      const loaded = await task.promise;
      if (active) setDoc(loaded);
    })().catch((e) => {
      if (active) fail(message(e));
    });
    return () => {
      active = false;
      task?.destroy();
    };
  }, [file]);
  useEffect(() => {
    if (!doc) return;
    let active = true,
      render;
    doc
      .getPage(page)
      .then(async (p) => {
        if (!active) return;
        const v = p.getViewport({ scale: 1 }),
          viewport = p.getViewport({
            scale: Math.min(900 / v.width, 1150 / v.height),
          });
        const c = canvas.current;
        c.width = Math.ceil(viewport.width);
        c.height = Math.ceil(viewport.height);
        render = p.render({ canvasContext: c.getContext("2d"), viewport });
        await render.promise;
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [doc, page]);
  return (
    <Panel title="Page preview">
      <select
        aria-label="Preview PDF"
        value={idx}
        onChange={(e) => {
          setPage(1);
          setIdx(+e.target.value);
        }}
      >
        {items.map((item, i) => (
          <option value={i} key={i}>
            {item.name}
          </option>
        ))}
      </select>
      <div className="ll-preview">
        {error ? <p>{error}</p> : <canvas ref={canvas} />}
      </div>
      <Row>
        <button
          aria-label="Previous page"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span>
          Page {page} of {file.pages || "—"}
        </span>
        <button
          aria-label="Next page"
          disabled={page >= file.pages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </Row>
    </Panel>
  );
}
function LetterPreview({ options: o }) {
  const [zoom, setZoom] = useState(false);
  const date = (value) =>
    value ? value.split("-").reverse().join("/") : "DD/MM/YYYY";
  const issued = o.issued && new Date(o.issued);
  const day = issued && issued.getUTCDate();
  const suffix =
    day >= 11 && day <= 13
      ? "th"
      : { 1: "st", 2: "nd", 3: "rd" }[day % 10] || "th";
  return (
    <Panel
      title="Live letter preview"
      action={
        <button type="button" onClick={() => setZoom(!zoom)}>
          {zoom ? "Fit width" : "Zoom in"}
        </button>
      }
    >
      <div className="ll-letter-pages">
        <div className={"ll-live-letter" + (zoom ? " enlarged" : "")}>
          <div
            className="ll-letter-heading"
            role="img"
            aria-label="DMC Finishing School and NSDC certificate letterhead"
          />
          <div className="ll-letter-copy">
            This is to certify that{" "}
            <b>
              {o.title} {o.student.trim() || "[Student name]"}
            </b>{" "}
            was enrolled as a TRAINEE with{" "}
            <b>{o.company.trim() || "[Company name]"}</b>, under the Work
            Integrated Learning Program (<b>WILP</b>) of National Skill
            Development Corporation (NSDC) Govt. of India, Jain University and
            DMCFS. He/She was under on-the-job training from{" "}
            <b>
              {date(o.start)} to {date(o.end)}
            </b>
            .
            <div>
              We wish him/her all the success in his/her future endeavors!
            </div>
            <div>Best luck,</div>
          </div>
          <div className="ll-letter-signature">
            <b>
              Date of Issued:{" "}
              {issued ? (
                <>
                  {day}
                  <sup>{suffix}</sup>{" "}
                  {issued.toLocaleDateString("en-GB", {
                    month: "long",
                    year: "numeric",
                    timeZone: "UTC",
                  })}
                </>
              ) : (
                "[Issue date]"
              )}
            </b>
          </div>
          <div className="ll-letter-footer" />
        </div>
      </div>
    </Panel>
  );
}
function LetterFields({ o, change }) {
  const [list, update] = useState(companies),
    [edit, setEdit] = useState(null);
  const selected = list.find((x) => x.display_name === o.display);
  function save(next, item) {
    localStorage.setItem("ll-companies", JSON.stringify(next));
    update(next);
    setEdit(null);
    change({
      display: item?.display_name || "",
      company: item?.certificate_name || "",
    });
  }
  function commit() {
    const item = {
      display_name: edit.display_name.trim(),
      certificate_name: edit.certificate_name.trim(),
    };
    if (
      !item.display_name ||
      !item.certificate_name ||
      list.some(
        (x) =>
          x !== selected &&
          x.display_name.toLowerCase() === item.display_name.toLowerCase(),
      ) ||
      (!edit.existing &&
        list.some(
          (x) =>
            x.display_name.toLowerCase() === item.display_name.toLowerCase(),
        ))
    )
      return window.alert(
        "Enter a unique company label and the full certificate name.",
      );
    save(
      edit.existing
        ? list.map((x) => (x === selected ? item : x))
        : [...list, item],
      item,
    );
  }
  return (
    <>
      <Panel title="Trainee details">
        <Row>
          <Field label="Title">
            <select
              value={o.title}
              onChange={(e) => change({ title: e.target.value })}
            >
              <option>Mr.</option>
              <option>Ms.</option>
            </select>
          </Field>
          <Field label="Student name">
            <input
              placeholder="Full name as on record"
              maxLength={120}
              value={o.student}
              onChange={(e) => change({ student: e.target.value })}
            />
          </Field>
        </Row>
        <Field label="Company">
          <select
            value={o.display}
            onChange={(e) => {
              const x = list.find((c) => c.display_name === e.target.value);
              change({
                display: e.target.value,
                company: x?.certificate_name || "",
              });
            }}
          >
            <option value="">Select a company</option>
            {list.map((c) => (
              <option key={c.display_name}>{c.display_name}</option>
            ))}
          </select>
        </Field>
        <Row>
          <button
            onClick={() => setEdit({ display_name: "", certificate_name: "" })}
          >
            <Plus size={15} />
            Add company
          </button>
          <button
            disabled={!selected}
            onClick={() => setEdit({ ...selected, existing: true })}
          >
            <Pencil size={14} />
            Edit
          </button>
          <button
            disabled={!selected}
            aria-label="Remove company"
            onClick={() => {
              if (window.confirm("Remove this company from the local list?"))
                save(list.filter((x) => x !== selected));
            }}
          >
            <Trash2 size={14} />
          </button>
        </Row>
        {edit && (
          <div className="ll-subform">
            <Field label="Company label">
              <input
                value={edit.display_name}
                onChange={(e) =>
                  setEdit({ ...edit, display_name: e.target.value })
                }
              />
            </Field>
            <Field label="Name to print">
              <input
                value={edit.certificate_name}
                onChange={(e) =>
                  setEdit({ ...edit, certificate_name: e.target.value })
                }
              />
            </Field>
            <Row>
              <button onClick={commit}>Save company</button>
              <button onClick={() => setEdit(null)}>Cancel</button>
            </Row>
          </div>
        )}
        <Row>
          {[
            ["start", "Start date"],
            ["end", "End date"],
            ["issued", "Issued on"],
          ].map(([k, t]) => (
            <Field label={t} key={k}>
              <input
                type="date"
                value={o[k]}
                onChange={(e) => change({ [k]: e.target.value })}
              />
            </Field>
          ))}
        </Row>
      </Panel>
      <Panel title="Letter format">
        <p>Fixed format: Experience Letter WILP new.docx</p>
        <label className="ll-check">
          <input
            type="checkbox"
            checked={o.pdf}
            onChange={(e) => change({ pdf: e.target.checked })}
          />
          Create a PDF copy using Word or LibreOffice
        </label>
      </Panel>
    </>
  );
}
export default function Tools({ id, title, setBusy, incoming }) {
  const feed = React.useContext(Studio);
  const [retry, setRetry] = useState(null);
  const [sources, setSources] = useState({}),
    [running, runState] = useState(false),
    [picking, pickState] = useState(false),
    [error, fail] = useState(""),
    [report, reportState] = useState(null),
    [progress, show] = useState(null),
    [active, setActive] = useState(false),
    [portalReady, setPortalReady] = useState(false);
  const [o, set] = useState({
    mode: "fixed",
    step: "2",
    mb: "10",
    list: "",
    indices: [],
    sort: true,
    rename: false,
    compress: false,
    quality: "printer",
    duplicates: "rename",
    student: "",
    title: "Mr.",
    company: "",
    display: "",
    start: "",
    end: "",
    issued: today(),
    pdf: true,
    bulk: false,
  });
  const isSplit = id === "split",
    isLetter = id === "letter",
    isSort = id === "sort",
    isSidh = id === "sidh";
  const ocr = useRef(),
    abort = useRef();
  function change(patch) {
    set((prev) => ({ ...prev, ...patch }));
    reportState(null);
    setRetry(null);
    fail("");
  }
  useEffect(() => {
    const off = bridge.progress(p => {
      show(p);
      if (Number.isFinite(p?.done) && Number.isFinite(p?.total)) feed?.tick({done:p.done,total:p.total});
    }),
      extract = bridge.extract(async ({ id: token, bytes }) => {
        try {
          const [{ extractFromPdf }, runtime] = await Promise.all([
            import("../features/pdf-processing/pipeline.js"),
            import("../services/runtime.js"),
          ]);
          const { pdfjs, createCanvas, pdfOptions, newOcrEngine } = runtime;
          ocr.current ??= newOcrEngine();
          const { fields } = await extractFromPdf(
            bytes,
            {
              pdfjs,
              createCanvas,
              ocr: ocr.current,
              pdfOptions: pdfOptions(),
              signal: abort.current?.signal,
            },
            { requiredKeys: ["studentName", "enrolmentNumber"] },
          );
          const a = fields.studentName,
            b = fields.enrolmentNumber;
          await bridge.reply(token, {
            value: {
              name: a?.value,
              number: b?.value,
              uncertain: [a, b].some(
                (x) => x?.source === "ocr" && (x.confidence ?? 0) < 80,
              ),
            },
          });
        } catch (e) {
          await bridge.reply(token, { error: message(e) });
        }
      });
    return () => {
      off();
      feed?.tick(null);
      extract();
      abort.current?.abort();
      ocr.current?.terminate();
    };
  }, []);
  // PDFs sent from DataHub are already selected in the desktop process.
  useEffect(() => {
    if (!incoming || !isSplit) return;
    setSources((s) => ({ ...s, files: { ...incoming, revision: (s.files?.revision || 0) + 1 } }));
    change({ indices: incoming.items.map((i) => i.index) });
  }, [incoming]);
  async function choose(kind) {
    setRetry(null);
    pickState(true);
    fail("");
    setBusy(true);
    try {
      const input = await bridge.pick(id, kind);
      if (!input) return;
      setSources((s) => ({
        ...s,
        [kind]: { ...input, revision: (s[kind]?.revision || 0) + 1 },
      }));
      change(
        kind === "excel"
          ? input.columns
          : kind === "files"
            ? { indices: input.items.map((i) => i.index) }
            : {},
      );
    } catch (e) {
      setRetry({kind});
      fail(message(e));
    } finally {
      pickState(false);
      setBusy(false);
    }
  }
  async function execute(preview = false) {
    fail("");
    setRetry(null);
    runState(true);
    setBusy(true);
    reportState(null);
    show({ text: "Preparing files", total: 1, done: 0 });
    abort.current = new AbortController();
    try {
      const result = await bridge.run(id, o, preview);
      reportState(result);
      feed?.event(title + (preview ? " · preview ready" : " · review results"),"success");
      if (isSidh) setActive(false);
    } catch (e) {
      setRetry({preview});
      feed?.event(title+" · check inputs","error");
      fail(message(e));
    } finally {
      feed?.tick(null);
      await ocr.current?.terminate();
      ocr.current = null;
      runState(false);
      setBusy(false);
      show(null);
    }
  }
  const pick = (kind, label, Icon = FolderOpen) => {
    const src = sources[kind];
    return (
      <button
        className="ll-pick"
        title={src?.path || label}
        onClick={() => choose(kind)}
      >
        <Icon size={20} />
        <span>
          <b>{label}</b>
          <small>
            {src
              ? (src.count
                  ? src.count + (src.count === 1 ? " PDF · " : " PDFs · ")
                  : src.rows
                    ? src.rows + (src.rows === 1 ? " row · " : " rows · ")
                    : "") + (kind === "output" ? src.path : src.name)
              : "Choose " +
                (kind === "excel"
                  ? "workbook"
                  : kind === "files"
                    ? "one or more files"
                    : "folder")}
          </small>
        </span>
        <ChevronRight size={16} />
      </button>
    );
  };
  const check = (key, label) => (
    <label className="ll-check">
      <input
        type="checkbox"
        checked={o[key]}
        onChange={(e) => change({ [key]: e.target.checked })}
      />
      {label}
    </label>
  );
  const mapped = isSort
    ? o.code >= 0 && o.company >= 0
    : o.mobile >= 0 && o.name >= 0;
  const ready = isSplit
    ? o.indices.length > 0
    : isSort
      ? !!sources.folder && !!sources.excel && mapped
      : isLetter
        ? o.bulk
          ? !!sources.excel
          : !!(o.student.trim() && o.company && o.start && o.end && o.issued)
        : !!sources.excel && mapped && active && portalReady;
  const items = sources.files?.items || [];
  const result = report && <Results data={report} />;
  return (
    <div className={"ll-body " + (isSidh ? "ll-sidh" : "")}>
      <div className="ll-intro">
        {!isSidh && <AppIcon id={id} size={64} />}
        <h1>{title}</h1>
        <p>{instructions[id]}</p>
      </div>
      <div className="ll-layout">
        <div className="ll-form">
          <fieldset disabled={running || picking}>
            {isLetter && (
              <Panel title="Creation mode">
                <div
                  className="ll-letter-mode"
                  role="group"
                  aria-label="Creation mode"
                >
                  <button
                    type="button"
                    aria-pressed={!o.bulk}
                    onClick={() => o.bulk && change({ bulk: false })}
                  >
                    <Pencil size={17} aria-hidden="true" />
                    Manual
                  </button>
                  <button
                    type="button"
                    aria-pressed={o.bulk}
                    onClick={() => !o.bulk && change({ bulk: true })}
                  >
                    <FileSpreadsheet size={17} aria-hidden="true" />
                    Bulk from Excel
                  </button>
                </div>
              </Panel>
            )}
            {isLetter && !o.bulk ? (
              <LetterFields o={o} change={change} />
            ) : (
              <Panel
                title="Source files"
                action={
                  !isSplit && (
                    <button
                      onClick={() =>
                        bridge.template(id).catch((e) => fail(message(e)))
                      }
                    >
                      <Download size={14} />
                      Excel template
                    </button>
                  )
                }
              >
                {isSplit
                  ? pick("files", "PDF documents", Files)
                  : pick("excel", "Student workbook", FileSpreadsheet)}
                {isSort && pick("folder", "Enrollment PDFs")}
                {isLetter && (
                  <p>
                    Enter one trainee per row on the first sheet. Each valid row
                    creates a PDF. Check the Excel report for errors. Requires
                    Word or LibreOffice.
                  </p>
                )}
                {!isLetter && sources.excel && (
                  <Row>
                    {(isSort
                      ? [
                          ["code", "Enrollment code"],
                          ["company", "Company"],
                        ]
                      : [
                          ["name", "Student name"],
                          ["mobile", "Mobile number"],
                        ]
                    ).map(([k, label]) => (
                      <Field label={label} key={k}>
                        <select
                          value={o[k]}
                          onChange={(e) => change({ [k]: +e.target.value })}
                        >
                          <option value={-1}>Select column</option>
                          {sources.excel.headers.map((v, i) => (
                            <option key={i} value={i}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ))}
                  </Row>
                )}
                {items.length > 1 && (
                  <Row>
                    <span>
                      {o.indices.length} of {items.length} selected
                    </span>
                    <button
                      onClick={() =>
                        change({
                          indices:
                            o.indices.length === items.length
                              ? []
                              : items.map((r) => r.index),
                        })
                      }
                    >
                      {o.indices.length === items.length
                        ? "Clear selection"
                        : "Select all"}
                    </button>
                  </Row>
                )}
                {items.length > 0 && (
                  <div className="ll-queue">
                    {items.map(({ name, pages, index }) => (
                      <label key={index} className="ll-check">
                        <input
                          type="checkbox"
                          checked={o.indices.includes(index)}
                          onChange={(e) =>
                            change({
                              indices: e.target.checked
                                ? [...o.indices, index]
                                : o.indices.filter((n) => n !== index),
                            })
                          }
                        />
                        {name}
                        <small>{pages ? pages + " pages" : "Unreadable"}</small>
                      </label>
                    ))}
                  </div>
                )}
              </Panel>
            )}
            {isSplit && (
              <Panel title="Split settings">
                <Field label="Split by">
                  <select
                    value={o.mode}
                    onChange={(e) => change({ mode: e.target.value })}
                  >
                    <option value="fixed">Fixed page count</option>
                    <option value="ranges">Custom ranges</option>
                    <option value="pages">Selected pages</option>
                    <option value="size">Maximum file size</option>
                  </select>
                </Field>
                {o.mode === "fixed" ? (
                  <Field label="Pages per file">
                    <input
                      type="number"
                      min="1"
                      value={o.step}
                      onChange={(e) => change({ step: e.target.value })}
                    />
                  </Field>
                ) : o.mode === "size" ? (
                  <Field label="Target limit (MB)">
                    <input
                      type="number"
                      min="0.01"
                      step="0.1"
                      value={o.mb}
                      onChange={(e) => change({ mb: e.target.value })}
                    />
                  </Field>
                ) : (
                  <Field
                    label={
                      o.mode === "ranges"
                        ? "One PDF per range"
                        : "Adjacent pages are combined"
                    }
                  >
                    <input
                      placeholder="1, 3-5, 8-12"
                      value={o.list}
                      onChange={(e) => change({ list: e.target.value })}
                    />
                  </Field>
                )}
                <p>
                  {o.mode === "fixed" &&
                  +o.step > 0 &&
                  Number.isInteger(+o.step)
                    ? items.length
                      ? "Estimated output · " +
                        items
                          .filter((r) => o.indices.includes(r.index))
                          .reduce(
                            (n, r) => n + Math.ceil(r.pages / +o.step),
                            0,
                          ) +
                        " PDFs"
                      : "Use 2 pages per file for duplex scans."
                    : o.mode === "size"
                      ? "Single pages larger than the limit are saved and flagged."
                      : "Pages beyond the end of a file are omitted."}
                </p>
              </Panel>
            )}
            {isSort && (
              <Panel title="Processing options">
                {check("sort", "Group copies by company")}
                {check(
                  "rename",
                  "Rename with enrollment number and name using text or OCR",
                )}
                {check("compress", "Compress copies using Ghostscript")}
                <Row>
                  {o.compress && (
                    <Field label="Compression preset">
                      <select
                        value={o.quality}
                        onChange={(e) => change({ quality: e.target.value })}
                      >
                        {["screen", "ebook", "printer", "prepress"].map((q) => (
                          <option key={q}>{q}</option>
                        ))}
                      </select>
                    </Field>
                  )}
                  <Field label="Existing filenames">
                    <select
                      value={o.duplicates}
                      onChange={(e) => change({ duplicates: e.target.value })}
                    >
                      <option value="rename">Keep both copies</option>
                      <option value="skip">Skip duplicates</option>
                    </select>
                  </Field>
                </Row>
              </Panel>
            )}
            <Panel title="Destination">{pick("output", "Output folder")}</Panel>
          </fieldset>
          {error && (
            <div className="ll-error" role="alert">
              <TriangleAlert size={17} />
              <span>{error}</span>
              {retry && <button type="button" className="ctl" disabled={running || picking} onClick={() => {
                if(retry.kind) return choose(retry.kind);
                if(retry.preview || window.confirm("Retry "+title+" using the current inputs and destination? Check your output folder for files already written before continuing.")) execute(retry.preview);
              }}>Retry</button>}
            </div>
          )}
          {running ? (
            <div className="ll-progress" role="status">
              <Row>
                <span>{progress?.text}</span>
                <button
                  onClick={() => {
                    abort.current?.abort();
                    bridge.stop();
                  }}
                >
                  <Square size={14} />
                  Stop
                </button>
              </Row>
              <progress
                value={progress?.done || 0}
                max={progress?.total || 1}
              />
            </div>
          ) : (
            <div className="ll-actions">
              {report && sources.output && (
                <button onClick={() => bridge.open(id)}>
                  <FolderOpen size={16} />
                  Open folder
                </button>
              )}
              {isSort && (
                <button
                  disabled={!ready || picking}
                  onClick={() => execute(true)}
                >
                  <ScanSearch size={16} />
                  Preview
                </button>
              )}
              <button
                className="ll-primary"
                disabled={!ready || !sources.output || picking}
                onClick={() => execute()}
              >
                <Play size={15} />
                {picking
                  ? "Reading selection…"
                  : isLetter && o.bulk
                    ? "Generate PDFs"
                    : labels[id]}
              </button>
            </div>
          )}
          {isSidh && active && (
            <p>
              Keep Batch Details open. Each check sends the mobile number to
              SIDH and uses an 85% name match threshold.
            </p>
          )}
        </div>
        <aside className="ll-side">
          {isSidh && (
            <Portal
              active={active}
              setActive={setActive}
              setPortalReady={setPortalReady}
              onError={fail}
              busy={running}
            />
          )}
          {!active && result}
          {isLetter && o.bulk && !report && (
            <Panel title="Required Excel columns">
              <p>
                Title (Mr. or Ms.), Student Name, Company Name, Start Date, End
                Date, Issue Date.
              </p>
              <p>
                Use Excel dates or DD/MM/YYYY. Enter the company name exactly as
                it should appear on the fixed WILP letterhead.
              </p>
            </Panel>
          )}
          {isLetter && !o.bulk && <LetterPreview options={o} />}
          {isSplit && items.length > 0 && (
            <Preview key={sources.files.revision} items={items} />
          )}
          {!report && !isLetter && !isSidh && (!isSplit || !items.length) && (
            <div className="ll-placeholder">
              <Art name="empty" />
              <strong>
                {isSplit ? "Preview your PDFs" : "Check company assignments"}
              </strong>
              <p>
                {isSplit
                  ? "Choose the source documents to review pages before splitting."
                  : "Select a workbook and a PDF folder, then choose Preview. No files are copied during preview."}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
