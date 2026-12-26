import React, { useState } from "react";
import { Activity, Download, ScrollText, Search, ShieldCheck, ShieldAlert } from "lucide-react";
import { appName } from "./catalog.js";
import { Blank, Box, JobCard, Loading, Output, Page, Problem, useAction, useShell } from "./parts.jsx";
import { isActive, useLoad, useWorkspace, ws } from "./ws.js";
const APPS = ["checker", "extraction", "sort", "bulk-mail", "certi", "ojt", "split", "sidh", "letter", "payslip", "compress", "studio", "datahub", "admin", "desktop"];
const Rows = ({ rows, admin }) => (
  <div className="w-table"><table><thead><tr><th>Date and time</th>{admin && <><th>Employee</th><th>Device</th></>}<th>Application</th><th>Action</th><th>Result</th><th>File</th><th>Details</th></tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.at + i}><td className="w-num">{new Date(r.at).toLocaleString("en-IN")}</td>{admin && <><td>{r.employee || r.employeeId}</td><td>{r.device}</td></>}<td>{appName(r.app)}</td><td>{r.action}</td><td><span className={"w-result " + r.result}>{r.result}</span>{r.errorCode && <code>{r.errorCode}</code>}</td><td className="w-path" title={r.file}>{r.file}</td><td>{r.note}</td></tr>)}</tbody></table></div>
);
const Filter = ({ q, set, admin }) => (
  <div className="w-filters">
    <label className="w-find"><Search size={15} /><input type="search" aria-label="Search activity" placeholder="Search actions, files and errors" value={q.q} onChange={(e) => set({ ...q, q: e.target.value })} /></label>
    <select aria-label="Application" value={q.app} onChange={(e) => set({ ...q, app: e.target.value })}><option value="">All applications</option>{APPS.map((a) => <option key={a} value={a}>{appName(a)}</option>)}</select>
    <select aria-label="Result" value={q.result} onChange={(e) => set({ ...q, result: e.target.value })}><option value="">All results</option><option value="success">Success</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></select>
    {admin && <><label>From <input type="date" value={q.from} onChange={(e) => set({ ...q, from: e.target.value })} /></label><label>To <input type="date" value={q.to} onChange={(e) => set({ ...q, to: e.target.value })} /></label></>}
  </div>
);
const EMPTY = { q: "", app: "", result: "", from: "", to: "" };
export function ActivityPage({ feed }) {
  const [w] = useWorkspace(),
    [q, set] = useState(EMPTY),
    live = w.jobs.filter(isActive),
    done = w.jobs.filter((j) => !isActive(j));
  const mine = useLoad(() => ws("activity.mine", { limit: 500 }), [done.length]);
  const words = q.q.toLowerCase().trim().split(/\s+/).filter(Boolean),
    rows = (mine.data || []).filter((r) => (!q.app || r.app === q.app) && (!q.result || r.result === q.result) && words.every((x) => JSON.stringify(r).toLowerCase().includes(x)));
  return (
    <Page title="Activity" desc="Running work, finished jobs and your history on this computer." icon={Activity}>
      <Box title="Live jobs">{live.length || feed.live ? <div className="w-jobs">{live.map((j) => <JobCard key={j.id} job={j} />)}{feed.live && <p className="w-muted">Active application: {feed.live.done} of {feed.live.total}</p>}</div> : <p className="w-muted">No jobs are running.</p>}</Box>
      {done.length > 0 && <Box title="Finished this session"><div className="w-jobs">{done.map((j) => <JobCard key={j.id} job={j} />)}</div></Box>}
      <Box title="History"><Filter q={q} set={set} />{mine.error ? <Problem text={mine.error} retry={mine.reload} /> : mine.loading && !mine.data ? <Loading /> : rows.length ? <Rows rows={rows} /> : <Blank icon={ScrollText} title="No matching activity">Change the filters or start a job.</Blank>}</Box>
    </Page>
  );
}
export function AuditPage() {
  const [q, set] = useState(EMPTY),
    [busy, act] = useAction(),
    { notify, seen } = useShell(),
    r = useLoad(() => new Promise((ok) => setTimeout(ok, 200)).then(() => ws("audit.query", q)), [JSON.stringify(q)]);
  const save = (format) => act(format, async () => { const f = await ws("audit.export", { ...q, format }); seen(f); notify("Audit log exported", { tone: "success", action: "Show", run: () => ws("reveal", { path: f }).catch((e) => notify(e.message)) }); });
  return (
    <Page title="Audit Logs" desc="Work on this computer by every employee. Records cannot be changed from the application." art="audit" actions={<><button className="ctl" disabled={!!busy} onClick={() => save("csv")}><Download />Export CSV</button><button className="ctl primary" disabled={!!busy} onClick={() => save("xlsx")}><Download />Export Excel</button></>}>
      <Box><Filter q={q} set={set} admin />
        {r.data && <p className={"w-note " + (r.data.chain.ok ? "ok" : "bad")}>{r.data.chain.ok ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}{r.data.chain.ok ? "Integrity check passed. No record was changed outside the application." : "Integrity check failed in " + r.data.chain.bad.join(", ")}{r.data.shared !== "off" && (r.data.shared === "ok" ? " NAS copy is on." : " NAS copy failed: " + r.data.shared)}</p>}
        {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={8} /> : r.data.rows.length ? <><Rows rows={r.data.rows} admin />{r.data.rows.length === 500 && <p className="w-muted">The newest 500 records are shown. Export includes every match.</p>}</> : <Blank icon={ScrollText} title="No matching records">Change the filters or dates.</Blank>}
      </Box>
      <Output />
    </Page>
  );
}
