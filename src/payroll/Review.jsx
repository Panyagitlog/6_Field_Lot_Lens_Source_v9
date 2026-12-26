import { createPortal } from "react-dom";
import { Corrections } from "../studio/Corrections.jsx";
import { Empty } from "../studio/Studio.jsx";
import React, { useState, useRef, useEffect, useMemo, memo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ChevronLeft,
  Expand,
  Eye,
  FileSpreadsheet,
  Minus,
  Plus,
  Pencil,
  Search,
  X,
  Table2,
  Minimize2,
} from "lucide-react";
export const num = (n) => Number(n).toLocaleString("en-IN");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const money = (n) => currency.format(n / 100);
const req = (v) => window.payroll.request(v);
export function Modal({ title, close, children, wide = false }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
    const el = ref.current;
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={"pay-modal " + (wide ? "wide" : "")}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="Close dialog" className="ctl quiet" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export const Preview = memo(function Preview({ ids, index, setIndex, rows }) {
  const [image, show] = useState(""),
    [full, expand] = useState(false),
    [zoom, scale] = useState(1),
    [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  const r = rows[ids[index]],
    id = r?.id;
  useEffect(() => {
    let live = true;
    show("");
    fail("");
    if (r?.status === "Ready")
      req({ type: "preview", id })
        .then((img) => live && show({ row: r, src: img }))
        .catch(() => live && fail("Preview unavailable. Check this record."));
    return () => {
      live = false;
    };
  }, [r, id, attempt]);
  useEffect(() => {
    const fn = (e) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]"))
        expand(false);
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);
  return (
    <section className={"pay-preview pay-box " + (full ? "enlarged" : "")}>
      <header>
        <b>Payslip preview</b>
        <div className="pay-actions">
          <button
            title="Zoom out"
            className="ctl quiet"
            onClick={() => scale(Math.max(0.6, zoom - 0.2))}
          >
            <Minus />
          </button>
          <button
            className="ctl quiet"
            title="Reset zoom"
            onClick={() => scale(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            title="Zoom in"
            className="ctl quiet"
            onClick={() => scale(Math.min(3, zoom + 0.2))}
          >
            <Plus />
          </button>
          <button
            title="Toggle full screen"
            className="ctl quiet"
            onClick={() => expand(!full)}
          >
            {full ? <Minimize2 /> : <Expand />}
          </button>
        </div>
      </header>
      <div className="pay-paper">
        {image && image.row === r ? (
          <img
            onError={() => {
              show("");
              fail("Could not display this statement.");
            }}
            alt="A4 stipend statement"
            style={{ width: zoom * 100 + "%" }}
            key={r.id}
            src={image.src}
          />
        ) : error ? (
          <Empty
            title="Preview unavailable"
            detail="The selected statement could not be rendered."
            icon={Eye}
            action={() => retry((v) => v + 1)}
            button="Retry preview"
          />
        ) : r?.status === "Ready" ? (
          <div
            className="ll-skeleton st-page-load"
            role="status"
            aria-label="Preparing preview"
          >
            <i />
            <i />
            <i />
          </div>
        ) : (
          <p>{r?.issues?.join(" · ") || "Select a valid trainee."}</p>
        )}
      </div>
      <footer>
        <span>{r?.code || "—"} · A4 portrait</span>
        <div className="pay-actions">
          <button
            aria-label="Previous"
            className="ctl quiet"
            disabled={!index}
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeft />
          </button>
          {ids.length ? num(index + 1) : 0} of {num(ids.length)}
          <button
            aria-label="Next"
            className="ctl quiet"
            disabled={index >= ids.length - 1}
            onClick={() => setIndex(index + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      </footer>
    </section>
  );
});
function Virtual({ rows, draw, compact = false, active, resetKey }) {
  const ref = useRef(null),
    height = compact ? 54 : 44;
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => ref.current,
    estimateSize: () => height,
    overscan: 6,
  });
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [resetKey]);
  useEffect(() => {
    if (compact && rows.length && active != null)
      virtual.scrollToIndex(active, { align: "auto" });
  }, [active, compact, resetKey, virtual]);
  return (
    <div className="pay-scroll" ref={ref}>
      {!rows.length && (
        <div className="ll-blank">
          No matching trainees. Change the search or filters.
        </div>
      )}
      <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
        {virtual.getVirtualItems().map((item) => (
          <div
            key={rows[item.index].id}
            className="pay-vrow"
            style={{ transform: "translateY(" + item.start + "px)", height }}
          >
            {draw(rows[item.index], item.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
function Inline({ r, k, save, children }) {
  const [active, edit] = useState(false),
    [draft, update] = useState("");
  if (!active)
    return (
      <button
        className="quick-cell"
        onClick={() => {
          update(String(r[k] ?? ""));
          edit(true);
        }}
        title={"Edit " + k}
      >
        {children || "—"}
      </button>
    );
  return (
    <>
      {draft !== String(r[k] ?? "") &&
        createPortal(
          <aside className="st-inline-diff" role="status">
            <b>{{ code: "Code", site: "Site", paid: "Paid days" }[k]}</b>
            <s>{r[k] || "Empty"}</s> → <strong>{draft || "Empty"}</strong>
            <small>Enter to save · Esc to undo</small>
          </aside>,
          document.querySelector(".pay"),
        )}
      <input
        autoFocus
        aria-label={"Edit " + k}
        value={draft}
        onChange={(e) => update(e.target.value)}
        maxLength={100}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.currentTarget.value = r[k];
            edit(false);
          }
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const value = e.target.value.trim();
          edit(false);
          if (value !== String(r[k] ?? "")) save(r.id, { [k]: value }, true);
        }}
      />
    </>
  );
}
function Filters({ rows, filters, set }) {
  const options = useMemo(
    () =>
      ["client", "site", "status"].map((k) =>
        [...new Set(rows.map((r) => r[k]).filter(Boolean))].sort(),
      ),
    [rows],
  );

  return ["client", "site", "status"].map((key, i) => (
    <select
      key={key}
      aria-label={key}
      value={filters[key] || ""}
      onChange={(e) => set({ ...filters, [key]: e.target.value })}
    >
      <option value="">
        {["All companies", "All sites", "All statuses"][i]}
      </option>
      {options[i].map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  ));
}
const cols = [
  ["code", "Code"],
  ["name", "Trainee name"],
  ["site", "Site"],
  ["paid", "Paid days"],
  ["earned", "Earned"],
  ["deductions", "Deductions"],
  ["net", "Net pay"],
  ["status", "Status"],
];
export function Review({
  rows,
  stats,
  selected,
  select,
  save,
  fields,
  saving,
  run,
  step,
  fail,
  screen,
  setScreen,
  current,
  focus,
}) {
  const [q, search] = useState(""),
    [filters, filter] = useState({}),
    [sort, order] = useState(["id", 1]),
    [editing, edit] = useState(null),
    [fetching, loadRow] = useState(false);
  const searchField = useRef(null);
  const split = screen === "preview";
  const resetKey = JSON.stringify([filters, q, sort]);
  const indexText = useMemo(
    () =>
      rows.map((r) =>
        [r.name, r.code, r.client, r.site].join("\u0000").toLowerCase(),
      ),
    [rows],
  );
  const matches = useMemo(() => {
    const term = q.trim().toLowerCase(),
      [key, dir] = sort;
    const active = Object.entries(filters).filter(([, value]) => value);
    let data = rows;
    if (term || active.length)
      data = rows.filter(
        (r) =>
          (!term || indexText[r.id].includes(term)) &&
          active.every(([k, v]) => r[k] === v),
      );
    if (key !== "id") {
      if (data === rows) data = rows.slice();
      const numeric = ["paid", "earned", "deductions", "net"].includes(key);
      data.sort(
        (a, b) =>
          dir *
          (numeric
            ? Number(a[key]) - Number(b[key])
            : String(a[key]).localeCompare(String(b[key]))),
      );
    }
    return data;
  }, [rows, q, filters, sort, indexText]);
  const ids = useMemo(() => matches.map((r) => r.id), [matches]),
    index = Math.max(0, ids.indexOf(current)),
    all = matches.length > 0 && matches.every((r) => selected.has(r.id));
  const toggle = (ids, add) => {
    const next = new Set(selected);
    ids.forEach((id) => (add ? next.add(id) : next.delete(id)));
    select(next);
  };
  const checkbox = (r) => (
    <input
      type="checkbox"
      aria-label={"Select " + r.name}
      checked={selected.has(r.id)}
      onChange={(e) => toggle([r.id], e.target.checked)}
    />
  );
  const editRow = async (id) => {
    if (fetching) return;
    loadRow(true);
    fail("");
    try {
      edit({ id, data: await req({ type: "detail", id }), patch: {} });
    } catch (e) {
      fail(e.message, () => editRow(id));
    } finally {
      loadRow(false);
    }
  };
  useEffect(() => {
    if (split && ids.length && current !== ids[index]) focus(ids[index]);
  }, [split, index, ids, current, focus]);
  useEffect(() => {
    function key(e) {
      if (document.querySelector("dialog[open],.ll-palette") || saving) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchField.current?.select();
        return;
      }
      if (
        !split ||
        !ids.length ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.target.closest("input,textarea,select")
      )
        return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        focus(
          ids[
            Math.max(
              0,
              Math.min(
                ids.length - 1,
                index + (e.key === "ArrowDown" ? 1 : -1),
              ),
            )
          ],
        );
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [split, ids, index, saving, focus]);

  return (
    <>
      <div className="pay-summary" aria-label="Payroll totals">
        {[
          ["Total", "total"],
          ["Valid", "Ready"],
          ["Invalid", "Invalid"],
          ["Duplicate", "Duplicate"],
          ["Total earned", "earned"],
          ["Deductions", "deductions"],
          ["Net pay", "net"],
        ].map(([label, k], i) => (
          <div key={k} className={"stat-" + k}>
            <span>{label}</span>
            <b>{i > 3 ? money(stats[k]) : num(stats[k])}</b>
          </div>
        ))}
      </div>
      <div className="pay-toolbar">
        <div className="pay-search">
          <Search size={16} />
          <input
            ref={searchField}
            aria-label="Search trainees"
            placeholder="Search name or code"
            title="Find a trainee · Ctrl+F"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {q ? (
            <button
              className="pay-search-clear"
              aria-label="Clear search"
              onClick={() => {
                search("");
                searchField.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          ) : (
            <kbd>Ctrl F</kbd>
          )}
        </div>
        <Filters rows={rows} filters={filters} set={filter} />
        <div className="pay-actions push">
          <button
            className="ctl"
            disabled={stats.total === stats.Ready}
            onClick={() => run("errors")}
          >
            <FileSpreadsheet />
            Error report
          </button>
          <button
            className="ctl"
            onClick={() => setScreen(split ? "table" : "preview")}
          >
            {split ? <Table2 /> : <Eye />}
            {split ? "Table" : "Preview"}
          </button>
        </div>
      </div>
      {fetching && (
        <div className="ll-toast" role="status">
          Opening row…
        </div>
      )}
      {!matches.length ? (
        <div className="pay-grid pay-box">
          <Empty
            icon={Search}
            title="No matching trainees"
            detail="The current filters exclude every row."
            button="Clear filters"
            action={() => {
              search("");
              filter({});
            }}
          />
        </div>
      ) : split ? (
        <div className="pay-columns review">
          <section className="pay-box pay-list">
            <header>
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  onChange={(e) => toggle(ids, e.target.checked)}
                />
                Trainees · {num(matches.length)}
              </label>
              <span>Net pay</span>
            </header>
            <Virtual
              compact
              rows={matches}
              active={index}
              resetKey={resetKey}
              draw={(r, i) => (
                <div className={"pay-person " + (index === i ? "picked" : "")}>
                  {checkbox(r)}
                  <button onClick={() => focus(r.id)}>
                    <span>
                      <b>{r.name || "Missing name"}</b>
                      <small>
                        {r.code} · {r.site}
                      </small>
                    </span>
                    <b>{r.status === "Ready" ? money(r.net) : r.status}</b>
                  </button>
                  <button
                    className="ctl quiet"
                    title="Edit row"
                    onClick={() => editRow(r.id)}
                  >
                    <Pencil />
                  </button>
                </div>
              )}
            />
          </section>
          <Preview
            ids={ids}
            index={index}
            setIndex={(i) => focus(ids[i])}
            rows={rows}
          />
        </div>
      ) : (
        <div className="pay-grid pay-box">
          <div className="pay-line gridhead">
            <input
              aria-label="Select all filtered rows"
              type="checkbox"
              checked={all}
              onChange={(e) => toggle(ids, e.target.checked)}
            />
            {cols.map(([k, l]) => (
              <button
                key={k}
                title={"Sort by " + l}
                onClick={() => order([k, sort[0] === k ? -sort[1] : 1])}
              >
                {l}
                {sort[0] === k &&
                  (sort[1] === 1 ? (
                    <ArrowUp size={13} />
                  ) : (
                    <ArrowDown size={13} />
                  ))}
              </button>
            ))}
            <span />
          </div>
          <Virtual
            rows={matches}
            resetKey={resetKey}
            draw={(r) => (
              <div
                className={"pay-line " + (selected.has(r.id) ? "picked" : "")}
              >
                {checkbox(r)}
                <Inline r={r} k="code" save={save}>
                  <code>{r.code || "—"}</code>
                </Inline>
                <button
                  className="trainee"
                  data-code={r.code}
                  onClick={() => {
                    focus(r.id);
                    setScreen("preview");
                  }}
                  title={r.name}
                >
                  {r.name || "Missing name"}
                </button>
                <Inline r={r} k="site" save={save}>
                  {r.site}
                </Inline>
                <Inline r={r} k="paid" save={save}>
                  {r.paid}
                </Inline>
                {["earned", "deductions", "net"].map((k) => (
                  <span key={k}>
                    {r.status === "Invalid" ? "—" : money(r[k])}
                  </span>
                ))}
                <button
                  className={"pay-status " + r.status}
                  title={r.issues.join(", ")}
                  onClick={() => editRow(r.id)}
                >
                  {r.status}
                </button>
                <button
                  className="ctl quiet"
                  title="Edit row"
                  onClick={() => editRow(r.id)}
                >
                  <Pencil />
                </button>
              </div>
            )}
          />
        </div>
      )}
      <footer className="pay-actions">
        <span>
          {num(matches.length)} shown · {num(selected.size)} selected · Totals
          include valid rows only
        </span>
        {selected.size > 0 && (
          <button className="ctl quiet" onClick={() => select(new Set())}>
            Clear
          </button>
        )}
        <button className="ctl push" onClick={() => run("register")}>
          <FileSpreadsheet />
          Combined Excel
        </button>
        <button
          className="ctl primary"
          disabled={!stats.Ready}
          onClick={() => step(2)}
        >
          Print &amp; export <ChevronRight />
        </button>
      </footer>
      {editing && (
        <Corrections
          id={editing.id}
          data={editing.data}
          fields={fields}
          issues={rows[editing.id].issues}
          close={() => edit(null)}
          save={save}
        />
      )}
    </>
  );
}
