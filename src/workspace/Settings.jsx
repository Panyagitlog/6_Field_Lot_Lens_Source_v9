import React, { useEffect, useState } from "react";
import { Database, Droplet, Gem, Monitor, Moon, Palette, RefreshCw, RotateCcw, Save, Sun } from "lucide-react";
import SoftwareUpdates from "../components/SoftwareUpdates.jsx";
import { Box, Loading, Page, Problem, Tabs, useAction, useShell } from "./parts.jsx";
import { useLoad, useWorkspace, ws } from "./ws.js";
export const THEMES = [["system", "System", Monitor], ["light", "Light", Sun], ["dark", "Dark", Moon]];
// A style is the look; the mode above picks its light or dark side. Classic is the mint identity.
export const STYLES = [["classic", "Classic", Palette], ["luxe", "Luxe", Gem], ["glass", "Glass", Droplet], ["forest", "Forest", Palette], ["emerald", "Emerald", Palette], ["slate", "Slate", Palette], ["aura", "Aura", Palette], ["crimson", "Crimson", Palette]];
export const STYLE_NAMES = STYLES.map(([id]) => id);
export const Choice = ({ label, value, items, onChange }) => <div className="w-switch text" role="group" aria-label={label}>{items.map(([id, t, I]) => <button key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{I && <I size={15} />}{t}</button>)}</div>;
const STYLE_DESCRIPTIONS = { classic: "Original mint", luxe: "Monochrome", glass: "Translucent blue", forest: "Pine & lime", emerald: "White & green", slate: "Cool neutral", aura: "Coral & mint", crimson: "Black, red & white" };
export function StyleChoice({ value, onChange }) {
  return <div className="wc-style-picker" role="group" aria-label="Style">{STYLES.map(([id, title]) => <button key={id} type="button" data-style={id} aria-pressed={value === id} onClick={() => onChange(id)}><span className="wc-style-sample" aria-hidden="true"><i /><i /><i /></span><b>{title}</b><small>{STYLE_DESCRIPTIONS[id]}</small></button>)}</div>;
}
const RIGHTS = { studio: "Use Document Studio", compress: "Use Precision Compress", hubRead: "Browse and search DataHub", connect: "Use DataHub Connect", whatsapp: "Use WhatsApp Scheduler", lectureflow: "Use LectureFlow (Google Meet lectures)", legal: "Use AI Legal Agent", vox: "Use Vox Studio", data: "Use DataLens AI Studio", sync: "Use Master Sync Studio", hubWrite: "Copy and change files in the DataHub workspace", restore: "Restore and undo work of other employees", audit: "View audit logs" };
function Policy() {
  const r = useLoad(() => ws("config.get"), []),
    [, store] = useWorkspace(),
    [f, set] = useState(null),
    [busy, act] = useAction(),
    { notify } = useShell();
  useEffect(() => { if (r.data) set({ ...r.data, restricted: r.data.restricted.join("\n"), localRoots: r.data.localRoots.join("\n") }); }, [r.data]);
  if (r.error) return <Problem text={r.error} retry={r.reload} />;
  if (!f) return <Loading />;
  const text = (k, label, hint) => <label className="w-field"><span>{label}</span><input value={f[k]} onChange={(e) => set({ ...f, [k]: e.target.value })} />{hint && <small>{hint}</small>}</label>,
    num = (k, label, hint, max) => <label className="w-field"><span>{label}</span><input type="number" min={0} max={max} value={f[k] ?? 0} onChange={(e) => set({ ...f, [k]: Number(e.target.value) })} /><small>{hint}</small></label>,
    flag = (k, label, hint) => <label className="w-check"><input type="checkbox" checked={!!f[k]} onChange={(e) => set({ ...f, [k]: e.target.checked })} /><span>{label}<small>{hint}</small></span></label>,
    lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const save = () => act("s", async () => {
    const next = { nasRoot: f.nasRoot.trim(), workspace: f.workspace.trim(), tempDir: f.tempDir.trim(), restricted: lines(f.restricted), localRoots: lines(f.localRoots), ocrIndexing: f.ocrIndexing, sharedAudit: f.sharedAudit, retentionDays: f.retentionDays, auditMonths: f.auditMonths, autoScanHours: f.autoScanHours || 0, identifiers: f.identifiers, permissions: f.permissions, connect: f.connect };
    const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(r.data[k] ?? 0)));
    if (!Object.keys(patch).length) return notify("Nothing changed.");
    if (await ws("config.set", { patch })) { notify("Policy saved on this computer", { tone: "success" }); r.reload(); store.load(); }
  });
  return (
    <>
      <p className="w-note">These settings apply to this computer only. Windows and NAS folder permissions always apply as well.</p>
      <Box title="Locations"><div className="w-params">{text("nasRoot", "NAS root", "Every folder here is read-only except the workspace.")}{text("workspace", "DataHub workspace", "The only NAS folder this application may write to.")}{text("tempDir", "Temporary folder", "Leave empty for the Windows default. Must be a local drive.")}<label className="w-field"><span>Restricted folders</span><textarea rows={3} value={f.restricted} onChange={(e) => set({ ...f, restricted: e.target.value })} /><small>One per line, relative to the NAS root. Closed to everyone in this application.</small></label><label className="w-field"><span>Other readable folders</span><textarea rows={3} value={f.localRoots} onChange={(e) => set({ ...f, localRoots: e.target.value })} /><small>One full path per line.</small></label></div></Box>
      <Box title="Head Office permissions"><div className="w-checks">{Object.entries(RIGHTS).map(([k, t]) => <label key={k} className="w-check"><input type="checkbox" checked={!!f.permissions.HO[k]} onChange={(e) => set({ ...f, permissions: { HO: { ...f.permissions.HO, [k]: e.target.checked } } })} />{t}</label>)}</div></Box>
      <Box title="DataHub Connect"><div className="w-params">{[["fileMB", "Largest shared file (MB)", "Checked before a file is copied.", 1, 51200], ["removals", "Removals within one hour", "This many or more is listed as an observation.", 2, 10000], ["changes", "Moves and renames within one hour", "This many or more is listed as an observation.", 2, 10000], ["refused", "Refused actions within one hour", "This many or more is listed as an observation.", 2, 10000]].map(([k, t, h, min, max]) => <label key={k} className="w-field"><span>{t}</span><input type="number" min={min} max={max} value={f.connect[k]} onChange={(e) => set({ ...f, connect: { ...f.connect, [k]: Number(e.target.value) } })} /><small>{h}</small></label>)}</div></Box>
      <Box title="Indexing"><div className="w-params">{num("autoScanHours", "Automatic scan interval (hours)", "0 turns it off. Only changed files are read.", 168)}<label className="w-field"><span>Maxess code pattern</span><input value={f.identifiers.maxess} onChange={(e) => set({ ...f, identifiers: { ...f.identifiers, maxess: e.target.value } })} /><small>Optional regular expression.</small></label><label className="w-field"><span>JU registration pattern</span><input value={f.identifiers.registration} onChange={(e) => set({ ...f, identifiers: { ...f.identifiers, registration: e.target.value } })} /><small>Optional regular expression.</small></label></div>{flag("ocrIndexing", "Read scanned documents with OCR", "Slower. Runs on this computer.")}</Box>
      <Box title="Retention"><div className="w-params">{num("retentionDays", "Backup retention (days)", "0 keeps every backup. Otherwise 30 days or more. Deletion always needs an administrator.", 3650)}{num("auditMonths", "Audit log retention (months)", "6 to 120 months.", 120)}</div>{flag("sharedAudit", "Also write the audit log to the DataHub workspace", "Creates one file per computer under Reports.")}</Box>
      <div className="w-row"><button className="ctl primary" disabled={!!busy} onClick={save}><Save />Save policy</button><button className="ctl" onClick={() => set({ ...f, ...f.defaults, restricted: f.defaults.restricted.join("\n"), localRoots: f.defaults.localRoots.join("\n") })}><RotateCcw />Fill in defaults</button></div>
    </>
  );
}
export default function Settings({ theme, setTheme, look, setLook, density, setDensity, reduce, setReduce, update, admin, section }) {
  const [tab, setTab] = useState(section || "general");
  return (
    <Page className="ll-settings" title="Settings" icon={Palette}>
      {admin && <Tabs label="Settings sections" value={tab} onChange={setTab} items={[["general", "General", Palette], ["policy", "Workspace policy", Database]]} />}
      {tab === "policy" && admin ? <Policy /> : <>
        <Box title="Appearance"><div className="w-setting"><span><b>Theme</b><small>System follows Windows.</small></span><Choice label="Theme" value={theme} items={THEMES} onChange={setTheme} /></div><div className="w-setting"><span><b>Style</b><small>Choose a visual style. Each supports light and dark.</small></span><StyleChoice value={look} onChange={setLook} /></div><div className="w-setting"><span><b>Density</b><small>Compact shows more on small screens.</small></span><Choice label="Density" value={density} items={[["comfortable", "Comfortable"], ["compact", "Compact"]]} onChange={setDensity} /></div><label className="w-setting"><span><b>Reduce motion</b><small>Also follows the Windows setting.</small></span><input type="checkbox" checked={reduce} onChange={(e) => setReduce(e.target.checked)} /></label></Box>
        <Box title="Keyboard shortcuts"><dl className="w-keys">{[["Ctrl K", "Search the workspace"], ["Alt Home", "Go to Home"], ["Ctrl Shift C", "Open DataHub Connect. Its other shortcuts are in its Settings."], ["Ctrl P", "Prepare selected payslips for printing"], ["Ctrl F", "Search trainee records in Payroll Studio"], ["Ctrl Z", "Undo in the page organizer and PDF editor"], ["↑ ↓", "Move between results"], ["Esc", "Close a dialog or menu"]].map(([k, t]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{t}</dd></div>)}</dl></Box>
        <Box title="Software updates" actions={<RefreshCw size={15} aria-hidden />}>{window.desktop?.platform === "linux" ? <p>Linux packages are installed by your administrator. Windows releases are managed separately.</p> : <SoftwareUpdates updates={update.updates} onCheck={update.check} onUpdate={update.onUpdate} />}</Box>
        <p className="w-muted">6 Field Lot Lens {update.version} · Developed by Pranav Phalke · Software Engineer, AI &amp; Automation</p>
      </>}
    </Page>
  );
}
