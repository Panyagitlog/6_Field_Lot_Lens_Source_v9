import React, { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Blank, Box } from "../parts.jsx";
import { Chips, Field, Pick, Tick } from "./common.jsx";

export const TYPES = [["text", "Text"], ["number", "Number"], ["integer", "Whole number"], ["date", "Date"], ["aadhaar", "Aadhaar"], ["email", "Email"], ["mobile", "Mobile number"], ["bool", "Yes or no"]];
const blankColumn = (name) => ({ name, type: "text", required: false, default: "", aliases: [], rules: [], format: "", width: 0, formula: "" });
const move = (list, a, b) => { if (b < 0 || b >= list.length) return list; const n = [...list]; n.splice(b, 0, ...n.splice(a, 1)); return n; };

/** Sheet switcher used by the schema, rules and keys steps. */
export function SheetTabs({ p, at, show, label = "Destination sheets" }) {
  return <div className="w-tabs" role="tablist" aria-label={label}>{(p.sheets || []).map((s, i) => <button key={i} type="button" role="tab" aria-selected={at === i} onClick={() => show(i)}>{s.name || "Unnamed sheet"}<small className="w-muted">{(s.columns || []).length}</small></button>)}</div>;
}

/** Destination sheets, how sheets are matched to them, and their columns. */
export function SchemaStep({ p, set }) {
  const [at, show] = useState(0), [name, setName] = useState(""), sheets = p.sheets || [], i = Math.max(0, Math.min(at, sheets.length - 1)), s = sheets[i];
  const put = (patch) => set((x) => ({ ...x, sheets: x.sheets.map((y, k) => (k === i ? { ...y, ...patch } : y)) }));
  const col = (c, patch) => put({ columns: s.columns.map((y, k) => (k === c ? { ...y, ...patch } : y)) });
  const addSheet = (e) => { e.preventDefault(); const n = name.trim(); if (!n || sheets.some((x) => x.name.toLowerCase() === n.toLowerCase())) return; set((x) => ({ ...x, sheets: [...(x.sheets || []), { name: n, match: { names: [n.toLowerCase()], programs: [], exclude: [] }, columns: [], key: [] }] })); show(sheets.length); setName(""); };
  return (
    <div className="sy-stack">
      <Box title="Destination sheets" actions={<form className="w-row" onSubmit={addSheet}><input aria-label="New sheet name" placeholder="Sheet name, for example SD" value={name} onChange={(e) => setName(e.target.value)} maxLength={31} /><button className="ctl" disabled={!name.trim()}><Plus />Add sheet</button></form>}>
        <p className="w-muted">Each destination becomes one worksheet of the master workbook, in this order.</p>
        {!s ? <Blank title="No destination sheet">Add a sheet, or start from the SD and ASD template.</Blank> : <>
          <SheetTabs p={p} at={i} show={show} />
          <div className="w-row">
            <Field label="Sheet name"><input value={s.name} maxLength={31} onChange={(e) => put({ name: e.target.value })} /></Field>
            <span className="w-push w-row">
              <button type="button" className="ctl quiet" aria-label={"Move " + s.name + " left"} disabled={!i} onClick={() => { set((x) => ({ ...x, sheets: move(x.sheets, i, i - 1) })); show(i - 1); }}><ArrowLeft /></button>
              <button type="button" className="ctl quiet" aria-label={"Move " + s.name + " right"} disabled={i === sheets.length - 1} onClick={() => { set((x) => ({ ...x, sheets: move(x.sheets, i, i + 1) })); show(i + 1); }}><ArrowRight /></button>
              <button type="button" className="ctl quiet danger" onClick={() => { set((x) => ({ ...x, sheets: x.sheets.filter((_, k) => k !== i) })); show(0); }}><Trash2 />Remove sheet</button>
            </span>
          </div>
          <div className="sy-grid3">
            <Field label="Source sheet names that belong here" hint="Matched without regard to case."><Chips label="Sheet names" value={s.match?.names || []} onChange={(v) => put({ match: { ...s.match, names: v } })} /></Field>
            <Field label="Program values that belong here" hint="Used to split mixed sheets by the program column."><Chips label="Program values" value={s.match?.programs || []} onChange={(v) => put({ match: { ...s.match, programs: v } })} /></Field>
            <Field label="Words that rule a sheet out" hint="For example advanced, so ASD never lands in SD."><Chips label="Excluded words" value={s.match?.exclude || []} onChange={(v) => put({ match: { ...s.match, exclude: v } })} /></Field>
          </div>
        </>}
      </Box>
      {s && <Box title={"Columns of " + (s.name || "this sheet")} actions={<button type="button" className="ctl" onClick={() => put({ columns: [...(s.columns || []), blankColumn("Column " + ((s.columns || []).length + 1))] })}><Plus />Add column</button>}>
        {!(s.columns || []).length ? <Blank title="No columns yet">Add columns here, or import them from a template workbook in the previous step.</Blank> : (
          <div className="w-table sy-schema">
            <table aria-label={"Columns of " + s.name}>
              <thead><tr><th>#</th><th>Name</th><th>Type</th><th>Required</th><th>Default</th><th>Other headings with this meaning</th><th>Excel format</th><th><span className="w-sr">Actions</span></th></tr></thead>
              <tbody>
                {s.columns.map((c, k) => (
                  <tr key={k}>
                    <td className="w-num">{k + 1}</td>
                    <td><input aria-label={"Name of column " + (k + 1)} value={c.name} onChange={(e) => col(k, { name: e.target.value })} /></td>
                    <td><Pick aria-label={"Type of " + c.name} value={c.type} list={TYPES} onChange={(v) => col(k, { type: v, ...(v === "date" && !c.format ? { format: "dd/mm/yyyy" } : v === "aadhaar" && !c.format ? { format: "0" } : {}) })} /></td>
                    <td><input type="checkbox" aria-label={c.name + " is required"} checked={!!c.required} onChange={(e) => col(k, { required: e.target.checked })} /></td>
                    <td><input aria-label={"Default value of " + c.name} value={c.default ?? ""} onChange={(e) => col(k, { default: e.target.value })} /></td>
                    <td><Chips label={"Other headings for " + c.name} placeholder="Add heading" value={c.aliases || []} onChange={(v) => col(k, { aliases: v })} /></td>
                    <td><input aria-label={"Excel format of " + c.name} placeholder={c.type === "date" ? "dd/mm/yyyy" : "General"} value={c.format || ""} onChange={(e) => col(k, { format: e.target.value })} /></td>
                    <td className="w-row">
                      <button type="button" className="ctl quiet" aria-label={"Move " + c.name + " up"} disabled={!k} onClick={() => put({ columns: move(s.columns, k, k - 1) })}><ArrowUp /></button>
                      <button type="button" className="ctl quiet" aria-label={"Move " + c.name + " down"} disabled={k === s.columns.length - 1} onClick={() => put({ columns: move(s.columns, k, k + 1) })}><ArrowDown /></button>
                      <button type="button" className="ctl quiet" aria-label={"Remove " + c.name} onClick={() => put({ columns: s.columns.filter((_, y) => y !== k), key: (s.key || []).filter((x) => x !== c.name) })}><Trash2 /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Box>}
    </div>
  );
}

/* ---- Rules ---- */
export const RULES = [
  ["trim", "Remove extra spaces"], ["case", "Change capital letters"], ["regex", "Must match a pattern"], ["allowed", "Only these values"], ["range", "Between two values"],
  ["length", "Number of characters"], ["cross", "Compare with another column"], ["when", "Required only when"], ["formula", "Excel formula"],
];
const OPS = [["=", "is equal to"], ["!=", "is not equal to"], ["<", "is before / less than"], ["<=", "is at most"], [">", "is after / more than"], [">=", "is at least"]];
const IF = [["=", "is"], ["!=", "is not"], ["contains", "contains"], ["filled", "is filled"], ["empty", "is empty"]];
const fresh = (kind) => ({ do: kind, severity: "error", ...({ case: { to: "upper" }, regex: { pattern: "", flags: "", message: "" }, allowed: { values: [] }, range: { min: "", max: "" }, length: { min: "", max: "" }, cross: { other: "", op: "=", message: "" }, when: { if: { column: "", op: "=", value: "" }, then: { do: "required" } }, formula: { formula: "" } }[kind] || {}) });
function RuleForm({ r, put, others }) {
  const f = (k, label, extra = {}) => <Field label={label}><input value={r[k] ?? ""} onChange={(e) => put({ [k]: e.target.value })} {...extra} /></Field>;
  switch (r.do) {
    case "case": return <Field label="Write as"><Pick value={r.to} list={[["upper", "CAPITAL LETTERS"], ["lower", "small letters"], ["title", "Each Word Capitalised"]]} onChange={(v) => put({ to: v })} /></Field>;
    case "regex": return <>{f("pattern", "Pattern (regular expression)", { placeholder: "^[A-Z]{3}\\d{6}$", spellCheck: false })}{f("flags", "Flags", { placeholder: "i", maxLength: 4, spellCheck: false })}{f("message", "Message when it does not match")}</>;
    case "allowed": return <Field label="Allowed values" wide><Chips label="Allowed values" value={r.values || []} onChange={(v) => put({ values: v })} /></Field>;
    case "range": case "length": return <>{f("min", r.do === "length" ? "Fewest characters" : "Lowest value or date")}{f("max", r.do === "length" ? "Most characters" : "Highest value or date")}</>;
    case "cross": return <><Field label="This value"><Pick value={r.op} list={OPS} onChange={(v) => put({ op: v })} /></Field><Field label="Column"><Pick value={r.other} empty="Choose a column" list={others} onChange={(v) => put({ other: v })} /></Field>{f("message", "Message when it fails")}</>;
    case "when": { const c = r.if || {}, setIf = (patch) => put({ if: { ...c, ...patch } }); return <><Field label="When column"><Pick value={c.column} empty="Choose a column" list={others} onChange={(v) => setIf({ column: v })} /></Field><Field label="Condition"><Pick value={c.op || "="} list={IF} onChange={(v) => setIf({ op: v })} /></Field>{!["filled", "empty"].includes(c.op) && <Field label="Value"><input value={c.value ?? ""} onChange={(e) => setIf({ value: e.target.value })} /></Field>}<Field label="Then this column"><Pick value={r.then?.do || "required"} list={[["required", "must be filled"], ["empty", "must be empty"]]} onChange={(v) => put({ then: { do: v } })} /></Field></>; }
    case "formula": return f("formula", "Formula written into the master", { placeholder: "=DATEDIF(F2,TODAY(),\"Y\")", spellCheck: false });
    default: return <p className="w-muted">Spaces at the start and the end are removed, and repeated spaces become one.</p>;
  }
}
/** Rules per column, plus the Aadhaar and date settings of the whole project. */
export function RulesStep({ p, set }) {
  const [at, show] = useState(0), [c, choose] = useState(0), sheets = p.sheets || [], i = Math.max(0, Math.min(at, sheets.length - 1)), s = sheets[i], cols = s?.columns || [], k = Math.max(0, Math.min(c, cols.length - 1)), column = cols[k];
  const putCol = (patch) => set((x) => ({ ...x, sheets: x.sheets.map((y, n) => (n === i ? { ...y, columns: y.columns.map((z, m) => (m === k ? { ...z, ...patch } : z)) } : y)) }));
  const rules = column?.rules || [], putRule = (n, patch) => putCol({ rules: rules.map((r, m) => (m === n ? { ...r, ...patch } : r)) });
  const aadhaar = p.aadhaar || {}, dates = p.dates || {};
  return (
    <div className="sy-stack">
      <div className="sy-two">
        <Box title="Aadhaar">
          <Tick label="Allow a single 0 when the student has no Aadhaar" checked={!!aadhaar.zero} onChange={(e) => set((x) => ({ ...x, aadhaar: { ...x.aadhaar, zero: e.target.checked } }))} />
          <Tick label="Check the Verhoeff check digit" hint="Finds most typing mistakes. A valid number still does not prove whose it is." checked={!!aadhaar.verhoeff} onChange={(e) => set((x) => ({ ...x, aadhaar: { ...x.aadhaar, verhoeff: e.target.checked } }))} />
          <p className="w-muted">Always: exactly 12 digits after removing spaces and hyphens. Blank is an error, never 0.</p>
        </Box>
        <Box title="Dates">
          <div className="sy-grid3">
            <Field label="Order of typed dates"><Pick value={dates.order || "DMY"} list={[["DMY", "Day, month, year"], ["MDY", "Month, day, year"], ["YMD", "Year, month, day"]]} onChange={(v) => set((x) => ({ ...x, dates: { ...x.dates, order: v } }))} /></Field>
            <Field label="Earliest date"><input type="date" value={dates.min || ""} onChange={(e) => set((x) => ({ ...x, dates: { ...x.dates, min: e.target.value } }))} /></Field>
            <Field label="Latest date" hint="Empty means today."><input type="date" value={dates.max || ""} onChange={(e) => set((x) => ({ ...x, dates: { ...x.dates, max: e.target.value } }))} /></Field>
          </div>
        </Box>
      </div>
      {!s ? <Blank title="No destination sheet">Add a sheet in the previous step first.</Blank> : <Box title="Rules for each column">
        <SheetTabs p={p} at={i} show={(n) => { show(n); choose(0); }} />
        {!column ? <Blank title="No columns">Add columns to this sheet first.</Blank> : (
          <div className="sy-side">
            <ul className="sy-list" aria-label="Columns">{cols.map((x, n) => <li key={n}><button type="button" aria-current={n === k || undefined} onClick={() => choose(n)}><span className="w-ellipsis">{x.name}</span><small>{(x.rules || []).length || ""}</small></button></li>)}</ul>
            <div className="sy-stack">
              <div className="w-row"><b>{column.name}</b><span className="w-muted">{(TYPES.find((t) => t[0] === column.type) || [0, column.type])[1]}{column.required ? ", required" : ""}</span>
                <label className="w-push w-row"><span className="w-muted">Add rule</span><Pick aria-label={"Add a rule to " + column.name} value="" empty="Choose" list={RULES} onChange={(v) => v && putCol({ rules: [...rules, fresh(v)] })} /></label></div>
              {!rules.length ? <p className="w-muted">No extra rule. The type check ({column.type}) always applies.</p> : (
                <ol className="sy-rules">{rules.map((r, n) => (
                  <li key={n}>
                    <div className="w-row"><b>{(RULES.find((x) => x[0] === r.do) || [0, r.do])[1]}</b>
                      <span className="w-push w-row">
                        <Pick aria-label="When it fails" value={r.severity || "error"} list={[["error", "Error: quarantine the row"], ["warning", "Warning: keep the row"]]} onChange={(v) => putRule(n, { severity: v })} />
                        <button type="button" className="ctl quiet" aria-label="Move rule up" disabled={!n} onClick={() => putCol({ rules: move(rules, n, n - 1) })}><ArrowUp /></button>
                        <button type="button" className="ctl quiet" aria-label="Remove rule" onClick={() => putCol({ rules: rules.filter((_, m) => m !== n) })}><Trash2 /></button>
                      </span></div>
                    <div className="w-params"><RuleForm r={r} put={(patch) => putRule(n, patch)} others={cols.filter((x) => x.name !== column.name).map((x) => x.name)} /></div>
                  </li>
                ))}</ol>
              )}
            </div>
          </div>
        )}
      </Box>}
    </div>
  );
}
