import { useState, type DragEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { ArrowRight, FileSpreadsheet, Files } from 'lucide-react';
import type { MailApp } from '../lib/apps';
import { n, plural } from './parts';

function Drop({ onFiles, children, disabled, full }: { full: boolean; onFiles: (files: File[]) => void; children: ReactNode; disabled: boolean }) {
  const [over, setOver] = useState(false);
  const stop = (e: DragEvent, on: boolean) => { e.preventDefault(); setOver(on && !disabled); };
  return <div className={'m-drop' + (over ? ' over' : '') + (full ? ' full' : '')} onDragOver={e => stop(e, true)} onDragLeave={e => stop(e, false)} onDrop={e => { stop(e, false); if (!disabled) onFiles(Array.from(e.dataTransfer.files)); }}>{children}</div>;
}
export function FilesStep({ app, register, pasted, pdfs, busy, onRegister, onPaste, onPdfs, onCheck }: { app: MailApp; register: File | null; pasted: string; pdfs: File[]; busy: boolean; onRegister: (f: File | null) => void; onPaste: (t: string) => void; onPdfs: (f: File[]) => void; onCheck: () => void }) {
  const [skipped, setSkipped] = useState(0);
  const add = (files: File[]) => {
    const good = files.filter(f => /\.pdf$/i.test(f.name));
    setSkipped(files.length - good.length);
    // Choosing the same file twice should not make a duplicate.
    const seen = new Map(pdfs.map(f => [`${f.name}|${f.size}|${f.lastModified}`, f]));
    for (const f of good) seen.set(`${f.name}|${f.size}|${f.lastModified}`, f);
    onPdfs([...seen.values()]);
  };
  const size = pdfs.reduce((a, f) => a + f.size, 0) / 1048576, list = !!register || !!pasted.trim();
  const both = list && pdfs.length > 0;
  return <>
    <div className="m-two even">
      <section className="m-card"><h2>Student list</h2><p>Excel or CSV with {app.identifier}, Student Name and Email. Any other column can be used in your message.</p>
        <Drop disabled={busy} full={!!register} onFiles={f => f[0] && onRegister(f[0])}>{register ? <><i className="m-ok"><FileSpreadsheet size={24} /></i><b>{register.name}</b><small>{Math.max(1, Math.round(register.size / 1024)).toLocaleString()} KB</small></> : <><i><FileSpreadsheet size={24} /></i><b>Drop your student list here</b></>}
          <div className="m-row"><label className="btn">{register ? 'Replace' : 'Choose file'}<input type="file" className="m-file" disabled={busy} accept=".csv,.txt,.xlsx,.xlsm,.xls,.xlsb,.ods" onChange={e => { if (e.target.files?.[0]) onRegister(e.target.files[0]); e.target.value = ''; }} /></label>{register && <button className="btn quiet" disabled={busy} onClick={() => onRegister(null)}>Remove</button>}</div></Drop>
        {!register && <details open={!!pasted || undefined}><summary>Paste the list instead</summary><textarea aria-label="Pasted student list" rows={6} disabled={busy} value={pasted} onChange={e => onPaste(e.target.value)} placeholder={`${app.identifier},Student Name,Email ID\n…`} /></details>}
      </section>
      <section className="m-card"><h2>PDF documents</h2><p>Start each filename with the {app.identifier.toLowerCase()}, like <code>{app.example}</code>. Up to 10 MB each.</p>
        <Drop disabled={busy} full={!!pdfs.length} onFiles={add}>{pdfs.length ? <><i className="m-ok"><Files size={24} /></i><b>{plural(pdfs.length, 'PDF')}</b><small>{size < 1 ? 'Under 1' : n(Math.round(size))} MB in total</small></> : <><i><Files size={24} /></i><b>Drop your PDFs here</b></>}
          <div className="m-row"><label className="btn">{pdfs.length ? 'Add more' : 'Choose PDFs'}<input type="file" className="m-file" multiple disabled={busy} accept=".pdf" onChange={e => { add(Array.from(e.target.files || [])); e.target.value = ''; }} /></label><label className="btn">Choose folder<input type="file" className="m-file" multiple disabled={busy} {...({ webkitdirectory: '' } as InputHTMLAttributes<HTMLInputElement>)} onChange={e => { add(Array.from(e.target.files || [])); e.target.value = ''; }} /></label>{pdfs.length > 0 && <button className="btn quiet" disabled={busy} onClick={() => { setSkipped(0); onPdfs([]); }}>Remove</button>}</div></Drop>
        {skipped > 0 && <p className="m-hint">{plural(skipped, 'file')} skipped because {skipped === 1 ? 'it is' : 'they are'} not PDF.</p>}
      </section>
    </div>
    <div className="m-next"><span>{both ? 'Checking does not send anything.' : !list ? 'Add the student list to continue.' : 'Add the PDFs to continue.'}</span><button className="btn primary big" disabled={busy || !both} onClick={onCheck}>Match & validate <ArrowRight size={17} /></button></div>
  </>;
}
