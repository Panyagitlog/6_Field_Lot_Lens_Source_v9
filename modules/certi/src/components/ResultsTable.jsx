import { Fragment, useState } from "react";
import { FileText, CheckCheck } from "lucide-react";
import { FIELD_KEYS, FIELD_LABELS, SOURCE, STATUS } from "../../shared/constants.mjs";
import { pipelineStage } from "../../shared/validation.mjs";

const SOURCE_BADGE = {
  [SOURCE.PDF_TEXT]: ["PDF text", "src-pdf"],
  [SOURCE.OCR]: ["OCR", "src-ocr"],
  [SOURCE.FILENAME]: ["Filename", "src-file"],
  [SOURCE.MANUAL]: ["Manual", "src-manual"],
};

const STATUS_CLASS = { VERIFIED: "verified", REVIEW_REQUIRED: "review", FAILED: "failed", DISCOVERED: "pending" };
const STATUS_TEXT = { VERIFIED: "Verified", REVIEW_REQUIRED: "Review required", FAILED: "Failed", DISCOVERED: "Not processed" };
const STAGES = [
  ["readable", "PDF readable"],
  ["textExtracted", "Text extracted"],
  ["fieldsExtracted", "Fields extracted"],
];

function SourceBadge({ field }) {
  const badge = SOURCE_BADGE[field?.source];
  if (!badge) return null;
  const conf = field.source === SOURCE.OCR && Number.isFinite(field.confidence) ? ` ${Math.round(field.confidence)}%` : "";
  return <span className={`badge ${badge[1]}`}>{badge[0] + conf}</span>;
}

function Details({ record, verdict }) {
  return (
    <div className="details">
      {record.error && (
        <p className="detail-error" role="alert">
          <strong>Error{record.error.code ? ` (${record.error.code})` : ""}:</strong> {record.error.message}
        </p>
      )}
      {verdict.reasons.length > 0 && verdict.status !== STATUS.FAILED && (
        <>
          <h4>Why review is required</h4>
          <ul className="plain-list">
            {verdict.reasons.map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
        </>
      )}
      <h4>Pipeline</h4>
      <p className="stage-row">
        <span className="chip on">PDF discovered</span>
        {STAGES.map(([key, label]) => (
          <span key={key} className={`chip ${record.pipeline?.[key] ? "on" : ""}`}>{label}</span>
        ))}
        <span className={`chip ${verdict.status === STATUS.VERIFIED ? "on" : ""}`}>Record verified</span>
        <span className="muted"> Current: {pipelineStage(record, verdict.status)}</span>
      </p>
      {record.processed && !record.error && (
        <p className="muted">
          Method: {record.textMethod ?? "—"}
          {Number.isFinite(record.ocrConfidence) ? ` · overall OCR confidence ${Math.round(record.ocrConfidence)}% (this is the engine's own score, not proof the fields are right)` : ""}
          {record.diagnostics?.scanned ? " · scanned page (hidden embedded text ignored)" : ""}
          {record.diagnostics?.ocrPasses ? ` · ${record.diagnostics.ocrPasses} OCR pass(es)` : ""}
        </p>
      )}
      {record.processed && !record.error && (
        <table className="mini">
          <tbody>
            {FIELD_KEYS.map((key) => (
              <tr key={key}>
                <th>{FIELD_LABELS[key]}</th>
                <td>{record.fields[key].value || <em>missing</em>}</td>
                <td>
                  <SourceBadge field={record.fields[key]} /> <span className="muted">{verdict.fields[key]?.state}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {record.textPreview && (
        <details>
          <summary>Text the extractor saw</summary>
          <pre>{record.textPreview}</pre>
        </details>
      )}
    </div>
  );
}

export default function ResultsTable({ records, derived, disabled, onEdit, onConfirm, onRetryOne }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="table-wrap">
      <table aria-label="Certificate extraction results">
        <thead>
          <tr>
            <th>#</th>
            <th>PDF / Folder</th>
            <th>Student Name</th>
            <th>Register Number</th>
            <th>Course Name</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {records.map(({ record, index }) => {
            const verdict = derived.get(record.id);
            const editable = !disabled && (record.processed || record.error);
            const expanded = open.has(record.id);
            return (
              <Fragment key={record.id}>
                <tr>
                  <td>{index + 1}</td>
                  <td>
                    <div className="file-name">
                      <FileText size={16} />
                      <span>{record.originalName}</span>
                    </div>
                    <div className="path-cell">{record.relativePath}</div>
                  </td>
                  {FIELD_KEYS.map((key) => (
                    <td key={key}>
                      <input
                        className={`edit-cell ${key === "registerNumber" ? "register-cell" : ""} ${key === "courseName" ? "course-cell" : ""} ${verdict.fields[key]?.state && verdict.fields[key].state !== "valid" ? "needs-attention" : ""}`}
                        value={record.fields[key].value}
                        aria-label={`${FIELD_LABELS[key]} for ${record.originalName}`}
                        placeholder={key === "registerNumber" ? "YYJCSV + 6 digits" : FIELD_LABELS[key]}
                        disabled={!editable}
                        onChange={(event) =>
                          onEdit(record.id, key, key === "registerNumber" ? event.target.value.toUpperCase().replace(/\s/g, "") : event.target.value)
                        }
                      />
                      <SourceBadge field={record.fields[key]} />
                    </td>
                  ))}
                  <td>
                    <span className={`file-status ${STATUS_CLASS[verdict.status]}`}>{STATUS_TEXT[verdict.status]}</span>
                    {verdict.status === STATUS.REVIEW_REQUIRED && <div className="muted">{verdict.reasons.length} issue(s)</div>}
                  </td>
                  <td className="row-actions">
                    <button className="link" onClick={() => toggle(record.id)} aria-expanded={expanded}>
                      {expanded ? "Hide" : "Details"}
                    </button>
                    {verdict.confirmable && !disabled && (
                      <button className="link strong" onClick={() => onConfirm(record.id)} title="I have checked this record against the certificate">
                        <CheckCheck size={14} /> Confirm
                      </button>
                    )}
                    {record.error && !disabled && (
                      <button className="link" onClick={() => onRetryOne(record.id)}>
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
                {expanded && (
                  <tr className="detail-row">
                    <td colSpan={7}>
                      <Details record={record} verdict={verdict} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {records.length === 0 && (
            <tr>
              <td colSpan={7} className="empty">
                No records to display. Select folders, scan PDFs, then click Start.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
