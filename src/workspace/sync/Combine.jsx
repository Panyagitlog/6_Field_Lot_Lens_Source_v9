import React, { useState } from "react";
import { CircleAlert, Copy, FileSpreadsheet, FolderOpen, RefreshCw, ScanSearch } from "lucide-react";
import { Blank, Box, Loading, Problem, Tabs, useAction } from "../parts.jsx";
import { base, count, span, useLoad, ws } from "../ws.js";
import { num, stamp } from "./common.jsx";

/**
 * Screens of a "Combine as they are" project (desktop: sync/combine.cjs). Every sheet keeps its columns; sheets with the
 * same name in different workbooks are stacked; identical copies are skipped. Figures come from sync.combined and
 * sync.combine.preview.
 */
const Kpi = ({ label, value, tone, hint }) => <li className={tone || ""}><b>{num(value)}</b><span>{label}</span>{hint && <small>{hint}</small>}</li>;

/** What the combined workbook holds: counts, skipped copies, unreadable files, and each sheet with its columns. */
export function Combination({ s, sample }) {
  const [at, show] = useState(0), list = sample?.length ? sample : null, cur = list?.[Math.min(at, list.length - 1)];
  return (
    <div className="sy-stack">
      <ul className="sy-kpis" aria-label="Combined workbook">
        <Kpi label="Workbooks combined" value={s.combined} /><Kpi label="Identical copies skipped" value={s.duplicates?.length || 0} tone={s.duplicates?.length ? "warn" : ""} />
        <Kpi label="Sheets" value={s.sheets?.length || 0} /><Kpi label="Rows" value={s.total} tone="ok" />
        {s.problems?.length > 0 && <Kpi label="Could not be read" value={s.problems.length} tone="bad" />}
      </ul>
      {s.duplicates?.length > 0 && <p className="w-note"><Copy size={15} /><span className="w-grow">{count(s.duplicates.length, "workbook")} had exactly the same content as another and {s.duplicates.length === 1 ? "was" : "were"} not added again: {s.duplicates.slice(0, 4).map((d) => d.name).join(", ")}{s.duplicates.length > 4 ? " and " + (s.duplicates.length - 4) + " more" : ""}. You can delete the copies.</span></p>}
      {s.problems?.length > 0 && <div className="w-problem" role="alert"><CircleAlert size={16} /><span>{s.problems.map((p) => p.name + ": " + p.note).join(" · ")}</span></div>}
      <Box title="Sheets in the combined workbook">
        <p className="w-muted">Each sheet keeps the columns and headings of its source. Sheets with the same name in different workbooks are added one below the other. Every value and number format is copied as it is. The last sheet, Source Files, shows which rows came from which workbook.</p>
        <div className="w-table sy-mini"><table aria-label="Sheets"><thead><tr><th>Sheet</th><th className="w-num">Rows</th><th className="w-num">Columns</th><th>Headings</th></tr></thead>
          <tbody>{(s.sheets || []).map((x) => <tr key={x.name}><td><b>{x.name}</b></td><td className="w-num">{num(x.rows)}</td><td className="w-num">{x.columns.length}</td><td className="w-ellipsis" title={x.columns.join(", ")}>{x.columns.join(" · ")}</td></tr>)}</tbody></table></div>
      </Box>
      {cur && <Box title="First rows">
        <Tabs label="Sheet" value={cur.name} onChange={(n) => show(list.findIndex((x) => x.name === n))} items={list.map((x) => [x.name, x.name])} />
        {!cur.rows.length ? <p className="w-muted">No rows in {cur.name}.</p> : (
          <div className="w-table sy-mini"><table aria-label={"First rows of " + cur.name}><thead><tr>{cur.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{cur.rows.map((r, i) => <tr key={i}>{r.map((v, k) => <td key={k}>{v}</td>)}</tr>)}</tbody></table></div>
        )}
      </Box>}
    </div>
  );
}

/** The project's main view: the last combination and where the workbook is. */
export function CombineOverview({ id, p, rev }) {
  const r = useLoad(() => ws("sync.combined", { id }), [id, rev]), [busy, act] = useAction(), [pv, setPv] = useState(null), d = r.data;
  const look = () => act("preview", async () => setPv(await ws("sync.combine.preview", { id })));
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  if (!d) return <Loading rows={6} label="Reading the combined workbook" />;
  const s = pv || d.summary;
  return (
    <div className="sy-stack">
      <Box title="Combined workbook" actions={<span className="w-row">
        <button className="ctl" disabled={!!busy} onClick={look}><ScanSearch />Show first rows</button>
        {p.destination && <button className="ctl" disabled={!!busy} onClick={() => act("reveal", () => ws("sync.reveal", { id, file: p.destination }))}><FolderOpen />Open folder</button>}
      </span>}>
        <div className="w-row"><FileSpreadsheet size={17} /><span className="w-name" title={p.destination}><b>{base(p.destination) || "No destination yet"}</b><small>{p.destination}</small></span></div>
        <p className="w-muted">{d.published?.version ? "Version " + d.published.version + " saved " + stamp(d.published.at).toLowerCase() + "." : "Not saved yet."}{d.last ? " Last check " + stamp(d.last.at).toLowerCase() + (d.last.duration != null ? ", took " + span(Number(d.last.duration)) : "") + "." : ""}{d.text ? " " + d.text : ""}</p>
      </Box>
      {!s ? <Blank art="sync-empty" title="Nothing combined yet" action={<button className="ctl primary" disabled={!!busy} onClick={() => act("run", () => ws("sync.run", { id }))}><RefreshCw />Sync now</button>}>Put the workbooks in the source folders, then select Sync now. Every workbook is combined into {base(p.destination) || "the combined workbook"}.</Blank>
        : <Combination s={s} sample={pv?.sample} />}
    </div>
  );
}

/** Last step of the wizard for a combine project: what the combined workbook will hold, before anything is written. */
export function CombinePreview({ p, act, busy, save }) {
  const [data, setData] = useState(null), [error, fail] = useState("");
  const go = () => act("scan", async () => { fail(""); try { await save(); setData(await ws("sync.combine.preview", { id: p.id })); } catch (e) { fail(e.message); } });
  return (
    <div className="sy-stack">
      <Box title="Preview" actions={<button className="ctl" disabled={!!busy} onClick={go}><ScanSearch />{data ? "Read again" : "Read the source folders"}</button>}>
        {error ? <Problem text={error} retry={go} /> : busy === "scan" ? <Loading rows={3} label="Reading the workbooks" /> : !data ? <p className="w-muted">The project is saved, then the source folders are read to show the sheets, headings and first rows of the combined workbook. Nothing is written yet.</p>
          : !data.files ? <p className="w-wait">No workbook was found in the source folders yet. Put the workbooks there, then read again.</p>
          : <p>{count(data.files, "workbook")} found. The combined workbook will have {count(data.sheets.length, "sheet")} with {num(data.total)} rows.</p>}
      </Box>
      {data?.files > 0 && <Combination s={data} sample={data.sample} />}
    </div>
  );
}
