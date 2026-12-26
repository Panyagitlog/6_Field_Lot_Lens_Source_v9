import ConfirmDialog from "./ConfirmDialog.jsx";

/** Dry-run preview of renamed copies, then the result of the run. */
export default function RenameDialog({ plan, result, busy, onExecute, onClose }) {
  if (result) {
    return (
      <ConfirmDialog title="Renamed copies created" cancelLabel="Close" hideConfirm onCancel={onClose}>
        <p>
          <strong>{result.copied}</strong> copied and verified, <strong>{result.skipped}</strong> skipped, <strong>{result.failed}</strong> failed.
          Your original PDFs were not changed.
        </p>
        <p className="path-cell">Mapping report: {result.reportPath}</p>
        {result.results.some((r) => r.outcome !== "COPIED") && (
          <ul className="plain-list">
            {result.results
              .filter((r) => r.outcome !== "COPIED")
              .slice(0, 50)
              .map((r) => (
                <li key={r.id}>
                  <strong>{r.sourceRelative}</strong> — {r.outcome.toLowerCase()}: {r.detail}
                </li>
              ))}
          </ul>
        )}
      </ConfirmDialog>
    );
  }

  return (
    <ConfirmDialog
      title="Preview: create renamed copies"
      confirmLabel={`Create ${plan.copyCount} cop${plan.copyCount === 1 ? "y" : "ies"}`}
      busy={busy}
      onConfirm={plan.copyCount ? onExecute : undefined}
      hideConfirm={plan.copyCount === 0}
      onCancel={onClose}
    >
      <p>
        Nothing has been written yet. <strong>{plan.copyCount}</strong> verified certificate(s) would be copied into <span className="path-cell">{plan.outputPath}</span>,
        named by register number, keeping your folder structure. <strong>{plan.skipCount}</strong> would be skipped. Originals are never modified and existing files are never overwritten.
      </p>
      <div className="table-wrap modal-table">
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>Action</th>
              <th>New name / reason</th>
            </tr>
          </thead>
          <tbody>
            {plan.items.slice(0, 300).map((item) => (
              <tr key={item.id}>
                <td className="path-cell">{item.sourceRelative}</td>
                <td>
                  <span className={`file-status ${item.action === "COPY" ? "verified" : "review"}`}>{item.action}</span>
                </td>
                <td className="path-cell">{item.action === "COPY" ? item.targetRelative : item.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {plan.items.length > 300 && <p className="muted">Showing the first 300 of {plan.items.length} entries. All will be processed and listed in the mapping report.</p>}
    </ConfirmDialog>
  );
}
