import React, { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Pencil,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Drawer } from "./Studio.jsx";
const sensitive = (k) => k === "pan" || k === "aadhaar";
const safe = (k, text) =>
  !text
    ? "Empty"
    : sensitive(k)
      ? "•••• " + String(text).slice(-4)
      : String(text);
export function Corrections({ id, data, fields, issues, close, save }) {
  const [patch, update] = useState({}),
    [compare, inspect] = useState(false),
    [confirm, ask] = useState(false);
  const [q, search] = useState(""),
    [pending, wait] = useState(false),
    [error, setError] = useState(false);
  const diff = fields.filter(
    ([key]) =>
      Object.hasOwn(patch, key) && String(data[key] ?? "") !== patch[key],
  );
  const visible = fields.filter(([, l]) =>
    l.toLowerCase().includes(q.toLowerCase().trim()),
  );
  const exit = () => {
    if (!pending) {
      if (confirm) ask(false);
      else if (diff.length) ask(true);
      else close();
    }
  };
  async function apply() {
    if (!diff.length || pending) return;
    wait(true);
    setError(false);
    const ok = await save(
      id,
      Object.fromEntries(diff.map(([k]) => [k, patch[k]])),
    );
    if (ok) close();
    else {
      setError(true);
      wait(false);
    }
  }
  return (
    <Drawer
      title={"Edit row " + (id + 1).toLocaleString("en-IN")}
      eyebrow={compare ? "Review changes" : "Trainee record"}
      icon={compare ? ListChecks : Pencil}
      close={exit}
      footer={
        confirm ? (
          <>
            <button className="ctl" onClick={() => ask(false)}>
              Keep editing
            </button>
            <button className="ctl st-danger" onClick={close}>
              Discard changes
            </button>
          </>
        ) : (
          <>
            <button
              className="ctl"
              disabled={pending}
              onClick={compare ? () => inspect(false) : exit}
            >
              {compare ? (
                <>
                  <ChevronLeft />
                  Edit fields
                </>
              ) : (
                "Cancel"
              )}
            </button>
            {compare ? (
              <button
                className="ctl primary"
                disabled={pending || !diff.length}
                onClick={apply}
              >
                {pending
                  ? "Validating…"
                  : error
                    ? "Retry save"
                    : "Save corrections"}
              </button>
            ) : (
              <button
                className="ctl primary"
                disabled={!diff.length}
                onClick={() => inspect(true)}
              >
                Review changes ({diff.length})<ChevronRight />
              </button>
            )}
          </>
        )
      }
    >
      {confirm ? (
        <section className="st-empty">
          <b>
            Discard {diff.length} unsaved{" "}
            {diff.length === 1 ? "change" : "changes"}?
          </b>
          <p>The original row will stay unchanged.</p>
        </section>
      ) : (
        <>
          {issues.length > 0 && (
            <p role="alert" className="pay-error">
              {issues.join(" · ")}
            </p>
          )}
          {compare ? (
            <div className="st-changes">
              <p>
                Check the proposed values and enter totals manually. Saving
                checks for duplicates without recalculating totals.
              </p>
              {error && (
                <p className="pay-error" role="alert">
                  Could not save this row. Your edits are still here.
                </p>
              )}
              <div className="st-diff">
                <b>Field</b>
                <b>Before</b>
                <b>After</b>
              </div>
              {diff.map(([k, l]) => (
                <div className="st-diff" key={k}>
                  <b>{l}</b>
                  <s>{safe(k, data[k])}</s>
                  <strong>{safe(k, patch[k])}</strong>
                </div>
              ))}
              <p className="st-note">
                <ShieldCheck size={16} />
                PAN and Aadhaar remain masked.
              </p>
            </div>
          ) : (
            <>
              <div className="pay-search st-field-search">
                <Search size={16} />
                <input
                  type="search"
                  value={q}
                  aria-label="Find a field"
                  placeholder="Find a field"
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              {!visible.length && (
                <div className="st-empty">
                  <b>No matching fields</b>
                  <button className="ctl" onClick={() => search("")}>
                    Clear field search
                  </button>
                </div>
              )}
              <div className="st-correction-grid">
                {visible.map(([k, l]) => {
                  const changed = diff.some(([key]) => k === key);
                  return (
                    <div className={changed ? "changed" : ""} key={k}>
                      <label>
                        {l}
                        <input
                          value={patch[k] ?? data[k] ?? ""}
                          maxLength={k === "address" ? 180 : 100}
                          autoComplete="off"
                          type={
                            sensitive(k) && Object.hasOwn(patch, k)
                              ? "password"
                              : "text"
                          }
                          onFocus={(e) => {
                            if (sensitive(k) && !changed) e.target.select();
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (sensitive(k) && val.startsWith("••••")) return;
                            update({ ...patch, [k]: val });
                          }}
                        />
                      </label>
                      {changed && (
                        <button
                          aria-label={"Undo " + l}
                          title="Restore original value"
                          className="ctl quiet"
                          onClick={() => {
                            const next = { ...patch };
                            delete next[k];
                            update(next);
                          }}
                        >
                          <RotateCcw size={14} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </Drawer>
  );
}
