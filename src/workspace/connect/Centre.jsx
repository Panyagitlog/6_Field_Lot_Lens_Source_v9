import React, { useEffect, useState } from "react";
import { Activity, ArchiveRestore, Download, HardDriveDownload, RefreshCw, ServerCog, ShieldAlert, ShieldCheck, Sheet, Trash2 } from "lucide-react";
import { AppJobs, Blank, Box, Loading, Problem, Table, Tabs, useAction, useShell } from "../parts.jsx";
import { AppIcon } from "../art.jsx";
import { appName, catalog } from "../catalog.js";
import { base, bytes, count, useLoad, useWorkspace, when, ws } from "../ws.js";
import { Presence, today } from "./kit.jsx";
const ago = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA");
const None = () => <span className="w-muted">Not available</span>;
function Feed({ boss, target }) {
  const [w] = useWorkspace(),
    [q, set] = useState({ q: target?.q || "", employee: "", device: "", app: "", result: "", from: ago(7), to: "" }),
    [tick, next] = useState(0),
    r = useLoad(() => (boss ? ws("connect.activity", q) : ws("activity.mine", { limit: 300 }).then((rows) => ({ rows, on: true, broken: [], mine: true }))), [JSON.stringify(q), tick]),
    put = (k) => (e) => set({ ...q, [k]: e.target.value });
  useEffect(() => { const t = setInterval(() => !document.hidden && next((n) => n + 1), 30000); return () => clearInterval(t); }, []);
  const devices = [...new Set((r.data?.rows || []).map((x) => x.device).filter(Boolean))].sort();
  return (
    <>
      {boss && <div className="w-row c-bar"><input type="search" aria-label="Search activity" placeholder="File, action or operation ID" value={q.q} onChange={put("q")} /><select aria-label="Employee" value={q.employee} onChange={put("employee")}><option value="">All employees</option>{w.connect.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select><select aria-label="Computer" value={q.device} onChange={put("device")}><option value="">All computers</option>{devices.map((d) => <option key={d}>{d}</option>)}</select><select aria-label="Application" value={q.app} onChange={put("app")}><option value="">All applications</option>{catalog.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select><select aria-label="Result" value={q.result} onChange={put("result")}><option value="">All results</option><option value="success">Successful</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></select><label className="c-date">From<input type="date" value={q.from} onChange={put("from")} /></label><label className="c-date">To<input type="date" value={q.to} onChange={put("to")} /></label></div>}
      {r.error ? <Problem text={r.error} retry={r.reload} /> : !r.data ? <Loading rows={6} /> : <>
        {boss && !r.data.on && <Problem text="Computers do not write their audit log to the workspace yet. Turn on “Also write the audit log to the DataHub workspace” in Settings on each computer. Earlier activity stays on the computer where it happened." />}
        {r.data.broken.map((b) => <Problem key={b.computer} text={"The audit record of " + b.computer + " was changed or is incomplete: " + b.where} />)}
        {r.data.rows.length ? <Table label="Activity" headers={["Time", ...(r.data.mine ? [] : ["Employee"]), "Computer", "IP address", "Application", "Action", "File or details", "Result"]} rows={r.data.rows.map((x) => [when(x.at), ...(r.data.mine ? [] : [x.employee || x.employeeId]), x.device, x.ip, appName(x.app), x.action, x.file ? base(x.file) : x.note, <span key="r" className={"c-result " + x.result}>{x.result === "success" ? "Successful" : x.result === "failed" ? "Failed" + (x.errorCode ? " (" + x.errorCode + ")" : "") : x.result === "cancelled" ? "Cancelled" : "Recorded"}</span>])} /> : <Blank icon={Activity} title="No activity matches">{boss ? "Try a longer period or fewer filters." : "Your work in the workspace is listed here."}</Blank>}
        <p className="w-muted">{boss ? "Reported by each computer. An IP address shows where a request came from, not who sent it. Message text is never recorded here." : "Only you and administrators with audit access can see this list."}</p>
      </>}
    </>
  );
}
function Removals() {
  const [w] = useWorkspace(),
    r = useLoad(() => ws("connect.removals"), [w.revision]),
    [, act] = useAction(),
    { notify } = useShell();
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  return <>{r.data.length ? <Table label="Removed files" headers={["Time", "Employee", "Computer", "IP address", "File", "Folder", "Size", "SHA-256", "Backup", ""]} rows={r.data.map((x) => [when(x.at), x.employee, x.device, x.ip || <None key="i" />, x.name, x.folder, bytes(x.size), <code key="h" title={x.hash}>{x.hash.slice(0, 12)}</code>, x.backup ? "Kept" : <None key="b" />, x.backup && <button key="r" className="ctl" onClick={() => act("r", async () => { if (await ws("hub.restore", { id: x.id, asNew: true })) notify("Restored as a new copy", { tone: "success" }); })}><ArchiveRestore />Restore copy</button>])} /> : <Blank icon={Trash2} title="No file has been removed">Files removed through DataHub are listed here with the employee, computer and backup.</Blank>}<p className="w-note">This list covers removals made in DataHub. A file deleted in Windows Explorer can be traced only when auditing is turned on at the NAS.</p></>;
}
function Watch() {
  const [w] = useWorkspace(),
    r = useLoad(() => ws("connect.alerts"), [w.revision]);
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  return <><p className="w-note">These are rule-based observations from the last 7 days, not confirmed attacks. Check them with the employee before acting. Limits are set in Settings, Workspace policy.</p>{r.data.list.length ? <ul className="c-lines c-alerts">{r.data.list.map((a, i) => <li key={i}><ShieldAlert size={18} /><span><b>{a.rule}</b><small>{when(a.at)}{a.employee ? " · " + a.employee : ""}{a.device ? " · " + a.device : ""}</small><p>{a.detail}</p></span></li>)}</ul> : <Blank art="calm" title="Nothing to check">{r.data.on ? "No rule matched in the records of " + count(r.data.computers.length, "computer") + "." : "The shared audit log is off, so only computers that wrote records earlier are covered."}</Blank>}</>;
}
function Growth({ list }) {
  if (list.length < 2) return <p className="w-muted">Storage growth is shown after this page has been opened on two different days.</p>;
  const d = list.slice(-60),
    lo = Math.min(...d.map((x) => x.used)),
    hi = Math.max(...d.map((x) => x.used)),
    y = (v) => 60 - ((v - lo) / (hi - lo || 1)) * 52,
    x = (i) => (i / (d.length - 1)) * 300;
  return <figure className="c-growth"><svg viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label={"Used space from " + bytes(d[0].used) + " to " + bytes(d.at(-1).used)}><polyline points={d.map((p, i) => x(i) + "," + y(p.used)).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg><figcaption>{d[0].day}: {bytes(d[0].used)} used. {d.at(-1).day}: {bytes(d.at(-1).used)} used.</figcaption></figure>;
}
function Server({ boss }) {
  const [w] = useWorkspace(),
    [tick, next] = useState(0),
    r = useLoad(() => ws("connect.health"), [tick]),
    [busy, act] = useAction();
  useEffect(() => { const t = setInterval(() => !document.hidden && next((n) => n + 1), 60000); return () => clearInterval(t); }, []);
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  if (!r.data) return <Loading rows={6} />;
  const h = r.data,
    used = h.space && h.space.total - h.space.free,
    share = h.space ? Math.round((used / h.space.total) * 100) : 0,
    s = w.connect,
    off = Math.round(h.clock / 1000);
  const fact = (t, v) => <><dt>{t}</dt><dd>{v ?? <None />}</dd></>;
  return (
    <>
      <div className="w-grid2">
        <Box title="NAS connection" actions={<button className="ctl quiet" aria-label="Refresh" onClick={() => next(tick + 1)}><RefreshCw /></button>}>
          <dl className="c-facts">{fact("Connection", h.online ? <span className="c-ok">Connected</span> : <span className="c-bad">Not connected</span>)}{fact("Last exchange", h.lastSync ? when(h.lastSync) : null)}{fact("Read response", h.latency.read != null ? h.latency.read + " ms" : null)}{fact("Write response", h.latency.write != null ? h.latency.write + " ms" : null)}{fact("Clock difference", Math.abs(off) < 2 ? "None" : Math.abs(off) + " s " + (off > 0 ? "behind the NAS" : "ahead of the NAS") + ", corrected")}{fact("Messages waiting here", h.waiting)}{fact("Processor, memory, disk health")}{fact("Server audit log", h.serverAudit ? "Connected" : "Not connected")}</dl>
          <p className="w-muted">The NAS does not report its processor, memory or disk health to this application. Use the administration page of the NAS for those.</p>
        </Box>
        <Box title="Storage">{h.space ? <><p className="w-lead"><b>{bytes(h.space.free)}</b> free of {bytes(h.space.total)}</p><progress className="c-meter" max={100} value={share} aria-label={share + "% used"} />{share >= 90 && <Problem text="Less than 10% of the NAS is free." />}<Growth list={h.growth} /></> : <p className="w-muted">Not available while the NAS is disconnected.</p>}</Box>
      </div>
      <div className="w-grid2">
        <Box title="Stored conversations">
          <dl className="c-facts">{fact("Events on this computer", h.events.toLocaleString("en-IN"))}{fact("Missing or damaged events", h.gaps.length || "None")}{fact("DataHub backups", h.backup ? count(h.backup.backups, "backup") + ", " + bytes(h.backup.bytes) : null)}{fact("Failed operations", h.backup ? h.backup.failed || "None" : null)}</dl>
          {h.gaps.length > 0 && <><Problem text="Some events could not be read. A computer that has read them can restore them with “Check and repair”." /><Table label="Missing events" headers={["Written by", "Number", "Problem", "First seen"]} rows={h.gaps.map((g) => [g.by, g.seq, g.reason, when(g.at)])} /></>}
          <div className="w-row"><button className="ctl" disabled={!!busy || !h.online} onClick={() => act("v", () => ws("connect.verify"))}><ShieldCheck />Check and repair</button><button className="ctl" disabled={!!busy || !h.online} onClick={() => act("b", () => ws("connect.backup"))}><HardDriveDownload />Back up to another disk</button></div>
          <p className="w-muted">Backups on the same NAS do not protect against losing the NAS or against ransomware.</p>
        </Box>
        <Box title={boss ? "Computers" : "Your computers"}><Table label="Computers" headers={["Employee", "Computer", "IP address", "Version", "Status"]} rows={h.devices.map((d) => [d.name, d.device, d.ip || <None key="i" />, d.version || <None key="v" />, d.online ? <Presence key="s" state={d.state} /> : "Last seen " + when(d.at).toLowerCase()])} /></Box>
      </div>
      <AppJobs app="connect" title="Checks and backups" limit={3} />
      {!s.online && s.error && <Problem text={s.error} />}
    </>
  );
}
const REPORTS = [["tasks", "Tasks", "Tasks and reviews with status and decision"], ["files", "Shared files", "Files, senders, conversations and SHA-256"], ["acknowledgements", "Acknowledgements", "Who acknowledged each announcement"], ["activity", "Activity", "Audit records of all computers", 1], ["removals", "File removals", "Removed files with employee and backup", 1], ["alerts", "Security observations", "Rule matches of the last 7 days", 1], ["devices", "Devices", "Computers, versions and last contact", 1], ["storage", "Storage history", "Measured use by day", 1]];
function Reports({ boss }) {
  const [q, set] = useState({ from: ago(30), to: today(), format: "xlsx" }),
    [busy, act] = useAction(),
    { notify, seen } = useShell();
  const make = (kind) => act(kind, async () => { const f = await ws("connect.report", { kind, ...q }); seen(f); notify("Report saved", { tone: "success", action: "Show", run: () => ws("reveal", { path: f }).catch((e) => notify(e.message, { tone: "error" })) }); });
  return <><div className="w-row c-bar"><label className="c-date">From<input type="date" value={q.from} onChange={(e) => set({ ...q, from: e.target.value })} /></label><label className="c-date">To<input type="date" value={q.to} onChange={(e) => set({ ...q, to: e.target.value })} /></label><select aria-label="Format" value={q.format} onChange={(e) => set({ ...q, format: e.target.value })}><option value="xlsx">Excel</option><option value="csv">CSV</option><option value="pdf">PDF</option></select></div>
    <ul className="c-lines c-reports">{REPORTS.filter((r) => boss || !r[3]).map(([k, t, d]) => <li key={k}><Sheet size={18} /><span><b>{t}</b><small>{d}</small></span><button className="ctl" disabled={!!busy} onClick={() => make(k)}><Download />{busy === k ? "Creating" : "Create"}</button></li>)}</ul>
    <p className="w-muted">Every report states its period, its source and what the source does not cover. Reports include only conversations you belong to.</p></>;
}
export default function Centre({ target }) {
  const [w] = useWorkspace(),
    boss = !!w.boot.permissions.audit,
    [tab, go] = useState(target?.section || "feed");
  return (
    <div className="c-page">
      <div className="c-title"><AppIcon id={{ feed: "c-activity", removals: "c-activity", watch: "c-alerts", server: "c-health", reports: "c-tasks" }[tab]} size={52} /><Tabs label="Activity sections" value={tab} onChange={go} items={[["feed", boss ? "Activity feed" : "My activity", Activity], ...(boss ? [["removals", "File removals", Trash2], ["watch", "Security observations", ShieldAlert]] : []), ["server", "NAS and storage", ServerCog], ["reports", "Reports", Sheet]]} /></div>
      {tab === "feed" ? <Feed boss={boss} target={target} /> : tab === "removals" ? <Removals /> : tab === "watch" ? <Watch /> : tab === "server" ? <Server boss={boss} /> : <Reports boss={boss} />}
    </div>
  );
}
