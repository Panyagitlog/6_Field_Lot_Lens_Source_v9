const { parentPort: port, workerData } = require("node:worker_threads");
const fs = require("node:fs/promises"),
  path = require("node:path");
const rules = require("./rules.cjs"),
  { readBook, mapBook } = require("./excel.cjs");
const { history, job, hashRows } = require("./jobs.cjs");
let records = [],
  raw = [],
  books = [],
  logos = Object.create(null),
  paused = false,
  cancelled = false,
  printJob,
  db;
const view = () => ({
  rows: records.map(rules.brief),
  summary: rules.summary(records),
});
const validate = () => {
  records = rules.validate(raw, ["DMCFS", ...Object.keys(logos)]);
  return view();
};
const ctx = {
  paused: () => paused,
  cancelled: () => cancelled,
  progress: (p) => port.postMessage({ progress: p }),
  print: (pages) =>
    new Promise((resolve, reject) => {
      printJob = { resolve, reject };
      port.postMessage({ pages });
    }),
};
async function run(a) {
  db ??= history(workerData.database);
  if (a.type === "info")
    return {
      fields: rules.fields.map(([k, l]) => [k, l]),
      required: rules.required,
      history: db.list(),
    };
  if (a.type === "history") return db.list();
  if (a.type === "logo") {
    const name = path.basename(a.file);
    if (
      name === "DMCFS" ||
      Object.keys(logos).length >= 12 ||
      !/\.(png|jpe?g)$/i.test(name) ||
      (await fs.stat(a.file)).size > 500000
    )
      throw Error("Use a PNG or JPEG up to 500 KB.");
    const buf = await fs.readFile(a.file);
    const { doc } = require("./layout.cjs").document();
    const im = doc.openImage(buf);
    doc.end();
    if (!im || im.width * im.height > 4000000) throw Error("Image too large.");
    logos[name] = buf;
    return { name, ...validate() };
  }
  if (a.type === "inspect") {
    books = [];
    const incoming = [];
    let inspectedRows = 0,
      inspectedChars = 0;
    for (const f of a.files) {
      const b = await readBook(f);
      for (const sheet of b.sheets) {
        inspectedRows += sheet.rows.length;
        for (const row of sheet.rows)
          for (const s of row.v) inspectedChars += s.length;
      }
      if (inspectedRows > 30000 || inspectedChars > 24000000)
        throw Error("Reduce the number of files or sheets in this import.");
      incoming.push(b);
    }
    books = incoming;
    return books.map((b) => ({
      name: b.name,
      sheets: b.sheets.map((s) => ({
        name: s.name,
        header: s.header,
        mapping: s.mapping,
        count: s.rows.length,
      })),
    }));
  }
  if (a.type === "import") {
    if (a.plans.length !== books.length || !books.length)
      throw Error("Choose files first.");
    const add = a.plans.flatMap(({ index, map }, i) =>
      mapBook(books[i], index, map),
    );
    if (!add.length || add.length + raw.length > 10000)
      throw Error("Select 1 to 10,000 non-empty rows in total.");
    raw = raw.concat(add);
    books = [];
    return validate();
  }
  if (a.type === "reset") {
    records = [];
    raw = [];
    books = [];
    logos = Object.create(null);
    return view();
  }
  if (a.type === "detail") {
    const record = records[a.id].raw;
    return Object.fromEntries(
      rules.fields.map(([k]) => [
        k,
        rules.masked(k, String(record[k] ?? rules.defaults[k] ?? "")),
      ]),
    );
  }
  if (a.type === "edit") {
    const data = { ...raw[a.id] };
    for (const [k, s] of Object.entries(a.patch))
      if (
        Object.hasOwn(rules.labels, k) &&
        typeof s === "string" &&
        s.length <= 250 &&
        !s.startsWith("••••")
      )
        data[k] = s;
    const result = rules.revise(records, a.id, data, [
      "DMCFS",
      ...Object.keys(logos),
    ]);
    raw[a.id] = data;
    return result;
  }
  if (a.type === "preview")
    return require("./layout.cjs").svg(records[a.id], logos, true);
  if (a.type === "recover") {
    const past = db.get(a.job);
    if (
      !past ||
      !records.length ||
      past.fingerprint !== hashRows(records, logos)
    )
      throw Error(
        "Reimport the same unmodified records and logos before recovery.",
      );
    return { mode: past.mode, ids: JSON.parse(past.remaining) };
  }
  if (a.type === "run") {
    paused = cancelled = false;
    return job(a, records, logos, { ...ctx, db });
  }
  throw Error("Unsupported payroll action.");
}
port.on("message", async (a) => {
  if (a.type === "control") {
    paused = a.action === "pause";
    cancelled = a.action === "cancel";
    return;
  }
  if (a.type === "printed") {
    if (a.ok) printJob?.resolve();
    else printJob?.reject(Error("Printing failed"));
    printJob = null;
    return;
  }
  try {
    port.postMessage({ result: await run(a), rid: a.rid });
  } catch (e) {
    const known =
      /^(Choose |Use |Each field |Map the |Select 1|There are no |Reimport |Resolve this |Reduce the |Workbook too |Limit sheets |No worksheets)/;
    port.postMessage({
      error: known.test(e.message)
        ? e.message
        : "Check the selected file, columns and destination, then try again.",
      rid: a.rid,
    });
  }
});
