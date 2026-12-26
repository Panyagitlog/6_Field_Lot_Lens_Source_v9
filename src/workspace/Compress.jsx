import React, { useState } from "react";
import { Archive, Gauge, Play, ShieldCheck, SlidersHorizontal, Target, TriangleAlert, Zap } from "lucide-react";
import { AppJobs, Box, Files, Output, Page, useAction, useShell } from "./parts.jsx";
import { useWorkspace, ws } from "./ws.js";
const MODES = [
  ["lossless", "Lossless", "Content stays identical. Every result is checked.", ShieldCheck],
  ["target", "Target size", "Get as close as possible to a size you set.", Target],
  ["balanced", "Balanced", "Smaller images at good quality. Lossy.", Gauge],
  ["maximum", "Maximum", "Smallest practical size. Visible quality loss. Lossy.", Zap],
  ["custom", "Custom", "Choose image size and quality. Lossy.", SlidersHorizontal],
  ["archive", "Archive", "Pack files and folders into 7Z, ZIP or TAR.ZST.", Archive],
];
const UNIT = { KB: 1024, MB: 1048576, GB: 1073741824 };
export default function Compress({ input }) {
  const [w] = useWorkspace(),
    [files, setFiles] = useState(input?.files || []),
    [mode, setMode] = useState(input?.mode || "lossless"),
    [size, setSize] = useState(1),
    [unit, setUnit] = useState("MB"),
    [scope, setScope] = useState("each"),
    [approve, setApprove] = useState(false),
    [maxDim, setDim] = useState(2000),
    [quality, setQuality] = useState(80),
    [format, setFormat] = useState("7z"),
    [name, setName] = useState("Archive"),
    [busy, act] = useAction(),
    { notify } = useShell();
  const lossy = ["balanced", "maximum", "custom"].includes(mode),
    ready = files.length && w.output && !busy && !(lossy && !approve) && !(mode === "target" && !(size > 0));
  const go = () => act("run", async () => {
    const options = { mode, approveLossy: approve, ...(mode === "target" ? { target: Math.round(size * UNIT[unit]), scope } : mode === "custom" ? { maxDim, quality } : mode === "archive" ? { format, name } : {}) };
    await ws("compress.run", { files: files.map((f) => f.path), options });
    notify("Compression started");
  });
  return (
    <Page title="Precision Compress" desc="Originals are never changed. A result is saved only when it is smaller and passes its checks." art="compress">
      <div className="w-columns">
        <div>
          <Box title="Files"><Files files={files} setFiles={setFiles} kind="any" hint="PDF, Office, images, ZIP, video, audio and text. Folders can be archived." /></Box>
          <AppJobs app="compress" title="Results" />
        </div>
        <div>
          <Box title="Method">
            <div className="w-modes" role="radiogroup" aria-label="Compression method">{MODES.map(([id, t, d, I]) => <button key={id} role="radio" aria-checked={mode === id} onClick={() => { setMode(id); setApprove(false); }}><I size={17} /><span><b>{t}</b><small>{d}</small></span></button>)}</div>
            {mode === "target" && <div className="w-params"><label className="w-field"><span>Target size</span><span className="w-row"><input type="number" min="0.01" step="any" value={size} onChange={(e) => setSize(Number(e.target.value))} /><select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value)}>{Object.keys(UNIT).map((u) => <option key={u}>{u}</option>)}</select></span></label><label className="w-field"><span>Applies to</span><select value={scope} onChange={(e) => setScope(e.target.value)}><option value="each">Each file</option><option value="combined">All files together</option></select></label></div>}
            {mode === "custom" && <div className="w-params"><label className="w-field"><span>Longest image side (px)</span><input type="number" min={100} max={20000} value={maxDim} onChange={(e) => setDim(Number(e.target.value))} /></label><label className="w-field"><span>Image quality ({quality}%)</span><input type="range" min={10} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} /></label></div>}
            {mode === "archive" && <div className="w-params"><label className="w-field"><span>Format</span><select value={format} onChange={(e) => setFormat(e.target.value)}><option value="7z">7Z, smallest</option><option value="zip">ZIP, opens everywhere</option><option value="tar.zst">TAR.ZST, fast</option></select></label><label className="w-field"><span>Archive name</span><input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label></div>}
            {(lossy || mode === "target") && <label className="w-check w-warn"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} /><span><b><TriangleAlert size={14} /> Allow quality reduction</b><small>{mode === "target" ? "Without this, only lossless methods are used and the target may not be reached." : "Images, audio and video lose detail that cannot be recovered from the new file. Keep the originals."}</small></span></label>}
          </Box>
          <Box><Output /><button className="ctl primary w-run" disabled={!ready} onClick={go}><Play />{mode === "archive" ? "Create archive" : "Compress"}{files.length ? " " + files.length + (files.length === 1 ? " item" : " items") : ""}</button><p className="w-muted">Signed PDFs and files that cannot get smaller are skipped. A target size is not possible for every file.</p></Box>
        </div>
      </div>
    </Page>
  );
}
