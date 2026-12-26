import React, { useEffect, useState } from 'react';
import { FolderOpen, ArchiveRestore, HardDriveDownload, X } from 'lucide-react';
import { et } from './ui.jsx';

export function Settings({ run, say }) {
  const [i, setI] = useState(null), [busy, setBusy] = useState(false);
  const load = () => et.info().then(setI);
  useEffect(() => { load(); }, []);
  if (!i) return null;
  const s = i.settings, set = async (f) => { if (await run(f)) load(); };
  const last = s.lastBackup ? new Date(s.lastBackup).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
  const Folder = ({ k, v }) => <div className="row"><button className="btn" onClick={() => set(() => et.folder(k))}><FolderOpen size={16} />{v ? 'Change folder' : 'Choose folder'}</button>{v && <><code>{v}</code><button className="icon" aria-label="Stop using this folder" onClick={() => set(() => et.folder(k, true))}><X size={16} /></button></>}</div>;
  return <section className="pad settings"><h1>Settings</h1>
    <section><div><h2>Your name</h2><p>Saved with calls and marks you make, so teammates know who did it.</p></div><input aria-label="Your name" defaultValue={s.operator || ''} maxLength={60} onBlur={(e) => e.target.value !== (s.operator || '') && set(() => et.set('operator', e.target.value.trim())).then(() => say('Name saved'))} /></section>
    <section><div><h2>Sound on the Live screen</h2><p>A short tone when a student is marked done, and a different one when a screenshot needs review.</p></div><label className="tick"><input type="checkbox" checked={s.sound !== 'off'} onChange={(e) => set(() => et.set('sound', e.target.checked ? 'on' : 'off'))} />Play sounds</label></section>
    <section><div><h2>Backup</h2><p>Copies all exams, screenshots and students to a folder once a day when the app opens. Use a pen drive or another disk, so one disk failure cannot lose both copies.</p></div><div><Folder k="backupDir" v={s.backupDir} />
      <p className="hint">Last backup: {last}</p><div className="row"><button className="btn" disabled={!s.backupDir || busy} onClick={async () => { setBusy(true); const r = await run(et.backup); setBusy(false); if (r) { say('Backup made'); load(); } }}><HardDriveDownload size={16} />{busy ? 'Backing up' : 'Back up now'}</button><button className="btn" onClick={() => run(et.restore)}><ArchiveRestore size={16} />Restore a backup</button></div></div></section>
    <section><div><h2>New versions</h2><p>Choose a shared folder where new Exam Tracker ZIP files are kept, with the version in the file name. The app tells you when a newer one is there.</p></div><Folder k="updateDir" v={s.updateDir} /></section>
    <section><div><h2>About</h2></div><dl className="about"><dt>App</dt><dd>DMCFS Exam Tracker {i.version}</dd><dt>Developed by</dt><dd>Pranav Phalke, DMCFS</dd><dt>Privacy</dt><dd>Screenshots are read on this computer. The app does not upload student data. Backups and exam files contain names and phone numbers, so keep them private.</dd><dt>Data folder</dt><dd>{i.data}</dd></dl></section>
  </section>;
}
