import { useMemo, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';

export const n = (v: number) => v.toLocaleString();
export const plural = (v: number, one: string, many = one + 's') => `${n(v)} ${v === 1 ? one : many}`;
export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="m-card m-empty"><img src="../art/desk-mail.png" alt="" /><h2>{title}</h2><p>{children}</p>{action}</div>;
}
export interface Column<T> { title: string; cell: (row: T) => ReactNode; className?: string }
export interface Filter<T> { id: string; label: string; test: (row: T) => boolean; tone?: string }
/** Searchable, filtered table that draws one page at a time, so 10,000 rows stay fast. */
export function Table<T>({ rows, columns, filters, filter, onFilter, text, id, tools }: { rows: T[]; columns: Column<T>[]; filters: Filter<T>[]; filter: string; onFilter: (id: string) => void; text: (row: T) => string; id: (row: T) => number; tools?: ReactNode }) {
  const [find, setFind] = useState(''), [page, setPage] = useState(0);
  const counts = useMemo(() => new Map(filters.map(f => [f.id, rows.filter(f.test).length])), [rows, filters]);
  const shown = useMemo(() => { const q = find.trim().toLowerCase(), test = filters.find(f => f.id === filter)?.test || (() => true); return rows.filter(r => test(r) && (!q || text(r).toLowerCase().includes(q))); }, [rows, filters, filter, find]);
  const pages = Math.max(1, Math.ceil(shown.length / 100)), at = Math.min(page, pages - 1);
  return <div className="m-card m-table">
    <div className="m-bar"><div className="m-chips" role="group" aria-label="Filter">{filters.map(f => (counts.get(f.id) || f.id === 'all' || f.id === filter) ? <button key={f.id} aria-pressed={filter === f.id} className={f.tone || ''} onClick={() => { onFilter(f.id); setPage(0); }}>{f.label} <b>{n(counts.get(f.id) || 0)}</b></button> : null)}</div>
      <label className="m-find"><Search size={15} /><input type="search" aria-label="Search rows" placeholder="Search name, ID or email" value={find} onChange={e => { setFind(e.target.value); setPage(0); }} /></label>{tools}</div>
    <div className="m-scroll"><table><thead><tr>{columns.map(c => <th key={c.title} scope="col">{c.title}</th>)}</tr></thead><tbody>{shown.slice(at * 100, at * 100 + 100).map(r => <tr key={id(r)}>{columns.map(c => <td key={c.title} className={c.className}>{c.cell(r)}</td>)}</tr>)}</tbody></table>{!shown.length && <p className="m-none">Nothing matches.</p>}</div>
    {pages > 1 && <div className="m-pages"><button className="btn" disabled={!at} onClick={() => setPage(at - 1)}>Previous</button><span>Page {n(at + 1)} of {n(pages)}</span><button className="btn" disabled={at + 1 >= pages} onClick={() => setPage(at + 1)}>Next</button></div>}
  </div>;
}
export function EmailEdit({ value, suggestion, label, onSave, busy }: { value: string; suggestion?: string; label: string; onSave: (email: string) => void; busy?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) return <button className="link" disabled={busy} onClick={() => setDraft(suggestion || value)}>{label}</button>;
  return <form className="m-edit" onSubmit={e => { e.preventDefault(); onSave(draft.trim()); setDraft(null); }}><input autoFocus aria-label="Corrected email" value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setDraft(null); }} /><button className="btn primary">Save</button><button type="button" className="btn" onClick={() => setDraft(null)}>Cancel</button></form>;
}
