import { Art } from "../workspace/art.jsx";
import React, { useState } from "react";
import {
  ImagePlus,
  FileSpreadsheet,
  Download,
  ArrowRight,
  ChevronDown,
  FileCheck2,
  ShieldCheck,
  Layers3,
  Printer,
  History,
} from "lucide-react";
const count = (n) => n.toLocaleString("en-IN");
export default function Import({
  state,
  plans,
  setPlans,
  books,
  choose,
  add,
  reset,
  run,
  logos,
  info,
  showHistory,
  saveLogo,
}) {
  const [drag, dragging] = useState(false);
  const files = books.length;
  const total = plans.reduce(
    (t, p, i) => t + books[i].sheets[p.index].count,
    0,
  );
  const color = total + state.rows.length > 10000;
  function change(i, next) {
    setPlans(plans.map((p, n) => (i === n ? next : p)));
  }
  const unmapped = (map) => info.required.filter((k) => map[k] == null);
  return (
    <div className="pay-import">
      <section className="pay-input pay-box">
        <header>
          <h2>Import trainee data</h2>
          <button className="ctl" onClick={() => run("template")}>
            <Download />
            Filled Excel template
          </button>
        </header>
        <div
          className={
            "pay-drop " + (drag ? "drag " : "") + (files ? "small" : "")
          }
          onDragOver={(e) => {
            e.preventDefault();
            dragging(true);
          }}
          onDragLeave={() => dragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            dragging(false);
            choose(Array.from(e.dataTransfer.files));
          }}
        >
          <Art name="drop" width={230} />
          <div>
            <h3>
              {files ? "Replace file selection" : "Drop your Excel files here"}
            </h3>
            <p>XLSX, XLS or CSV · Up to 10,000 rows</p>
          </div>
          <button className="ctl primary" onClick={() => choose()}>
            <FileSpreadsheet />
            Browse files
          </button>
        </div>
        {!files && (
          <div className="st-format">
            <ShieldCheck size={16} />
            Your workbook stays on this device.
          </div>
        )}
        {books.map((book, i) => {
          const { index, map } = plans[i],
            sheet = book.sheets[index],
            missing = unmapped(map);
          return (
            <div className="pay-source" key={i}>
              <div className="pay-actions">
                <FileSpreadsheet size={21} />
                <b title={book.name}>{book.name}</b>
                <select
                  aria-label="Worksheet"
                  className="push"
                  value={index}
                  onChange={(e) =>
                    change(i, {
                      index: Number(e.target.value),
                      map: book.sheets[e.target.value].mapping,
                    })
                  }
                >
                  {book.sheets.map((s, j) => (
                    <option value={j} key={j}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <details>
                <summary>
                  {count(sheet.count)} rows · {Object.keys(map).length} fields
                  matched
                  {missing.length
                    ? " · " + missing.length + " required missing"
                    : ""}
                  <strong>
                    Map columns <ChevronDown size={14} />
                  </strong>
                </summary>
                <div className="pay-editor">
                  {info.fields.map(([key, label]) => (
                    <label key={key}>
                      {label}
                      {info.required.includes(key) ? " *" : ""}
                      <select
                        value={map[key] ?? ""}
                        onChange={(e) => {
                          const next = { ...map };
                          if (!e.target.value) delete next[key];
                          else next[key] = Number(e.target.value);
                          change(i, { index, map: next });
                        }}
                      >
                        <option value="">Unmapped</option>
                        {sheet.header.map((s, n) => (
                          <option value={n} key={n}>
                            {n + 1}. {s || "Column " + (n + 1)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </details>
            </div>
          );
        })}
        {files > 0 && (
          <footer className="pay-actions">
            <span>
              {color
                ? "Over 10,000 rows. Choose a smaller file."
                : count(total) + " rows to import"}
            </span>
            <button
              className="ctl primary push"
              disabled={color || !total}
              onClick={add}
            >
              {state.rows.length ? "Merge and review" : "Import & review"}
              <ArrowRight />
            </button>
          </footer>
        )}
        {state.rows.length > 0 && (
          <div className="pay-actions">
            <small>
              {count(state.rows.length)} rows already loaded. New imports will
              be appended.
            </small>
            <button className="ctl quiet" onClick={reset}>
              Clear data
            </button>
          </div>
        )}
      </section>
      <aside>
        <section className="pay-box pay-guide">
          <h2>Prepare your workbook</h2>
          {[
            [
              Layers3,
              "One trainee per row",
              "Replace the DEMO rows. Enter all four totals manually in columns C–F.",
            ],
            [
              FileCheck2,
              "Review before printing",
              "Check the pay period, attendance and earned amounts. Duplicate records are held for review.",
            ],
            [
              Printer,
              "Print in batches",
              "Prepare individual slips or process 250 at a time.",
            ],
          ].map(([I, title, desc]) => (
            <div className="pay-hint" key={title}>
              <I />
              <div>
                <b>{title}</b>
                <p>{desc}</p>
              </div>
            </div>
          ))}
        </section>
        <section className="pay-box pay-branding">
          <h3>Company logo</h3>
          <p>
            The original DMCFS payslip logo is included. For another company,
            use the image filename in the Company Logo column.
          </p>
          {logos.map((l) => (
            <p key={l}>{l}</p>
          ))}
          <button className="ctl" onClick={saveLogo}>
            <ImagePlus />
            Add logo
          </button>
        </section>
        <button className="ctl" onClick={showHistory}>
          <History />
          Job history
        </button>
      </aside>
    </div>
  );
}
