import { useState, type DragEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import type { MailApp } from '../lib/apps';
import { n, plural } from './parts';

function Drop({ onFiles, children, disabled }: { onFiles: (files: File[]) => void; children: ReactNode; disabled: boolean }) {
  const [over, setOver] = useState(false);
  const stop = (e: DragEvent, on: boolean) => { e.preventDefault(); setOver(on && !disabled); };
  return <div className={'m-drop' + (over ? ' over' : '')} onDragOver={e => stop(e, true)} onDragLeave={e => stop(e, false)} onDrop={e => { stop(e, false); if (!disabled) onFiles(Array.from(e.dataTransfer.files)); }}>{children}</div>;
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
  return <>
    <div className="m-two">
      <section className="m-card"><h2><FileSpreadsheet size={18} /> 1. Student list</h2><p>Excel or CSV with {app.identifier}, Student Name and Email. Other columns can be used in your message.</p>
        <Drop disabled={busy} onFiles={f => f[0] && onRegister(f[0])}>{register ? <><b>{register.name}</b><button className="link" disabled={busy} onClick={() => onRegister(null)}>Remove</button></> : <><span>Drop the file here</span><label className="btn">Choose file<input type="file" hidden disabled={busy} accept=".csv,.txt,.xlsx,.xlsm,.xls,.xlsb,.ods" onChange={e => { if (e.target.files?.[0]) onRegister(e.target.files[0]); e.target.value = ''; }} /></label></>}</Drop>
        {!register && <details><summary>Paste the list instead</summary><textarea aria-label="Pasted student list" rows={6} disabled={busy} value={pasted} onChange={e => onPaste(e.target.value)} placeholder={`${app.identifier},Student Name,Email ID\n…`} /></details>}
      </section>
      <section className="m-card"><h2><FileText size={18} /> 2. PDF documents</h2><p>Each filename must start with the {app.identifier.toLowerCase()}, for example <code>{app.example}</code>. Up to 10 MB each.</p>
        <Drop disabled={busy} onFiles={add}>{pdfs.length ? <><b>{plural(pdfs.length, 'PDF')} · {size < 1 ? '<1' : n(Math.round(size))} MB</b></> : <span>Drop PDFs here</span>}
          <div className="m-row"><label className="btn">{pdfs.length ? 'Add PDFs' : 'Choose PDFs'}<input type="file" hidden multiple disabled={busy} accept=".pdf" onChange={e => { add(Array.from(e.target.files || [])); e.target.value = ''; }} /></label><label className="btn">Choose folder<input type="file" hidden multiple disabled={busy} {...({ webkitdirectory: '' } as InputHTMLAttributes<HTMLInputElement>)} onChange={e => { add(Array.from(e.target.files || [])); e.target.value = ''; }} /></label>{pdfs.length > 0 && <button className="link" disabled={busy} onClick={() => { setSkipped(0); onPdfs([]); }}>Remove all</button>}</div></Drop>
        {skipped > 0 && <p className="m-hint">{plural(skipped, 'file')} skipped because {skipped === 1 ? 'it is' : 'they are'} not PDF.</p>}
      </section>
    </div>
    <div className="m-next"><span>{!list ? 'Add the student list to continue.' : !pdfs.length ? 'Add the PDFs to continue.' : 'Checking does not send anything.'}</span><button className="btn primary" disabled={busy || !list || !pdfs.length} onClick={onCheck}>Match & validate</button></div>
  </>;
}
