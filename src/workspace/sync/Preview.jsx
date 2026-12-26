import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Search } from "lucide-react";
import { Blank, Loading, Problem } from "../parts.jsx";
import { count, ws } from "../ws.js";
import { colsOf, sheetNames } from "./common.jsx";
import { Lineage } from "./Views.jsx";

const FILTERS = [["all", "All"], ["valid", "Valid"], ["invalid", "Invalid"], ["duplicates", "Duplicates"]];
const PAGE = 100;
/** One preview row: values, row status and the issues of its cells, whatever shape the page came in. */
function rowOf(r, cols, issues, abs) {
  const v = Array.isArray(r) ? r : Array.isArray(r?.v) ? r.v : Array.isArray(r?.values) ? r.values : cols.map((c) => r?.[c.name] ?? r?.values?.[c.name]);
  const own = Array.isArray(r?.issues) ? r.issues : (issues || []).filter((x) => x.row === (r?.row ?? abs) || x.row === abs);
  const cell = {};
  for (const x of own) { const k = x.column ?? x.col; cell[k] = [...(cell[k] || []), x.message || x.rule || "Problem"]; }
  return { v, cell, status: r?.status || (own.some((x) => (x.severity || "error") === "error") ? "invalid" : ""), key: r?.key, row: r?.row ?? abs + 1 };
}
/** The master as it will be written: an Excel-like grid with one worksheet tab per destination at the bottom. */
export default function Preview({ p, rev }) {
  const names = sheetNames(p), [dest, choose] = useState(names[0] || ""), [filter, setFilter] = useState("all"), [words, type] = useState(""), [search, setSearch] = useState(""), [line, open] = useState(null);
  const box = useRef(null), pages = useRef(new Map()), [, draw] = useState(0), [meta, setMeta] = useState(null), [error, fail] = useState(""), key = JSON.stringify([p.id, dest, filter, search, rev]), now = useRef(key);
  useEffect(() => { const t = setTimeout(() => setSearch(words.trim()), 250); return () => clearTimeout(t); }, [words]);
  useEffect(() => { if (!names.includes(dest)) choose(names[0] || ""); }, [names.join("\u0001")]);
  const load = useCallback((n) => {
    if (pages.current.has(n) || !dest) return;
    pages.current.set(n, null);
    const k = now.current;
    ws("sync.preview", { id: p.id, dest, at: n * PAGE, n: PAGE, filter, search }).then((r) => {
      if (now.current !== k) return;
      const cols = colsOf(r.columns);
      pages.current.set(n, (r.rows || []).map((x, i) => rowOf(x, cols, r.issues, n * PAGE + i)));
      setMeta((m) => (m && m.total === r.total && m.cols.length === cols.length ? m : { total: r.total || 0, cols }));
      draw((x) => x + 1);
    }, (e) => now.current === k && fail(e.message));
  }, [key]);
  useEffect(() => { now.current = key; pages.current = new Map(); setMeta(null); fail(""); box.current?.scrollTo(0, 0); load(0); }, [key]);
  const v = useVirtualizer({ count: meta?.total || 0, getScrollElement: () => box.current, estimateSize: () => 33, overscan: 12 }), items = v.getVirtualItems();
  useEffect(() => { for (const i of items) load(Math.floor(i.index / PAGE)); }, [items[0]?.index, items.at(-1)?.index, key, meta?.total]);
  const cols = meta?.cols || [], grid = useMemo(() => "60px " + cols.map((c) => Math.max(110, Math.min(240, String(c.name).length * 9 + 40)) + "px").join(" "), [cols]);
  if (!names.length) return <Blank art="sync-empty" title="No destination sheet">Add destination sheets in Settings.</Blank>;
  return (
    <div className="sy-stack">
      <div className="w-row">
        <label className="w-find small"><Search size={15} /><input type="search" aria-label="Search all columns" placeholder="Search all columns" value={words} onChange={(e) => type(e.target.value)} /></label>
        <div className="w-switch text" role="group" aria-label="Show">{FILTERS.map(([k, t]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{t}</button>)}</div>
        <span className="w-muted w-push">{meta ? count(meta.total, "record") : ""}</span>
      </div>
      <div className="sy-book">
        {error ? <Problem text={error} retry={() => { pages.current = new Map(); fail(""); load(0); }} /> : (
          <div className="sy-grid" ref={box} role="table" aria-label={dest + " records"} aria-rowcount={meta?.total ?? undefined} tabIndex={0} style={{ height: Math.max(380, window.innerHeight - 380) }}>
            <div className="sy-row head" role="row" style={{ gridTemplateColumns: grid }}><span role="columnheader">Row</span>{cols.map((c) => <span key={c.name} role="columnheader" title={c.name}>{c.name}</span>)}</div>
            {!meta ? <Loading rows={6} label="Loading records" /> : !meta.total ? <Blank icon={Search} title="No records">{filter === "all" && !search ? "Nothing has been imported into " + dest + " yet." : "Nothing fits this filter."}</Blank> : (
              <div style={{ height: v.getTotalSize(), position: "relative" }}>
                {items.map((i) => {
                  const r = pages.current.get(Math.floor(i.index / PAGE))?.[i.index % PAGE];
                  return (
                    <div key={i.key} className={"sy-row" + (r?.status ? " " + r.status : "")} role="row" aria-rowindex={i.index + 2} style={{ gridTemplateColumns: grid, transform: `translateY(${i.start}px)` }}
                      tabIndex={r?.key != null ? -1 : undefined} onDoubleClick={() => r?.key != null && open({ k: r.key })} onKeyDown={(e) => e.key === "Enter" && r?.key != null && open({ k: r.key })}>
                      {r ? <><span className="sy-no" role="rowheader">{r.row}</span>{cols.map((c, k) => { const bad = r.cell[c.name]; return <span key={k} role="cell" data-bad={bad ? "" : undefined} title={bad ? bad.join("\n") : r.v[k] == null ? "" : String(r.v[k])} aria-invalid={bad ? true : undefined}>{r.v[k] == null ? "" : String(r.v[k])}</span>; })}</> : <span className="sy-wait" />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <div className="sy-sheettabs" role="tablist" aria-label="Worksheets">{names.map((n) => <button key={n} role="tab" aria-selected={dest === n} onClick={() => choose(n)}>{n}</button>)}</div>
      </div>
      <small className="w-muted">Cells with a problem are marked; point at one to read why. Double-click a row, or press Enter on it, to see where it came from. Aadhaar numbers are masked.</small>
      {line && <Lineage id={p.id} dest={dest} k={line.k} close={() => open(null)} />}
    </div>
  );
}
