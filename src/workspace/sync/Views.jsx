import React, { useEffect, useMemo, useState } from "react";
import { Check, CheckCircle2, FileDown, FileSpreadsheet, FolderOpen, GitBranch, History as HistoryIcon, Pause, Play, RefreshCw, RotateCcw, ScanSearch, Send } from "lucide-react";
import { Drawer } from "../../studio/Studio.jsx";
import { Blank, Box, Dialog, Loading, Pager, Problem, Progress, Tabs, useAction, useShell } from "../parts.jsx";
import { base, bytes, count, span, useLoad, useWorkspace, ws } from "../ws.js";
import { AutoTable, BarList, Field, Kind, Meter, Pick, State, human, num, pairs, sheetNames, stamp, stateOf, useSaved } from "./common.jsx";

/* ---- Overview ---- */
const Kpi = ({ label, value, tone, hint }) => <li className={tone || ""}><b>{num(value)}</b><span>{label}</span>{hint && <small>{hint}</small>}</li>;
/** Metrics of one project from sync.dashboard. */
export function Overview({ id, rev, go }) {
  const r = useLoad(() => ws("sync.dashboard", { id }), [id, rev]), m = r.data, saved = useSaved(), [busy, act] = useAction();
  const ai = useLoad(() => ws("sync.ai.status"), []), [review, setReview] = useState(null);
  const qualityReview = () => act("ai-quality", async () => { setReview(null); const result = await ws("sync.ai.quality", { id }); setReview({ ...result, id, rev }); });
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  if (!m) return <Loading rows={6} label="Reading the project figures" />;
  const dests = pairs(m.dests ?? m.perDest ?? m.records ?? m.byDest), total = m.total ?? dests.reduce((n, x) => n + (Number(x[1]) || 0), 0);
  const quality = (Array.isArray(m.quality) ? m.quality : pairs(m.quality).map(([column, valid]) => ({ column, valid }))).map((q) => ({ ...q, column: q.column ?? q.name, value: q.valid ?? q.quality ?? q.filled ?? q.value }));
  return (
    <div className="sy-stack">
      <ul className="sy-kpis" aria-label="Sources">
        <Kpi label="Monitored folders" value={m.folders} /><Kpi label="Workbooks" value={m.workbooks} /><Kpi label="Sheets" value={m.sheets} /><Kpi label="Pending decisions" value={m.pending} tone={m.pending ? "warn" : ""} />
        <Kpi label="Last success" value={stamp(m.last)} hint={m.duration != null ? "Took " + span(Number(m.duration)) : ""} />
      </ul>
      <ul className="sy-kpis" aria-label="Records">
        {dests.map(([k, v]) => <Kpi key={k} label={k + " records"} value={v} />)}<Kpi label="Total records" value={total} />
        <Kpi label="Valid" value={m.valid} tone="ok" /><Kpi label="Invalid" value={m.invalid} tone={m.invalid ? "bad" : ""} /><Kpi label="Duplicates" value={m.duplicates} tone={m.duplicates ? "warn" : ""} /><Kpi label="Missing source files" value={m.missing} />
      </ul>
      {(m.invalid > 0 || m.duplicates > 0) && <p className="w-note"><span className="w-grow">Some records need a decision before they reach the master.</span><button className="ctl" onClick={() => go("issues")}>Open exceptions</button></p>}
      <Box title="Local AI quality advisor" actions={<button className="ctl primary" disabled={!!busy || !ai.data?.installed} onClick={qualityReview}>{busy === "ai-quality" ? "Reviewing…" : "Prioritize data issues"}</button>}>
        <p className="w-muted">{ai.data?.installed ? "Review priorities are based on measured issue counts. The local model receives aggregate counts only, never student records." : "Install the shared on-device AI model via AI Legal Agent. The standard reports remain available."}</p>
        {review?.id === id && (review.rev !== rev ? <p role="status" className="w-muted">The project changed. Run a fresh AI quality review.</p> : review.priorities.length ? <ol className="sy-reasons">{review.priorities.map(item => <li key={item.id}><div className="w-row"><span className="w-grow"><b>{item.label} · {num(item.count)}</b><small>{item.detail}</small></span><button className="ctl" onClick={() => go(item.view)}>Review</button></div></li>)}</ol> : <p role="status">{review.issuesFound ? "The local model did not return a valid priority ranking. Use the existing reports." : "No tracked quality issues were found in this dashboard snapshot."}</p>)}
      </Box>
      <div className="sy-two">
        <Box title="Records by company"><BarList rows={pairs(m.byCompany)} label="Records by company" /></Box>
        <Box title="Records by program"><BarList rows={pairs(m.byProgram)} label="Records by program" /></Box>
      </div>
      <Box title="Quality of each column" actions={<button className="ctl" disabled={!!busy} onClick={() => act("q", async () => saved(await ws("sync.report", { id, kind: "quality" }), "Quality report saved"))}><FileDown />Quality report</button>}>
        {!quality.length ? <p className="w-muted">Shown after the first sync.</p> : <ul className="sy-quality">{quality.map((q, i) => <li key={i}><span className="w-ellipsis" title={q.column}>{q.sheet ? q.sheet + " · " : ""}{q.column}</span><Meter value={q.value} label={q.column} />{q.issues != null && <small>{count(q.issues, "problem")}</small>}</li>)}</ul>}
      </Box>
    </div>
  );
}

/* ---- Workbooks and mapping ---- */
const kinds = (p) => [...sheetNames(p).map((n) => [n, n]), ["mixed", "Mixed"], ["irrelevant", "Irrelevant"], ["review", "Needs review"]];
/** Source workbooks and how each sheet was classified. A decision is remembered for later imports. */
export function Workbooks({ p, scan, rescan, patch }) {
  const [at, choose] = useState(0), [busy, act] = useAction(), { notify } = useShell(), files = scan.data?.files || [], f = files[Math.min(at, files.length - 1)];
  const ai = useLoad(() => ws("sync.ai.status"), []), [recommendation, setRecommendation] = useState(null);
  if (scan.error) return <Problem text={scan.error} retry={rescan} />;
  if (!scan.data) return scan.loading ? <Loading rows={6} label="Reading the source workbooks" /> : <Blank art="sync-empty" title="Read the source folders" action={<button className="ctl primary" onClick={rescan}><ScanSearch />Scan now</button>}>See every workbook and how its sheets are recognised.</Blank>;
  if (!files.length) return <Blank art="sync-empty" title="No workbook found" action={<button className="ctl" onClick={rescan}><RefreshCw />Scan again</button>}>Check the source folders in Settings. Temporary files (~$) and the master workbook are skipped.</Blank>;
  const scope = s => JSON.stringify([p.id, f.path, s.name]);
  const suggestSheet = s => act("ai-sheet", async () => { const k = scope(s); setRecommendation(null); const r = await ws("sync.ai.classify", { id: p.id, file: f.path, sheet: s.name }); setRecommendation({ ...r, scope: k }); });
  const approveSheet = s => act("approve-ai-sheet", async () => { const r = await ws("sync.ai.classify.approve", { id: p.id, token: recommendation.token }); patch(f.path, s.name, { kind: r.kind, confidence: 1, decided: true }); setRecommendation(null); rescan(); notify("AI classification approved: " + r.kind, { tone: "success" }); });
  const decide = (s, kind) => act("d", async () => { await ws("sync.sheet.decide", { id: p.id, file: f.path, sheet: s.name, kind }); setRecommendation(null); patch(f.path, s.name, { kind: kind || "review", confidence: kind ? 1 : 0, decided: !!kind }); rescan(); notify(s.name + ": " + (!kind ? "automatic classification restored" : kind === "review" ? "marked for review" : "saved as " + kind) + ". Used for later imports too.", { tone: "success" }); });
  return (
    <div className="sy-side">
      <Box title={count(files.length, "workbook")} className="sy-files" actions={<button className="ctl quiet" disabled={scan.loading} onClick={rescan}><RefreshCw className={scan.loading ? "spin" : ""} />Scan again</button>}>
        <ul className="sy-list">{files.map((x, i) => <li key={x.path}><button aria-current={x === f || undefined} onClick={() => choose(i)} title={x.path}><FileSpreadsheet size={17} /><span className="w-name"><b>{x.name || base(x.path)}</b><small>{[bytes(x.size), x.status && human(x.status)].filter(Boolean).join(" · ")}</small></span>{(x.sheets || []).some((s) => s.kind === "review") && <em className="sy-dot" aria-label="Needs review" />}</button></li>)}</ul>
      </Box>
      <Box title={f.name || base(f.path)} actions={<button className="ctl quiet" disabled={!!busy} onClick={() => act("r", () => ws("sync.reveal", { id: p.id, file: f.path }))}><FolderOpen />Open source</button>}>
        <p className="w-muted sy-path">{f.path}</p>
        <p className="w-muted">{ai.data?.installed ? "Local AI can review unresolved sheets using headings and classification evidence. It never receives workbook cells." : "AI sheet review is optional. Install the local model via AI Legal Agent; rules-based classification remains available."}</p>
        {!(f.sheets || []).length ? <p className="w-muted">No sheet with data.</p> : <ul className="sy-sheets">{f.sheets.map((s) => (
          <li key={s.name}>
            <div className="w-row"><b>{s.name}</b>{s.hidden && <small className="w-muted">Hidden sheet</small>}<Kind kind={s.kind} /><Meter value={s.confidence} label="Confidence" /><small className="w-muted">{s.rows != null ? count(s.rows, "row") : ""}{s.header != null ? ", heading in row " + (typeof s.header === "object" ? (s.header.row ?? 0) + 1 : Number(s.header) + 1) : ""}</small></div>
            {(s.reasons || []).length > 0 && <ul className="sy-reasons">{s.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
            <div className="w-row">
              <Field label="Belongs to"><Pick value={s.kind || "review"} list={kinds(p)} disabled={!!busy} onChange={(v) => decide(s, v)} /></Field>
              {!s.decided && s.kind && s.kind !== "review" && <button className="ctl" disabled={!!busy} onClick={() => decide(s, s.kind)}><Check />Approve</button>}
              {s.decided && <><span className="w-status ok"><CheckCircle2 size={13} />Decided</span><button className="ctl quiet" disabled={!!busy} onClick={() => decide(s, "")}>Reset to automatic</button></>}
              {s.kind === "review" && !s.decided && !s.hidden && s.header && <button className="ctl" disabled={!!busy || !ai.data?.installed || scan.loading} title={ai.data?.installed ? "Review this sheet with the on-device model" : "Install the shared model in AI Legal Agent"} onClick={() => suggestSheet(s)}>{busy === "ai-sheet" ? "Analyzing…" : "Suggest destination with AI"}</button>}
            </div>
            {recommendation?.scope === scope(s) && (recommendation.suggestion ? <div className="w-row"><p className="w-muted">AI suggests <b>{recommendation.suggestion.kind}</b> · {recommendation.suggestion.reason}. Confirm before importing.</p><button className="ctl primary" disabled={!!busy || scan.loading || s.decided || s.kind !== "review"} onClick={() => approveSheet(s)}><Check />Approve AI suggestion</button><button className="ctl quiet" disabled={!!busy} onClick={() => setRecommendation(null)}>Dismiss</button></div> : <p role="status" className="w-muted">{recommendation.reason}</p>)}
          </li>
        ))}</ul>}
      </Box>
    </div>
  );
}
/** Source columns mapped to destination columns, with confidence and review flags. */
export function Mapping({ p, scan, rescan, patchMap }) {
  const list = useMemo(() => (scan.data?.files || []).flatMap((f) => (f.sheets || []).filter((s) => s.kind && s.kind !== "irrelevant").map((s) => ({ f, s, k: f.path + "|" + s.name }))), [scan.data]);
  const [at, choose] = useState(""), [busy, act] = useAction(), { notify } = useShell(), cur = list.find((x) => x.k === at) || list[0];
  const [dest, setDest] = useState(""), names = sheetNames(p), [aiResult, setAiResult] = useState(null), ai = useLoad(() => ws("sync.ai.status"), []);
  useEffect(() => { setDest(cur && names.includes(cur.s.kind) ? cur.s.kind : cur?.s.mapping?.[0]?.dest || names[0] || ""); }, [cur?.k, cur?.s.kind]);
  if (scan.error) return <Problem text={scan.error} retry={rescan} />;
  if (!scan.data) return scan.loading ? <Loading rows={6} label="Reading the source workbooks" /> : <Blank art="sync-empty" title="Read the source folders first" action={<button className="ctl primary" onClick={rescan}><ScanSearch />Scan now</button>}>Column mapping is suggested for every relevant sheet.</Blank>;
  if (!cur) return <Blank art="sync-empty" title="No relevant sheet">Classify sheets in Workbooks first.</Blank>;
  const map = (cur.s.mapping || []).find(x => x.dest === dest)?.columns || [], cols = (p.sheets || []).find((s) => s.name === dest)?.columns || [], review = map.filter((m) => m.review);
  const scope = JSON.stringify([p.id, cur.k, dest]), result = aiResult?.scope === scope ? aiResult : null;
  const suggest = () => act("ai", async () => { setAiResult(null); const r = await ws("sync.ai.suggest", { id: p.id, file: cur.f.path, sheet: cur.s.name, dest }); setAiResult({ ...r, scope }); });
  const decide = (m, column) => act("m", async () => { await ws("sync.mapping.decide", { id: p.id, dest, source: m.source, column: column || null }); patchMap(cur.f.path, cur.s.name, dest, m.source, { dest: column || null, confidence: 1, review: false, reason: "Approved by employee" }); setAiResult(null); });
  return (
    <div className="sy-stack">
      <div className="w-row">
        <Field label="Sheet"><Pick value={cur.k} list={list.map((x) => [x.k, (x.f.name || base(x.f.path)) + " · " + x.s.name + ((x.s.mapping || []).some(m => m.columns?.some(c => c.review)) ? " (needs review)" : "")])} onChange={choose} /></Field>
        {cur.s.kind === "mixed" && <Field label="Destination sheet"><Pick value={dest} list={names} onChange={setDest} /></Field>}
        <span className="w-push w-row">{review.length > 0 && <button className="ctl" disabled={!!busy} onClick={() => act("all", async () => { for (const m of review.filter((x) => x.dest)) { await ws("sync.mapping.decide", { id: p.id, dest, source: m.source, column: m.dest }); patchMap(cur.f.path, cur.s.name, dest, m.source, { confidence: 1, review: false }); } setAiResult(null); notify("Suggestions approved.", { tone: "success" }); })}><Check />Approve {count(review.filter((x) => x.dest).length, "suggestion")}</button>}</span>
      </div>
      <Box title="Local AI mapping assistant" actions={<button className="ctl primary" disabled={!!busy || !map.length || !ai.data?.installed} onClick={suggest}>{busy === "ai" ? "Analyzing…" : "Suggest mappings with AI"}</button>}>
        <p className="w-muted">{ai.data?.installed ? "AI examines unresolved column headings and the destination schema on this computer. It never receives cell values. Review each recommendation before applying it." : "Install the shared local model in AI Legal Agent, then return here. Standard mapping still works without AI."}</p>
        {result && (result.suggestions.length ? <div className="w-table"><table aria-label="AI mapping suggestions"><thead><tr><th>Source column</th><th>Suggested destination</th><th>Review</th></tr></thead><tbody>
          {result.suggestions.map(s => <tr key={s.source}><td>{s.source}</td><td>{s.column}</td><td><button className="ctl" disabled={!!busy || !map.some(m => m.source === s.source && (!m.dest || m.review)) || map.some(m => m.source !== s.source && m.dest === s.column)} onClick={() => decide(s, s.column)}><Check />Approve</button></td></tr>)}
        </tbody></table><p className="w-muted">Model: {result.model}. Suggestions are not saved until approved. Approval refreshes the mapping; request further suggestions when ready.</p></div> : <p role="status">No additional unambiguous suggestion was returned.</p>)}
      </Box>
      <Box title={"Columns of " + cur.s.name + " → " + dest}>
        {!map.length ? <p className="w-muted">No mapping was suggested for this sheet.</p> : (
          <div className="w-table"><table aria-label="Column mapping">
            <thead><tr><th>Source column</th><th>Destination column</th><th>Confidence</th><th>Why</th></tr></thead>
            <tbody>{map.map((m) => (
              <tr key={m.source + m.index} className={m.review ? "sy-review" : ""}>
                <td><b>{m.source || "Column " + ((m.index ?? 0) + 1)}</b>{m.review && <small className="w-wait">Check this</small>}</td>
                <td><Pick aria-label={"Destination for " + m.source} value={m.dest || ""} empty="Not used" list={cols.map((c) => c.name)} disabled={!!busy} onChange={(v) => decide(m, v)} /></td>
                <td><Meter value={m.confidence} label="Confidence" /></td>
                <td className="w-muted">{m.reason}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="w-muted">Columns with a different meaning are never matched automatically. Decisions are remembered for later imports.</p>
      </Box>
    </div>
  );
}

/* ---- Live monitor ---- */
const EVENT = { progress: "", changed: "ok", published: "ok", waiting: "warn", error: "bad" };
export function Monitor({ id, project, status, publish, busy, act }) {
  const [w] = useWorkspace(), log = (w.syncLog || []).filter((e) => e.id === id), last = log.find((e) => e.type === "progress"), k = stateOf(status), active = project.active !== false && k !== "paused";
  const running = ["running", "syncing"].includes(k) || (last && last.total > 0 && last.done < last.total && log[0] === last);
  return (
    <div className="sy-stack">
      <Box title="Status" actions={<State status={status} />}>
        {running ? <Progress p={{ stage: last?.text || "Syncing", done: last?.done, total: last?.total }} live /> : <p className="w-muted">{typeof status === "object" && status?.text ? status.text : active ? "Watching the source folders. Changes are synced when files are saved and stable." : "Paused. Source folders are not watched."}</p>}
        <div className="w-row">
          {active ? <button className="ctl" disabled={!!busy} onClick={() => act("pause", () => ws("sync.pause", { id }))}><Pause />Pause</button> : <button className="ctl" disabled={!!busy} onClick={() => act("resume", () => ws("sync.resume", { id }))}><Play />Resume</button>}
          <button className="ctl primary" disabled={!!busy} aria-keyshortcuts="Control+R" title="Ctrl+R" onClick={() => act("run", () => ws("sync.run", { id }))}><RefreshCw />Sync now</button>
          <button className="ctl" disabled={!!busy} aria-keyshortcuts="Control+Shift+R" title="Ctrl+Shift+R" onClick={() => act("full", () => ws("sync.run", { id, full: true }))}><ScanSearch />Full rescan</button>
          <button className="ctl" disabled={!!busy} aria-keyshortcuts="Control+Shift+P" title="Ctrl+Shift+P" onClick={() => publish()}><Send />Publish</button>
        </div>
        <p className="w-muted sy-keys"><kbd>Ctrl</kbd>+<kbd>R</kbd> sync now · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> full rescan · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> publish · <kbd>Alt</kbd>+<kbd>1</kbd> to <kbd>8</kbd> views</p>
      </Box>
      <Box title="Recent activity" aria-live="polite">
        {!log.length ? <p className="w-muted">Events of this session appear here: progress, changes, publishing and problems. The full record is in History.</p> : <ol className="w-log sy-log">{log.slice(0, 200).map((e, i) => <li key={i} className={EVENT[e.type] === "bad" ? "error" : EVENT[e.type] === "ok" ? "success" : ""}><time>{new Date(e.at).toLocaleTimeString("en-IN")}</time>{e.text || human(e.type)}{e.total > 0 ? " (" + num(e.done) + " of " + num(e.total) + ")" : ""}</li>)}</ol>}
      </Box>
    </div>
  );
}

/* ---- Exceptions ---- */
const ISSUE_TABS = [["invalid", "Invalid"], ["duplicates", "Duplicates"], ["conflicts", "Conflicts"], ["deletions", "Deletions"], ["review", "Needs review"]];
const ACTIONS = { invalid: [["approve", "Approve"], ["quarantine", "Quarantine"], ["ignore", "Ignore"]], duplicates: [["keep", "Keep"], ["remove", "Remove"], ["ignore", "Ignore"]], conflicts: [["ignore", "Ignore"]], deletions: [["keep", "Keep"], ["remove", "Remove"]], review: [["approve", "Approve"], ["quarantine", "Quarantine"], ["ignore", "Ignore"]] };
export function Lineage({ id, dest, k, close }) {
  const r = useLoad(() => ws("sync.lineage", { id, dest, key: k }), [id, dest, k]), [, act] = useAction();
  return (
    <Drawer title={String(k)} eyebrow={"Lineage · " + (dest || "")} icon={GitBranch} close={close} footer={<button className="ctl" onClick={close}>Close</button>}>
      <div className="w-details">
        {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={3} /> : !r.data.length ? <p className="w-muted">No source is recorded for this key.</p> : (
          <ol className="sy-lineage">{r.data.map((x, i) => (
            <li key={i}>
              <div className="w-row"><FileSpreadsheet size={16} className="is-dir" /><span className="w-name" title={x.file}><b>{base(x.file)}</b><small>{x.sheet} · row {x.row} · {stamp(x.at)}</small></span><button className="ctl quiet" onClick={() => act("r", () => ws("sync.reveal", { id, file: x.file }))}><FolderOpen />Open source</button></div>
              {x.values && <dl className="sy-values">{Object.entries(x.values).map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b == null ? "" : String(b)}</dd></div>)}</dl>}
            </li>
          ))}</ol>
        )}
      </div>
    </Drawer>
  );
}
function Pick1({ x, run, busy }) {
  const list = x.options || x.candidates || [], [v, set] = useState("");
  if (!list.length) return null;
  return <><select aria-label="Value to keep" value={v} onChange={(e) => set(e.target.value)}><option value="">Choose the value to keep</option>{list.map((o, i) => <option key={i} value={String(o.id ?? i)}>{(o.value ?? o.values ?? "") + (o.file ? " · " + base(o.file) : "")}</option>)}</select><button className="ctl" disabled={busy || v === ""} onClick={() => run("pick", v)}>Use</button></>;
}
export function Exceptions({ id, rev, start }) {
  const [kind, show] = useState(start || "invalid"), [page, setPage] = useState(1), n = 50, r = useLoad(() => ws("sync.issues", { id, kind, at: (page - 1) * n, n }), [id, kind, page, rev]), [busy, act] = useAction(), [line, open] = useState(null), saved = useSaved(), { notify } = useShell();
  useEffect(() => setPage(1), [kind]);
  const rows = r.data?.rows || [], pages = Math.max(1, Math.ceil((r.data?.total || 0) / n));
  const decide = (x, action, pick) => act("d" + action, async () => { await ws("sync.issue.decide", { id, issue: x.id ?? x.issue, action, ...(pick !== undefined ? { pick } : {}) }); notify("Saved. It applies at the next sync.", { tone: "success" }); r.reload(); });
  return (
    <div className="sy-stack">
      <div className="w-row"><Tabs label="Exceptions" value={kind} onChange={show} items={ISSUE_TABS.map(([k, t]) => [k, t])} /><button className="ctl w-push" disabled={!!busy} onClick={() => act("rep", async () => saved(await ws("sync.report", { id, kind: "issues" }), "Exception report saved"))}><FileDown />Export report</button></div>
      {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={5} /> : !rows.length ? <Blank icon={CheckCircle2} title="Nothing here">{kind === "invalid" ? "Every record passed its rules." : "No record needs a decision."}</Blank> : <>
        <AutoTable label={ISSUE_TABS.find((t) => t[0] === kind)[1]} rows={rows} skip={["id", "issue", "key", "options", "candidates", "file", "values"]} extra={(x) => <>
          {kind === "conflicts" && <Pick1 x={x} busy={!!busy} run={(a, v) => decide(x, a, v)} />}
          {ACTIONS[kind].map(([a, t]) => <button key={a} className={"ctl quiet" + (a === "remove" ? " danger" : "")} disabled={!!busy} onClick={() => decide(x, a)}>{t}</button>)}
          {x.file && <button className="ctl quiet" disabled={!!busy} title={x.file} onClick={() => act("r", () => ws("sync.reveal", { id, file: x.file }))}><FolderOpen />Open source</button>}
          {x.key != null && <button className="ctl quiet" onClick={() => open({ dest: x.dest ?? x.sheet, k: x.key })}><GitBranch />Lineage</button>}
        </>} />
        {pages > 1 && <Pager page={page} pages={pages} onPage={setPage} />}
        <p className="w-muted">{count(r.data.total, "item")}. Aadhaar numbers are shown masked.</p>
      </>}
      {line && <Lineage id={id} dest={line.dest} k={line.k} close={() => open(null)} />}
    </div>
  );
}

/* ---- History ---- */
export function History({ id, rev }) {
  const v = useLoad(() => ws("sync.versions", { id }), [id, rev]), [page, setPage] = useState(1), n = 50, a = useLoad(() => ws("sync.audit", { id, at: (page - 1) * n, n }), [id, page, rev]), [busy, act] = useAction(), [back, ask] = useState(null), { notify } = useShell();
  return (
    <div className="sy-stack">
      <Box title="Published versions">
        {v.error ? <Problem text={v.error} retry={v.reload} /> : !v.data ? <Loading rows={3} /> : !v.data.length ? <Blank icon={HistoryIcon} title="Nothing published yet">Each publish keeps the previous master workbook as a version.</Blank> : (
          <div className="w-table"><table aria-label="Versions"><thead><tr><th>Version</th><th>Published</th><th>Records</th><th>Size</th><th><span className="w-sr">Actions</span></th></tr></thead>
            <tbody>{v.data.map((x, i) => <tr key={x.version}><td><b>{x.version}</b>{!i && <small className="w-muted"> current</small>}</td><td>{stamp(x.at)}</td><td>{pairs(x.counts).map(([k, c]) => k + " " + num(c)).join(", ")}</td><td>{bytes(x.size)}</td>
              <td className="w-row"><button className="ctl quiet" disabled={!!busy} onClick={() => act("r", () => ws("reveal", { path: x.file }))}><FolderOpen />Show in folder</button>{i > 0 && <button className="ctl quiet" disabled={!!busy} onClick={() => ask(x)}><RotateCcw />Roll back</button>}</td></tr>)}</tbody></table></div>
        )}
      </Box>
      <Box title="Audit log">
        {a.error ? <Problem text={a.error} retry={a.reload} /> : !a.data ? <Loading rows={4} /> : !a.data.rows?.length ? <p className="w-muted">No entry yet.</p> : <>
          <AutoTable label="Audit log" rows={a.data.rows} />
          {a.data.total > n && <Pager page={page} pages={Math.ceil(a.data.total / n)} onPage={setPage} />}
        </>}
      </Box>
      {back && <Dialog title={"Roll back to version " + back.version + "?"} close={() => ask(null)} footer={<><button className="ctl" onClick={() => ask(null)}>Cancel</button><button className="ctl primary" disabled={!!busy} onClick={() => act("rb", async () => { const r = await ws("sync.rollback", { id, version: back.version }); ask(null); notify("Version " + back.version + " restored as " + base(r?.file) + ".", { tone: "success" }); v.reload(); a.reload(); })}><RotateCcw />Roll back</button></>}>
        <p>The master workbook of {stamp(back.at).toLowerCase()} becomes the current one. The current workbook is kept as a version, so this can be undone.</p>
      </Dialog>}
    </div>
  );
}
