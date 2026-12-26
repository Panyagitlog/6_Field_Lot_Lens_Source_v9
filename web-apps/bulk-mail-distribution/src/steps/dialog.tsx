import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';

export interface Question { title: string; body?: string; yes: string; no?: string; danger?: boolean }
interface Tools { ask: (q: Question) => Promise<boolean>; toast: (text: string) => void }
const Context = createContext<Tools>({ ask: async () => false, toast: () => {} });
/** Questions and short confirmations in the app's own style. */
export const useTools = () => useContext(Context);

export function ToolsProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Question | null>(null), [note, setNote] = useState<{ text: string; id: number } | null>(null);
  const box = useRef<HTMLDialogElement>(null), answer = useRef<(yes: boolean) => void>(() => {});
  const ask = useCallback((q: Question) => new Promise<boolean>(resolve => { answer.current(false); answer.current = resolve; setQuestion(q); }), []);
  const toast = useCallback((text: string) => setNote({ text, id: Date.now() }), []);
  const close = (yes: boolean) => { box.current?.close(); setQuestion(null); answer.current(yes); answer.current = () => {}; };
  useEffect(() => { if (question && !box.current?.open) box.current?.showModal(); }, [question]);
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(null), 4000); return () => window.clearTimeout(t); }, [note]);
  const [tools] = useState<Tools>({ ask, toast });
  return <Context.Provider value={tools}>{children}
    <dialog ref={box} className="m-dialog" aria-labelledby="m-ask" onCancel={e => { e.preventDefault(); close(false); }} onClick={e => { if (e.target === box.current) close(false); }}>
      {question && <div><h2 id="m-ask">{question.title}</h2>{question.body && <p>{question.body}</p>}<div className="m-row end"><button className="btn" autoFocus onClick={() => close(false)}>{question.no || 'Cancel'}</button><button className={'btn ' + (question.danger ? 'danger solid' : 'primary')} onClick={() => close(true)}>{question.yes}</button></div></div>}
    </dialog>
    <div className="m-toast" role="status" aria-live="polite">{note && <span key={note.id}><CheckCircle2 size={17} />{note.text}</span>}</div>
  </Context.Provider>;
}
