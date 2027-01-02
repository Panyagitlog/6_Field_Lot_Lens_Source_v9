const fs = require("node:fs"),
  path = require("node:path");
const {
  fields,
  sample,
  paise,
  detect,
  required,
  defaults,
  words,
  earnings,
  deductions,
} = require("./rules.cjs");
// Load one streaming adapter on demand instead of initializing the entire library.
const workbookReader = () => require("exceljs/lib/stream/xlsx/workbook-reader");
const workbookWriter = () => require("exceljs/lib/stream/xlsx/workbook-writer");
const totals = [
  "Amount in Words",
  "Status",
  "Issues",
  "Source",
  "Excel row",
];
const amounts = /^(?:[ed]\d[ap]|payable|earned|deductions|net)$/;
const toText = (v) => (v == null ? "" : String(v).trim());
function preflight(file) {
  return new Promise((resolve, reject) =>
    require("yauzl").open(file, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      let bytes = 0,
        count = 0;
      zip
        .on("error", reject)
        .on("end", resolve)
        .on("entry", (e) => {
          bytes += e.uncompressedSize;
          if (
            bytes > 160 * 1024 * 1024 ||
            ++count > 3000 ||
            /vbaProject\.bin$/i.test(e.fileName)
          ) {
            zip.close();
            reject(Error("Workbook too large or contains macros."));
            return;
          }
          zip.readEntry();
        });
      zip.readEntry();
    }),
  );
}
function cellText(cell) {
  let v = cell.value;
  if (v && typeof v === "object") {
    if ("formula" in v || "sharedFormula" in v) v = v.result ?? "#NO_RESULT";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (v?.richText) return v.richText.map((x) => x.text).join("");
    if (v?.error) return "#ERROR";
    if (v?.text) return v.text;
  }
  if (typeof v === "number" && /^00+$/.test(cell.numFmt))
    return String(v).padStart(cell.numFmt.length, "0");
  return toText(v);
}
async function readBook(file, onPath) {
  const ext = path.extname(file).toLowerCase();
  if (
    ![".xlsx", ".xls", ".csv"].includes(ext) ||
    (await fs.promises.stat(file)).size > 40 * 1024 * 1024
  )
    throw Error("Use an Excel or CSV file under 40 MB.");
  const sheets = [];
  let size = 0,
    chars = 0;
  function start(name) {
    const sheet = { name, rows: [] };
    sheets.push(sheet);
    return (values, n) => {
      if (values.length > 256) throw Error("Limit sheets to 256 columns.");
      const v = Array.from(values, toText);
      if (!v.some(Boolean)) return;
      for (const s of v) chars += s.length;
      if (sheets.length > 100 || ++size > 20500 || chars > 20000000)
        throw Error("Reduce the workbook to 10,000 payroll records.");
      sheet.rows.push({ v, n });
    };
  }
  if (ext === ".xlsx") {
    await preflight(file);
    let fast = false;
    if (
      process.env.LOTLENS_COMPAT !== "1" &&
      typeof WebAssembly !== "undefined"
    ) {
      const { streamRows, FullReader } = require("./stream-xml.cjs");
      try {
        await streamRows(file, start);
        fast = size > 0;
        if (!fast) sheets.length = 0;
      } catch (error) {
        if (!(
          error instanceof FullReader ||
          error instanceof WebAssembly.CompileError
        ))
          throw error;
        sheets.length = 0;
        size = chars = 0;
      }
    }
    onPath?.(fast ? "cpp" : "compat");
    if (!fast) {
      const reader = new (workbookReader())(file, {
        sharedStrings: "cache",
        styles: "cache",
        worksheets: "emit",
        hyperlinks: "ignore",
      });
      for await (const sheet of reader) {
        const add = start(sheet.name);
        for await (const row of sheet) {
          const ar = [];
          row.eachCell((cell, i) => {
            if (i > 256) throw Error("Too many columns.");
            ar[i - 1] = cellText(cell);
          });
          add(ar, row.number);
        }
      }
    }
  } else if (ext === ".csv") {
    const add = start("CSV");
    let n = 0;
    for await (const row of require("@fast-csv/parse").parseFile(file, {
      headers: false,
      trim: true,
    }))
      add(row, ++n);
  }
  // ExcelJS can emit no rows for namespace-prefixed OOXML (e.g. x:sheetData).
  // Reuse the bounded XLS reader only after XLSX preflight and empty streams.
  if (ext === ".xls" || (ext === ".xlsx" && !size)) {
    sheets.length = 0;
    const x = require("xlsx"),
      wb = x.readFile(file, { dense: true, cellDates: true, sheetRows: 20502 });
    for (const name of wb.SheetNames) {
      const sheet = wb.Sheets[name],
        add = start(name);
      if (!sheet["!ref"]) continue;
      let end = x.utils.decode_range(sheet["!fullref"] || sheet["!ref"]).e;
      if (end.c > 255 || end.r > 20500) throw Error("Reduce XLS dimensions.");
      for (let n = 0; n <= end.r; n++)
        add(
          (sheet[n] || []).map((c) =>
            c.t === "e"
              ? "#ERROR"
              : c.f && c.v == null
                ? "#NO_RESULT"
                : c.t === "d"
              ? c.v.toISOString().slice(0, 10)
              : c.t === "n" && /^0\d+$/.test(c.w)
                ? c.w
                : c.v,
          ),
          n + 1,
        );
    }
  }
  const list = sheets.filter((s) => s.rows.length);
  for (const s of list) {
    let best = -1,
      index = 0;
    s.rows.slice(0, 30).forEach(({ v }, i) => {
      let score = Object.keys(detect(v)).length;
      if (score > best) {
        best = score;
        index = i;
      }
    });
    s.header = s.rows[index].v;
    s.mapping = detect(s.header);
    s.rows = s.rows.slice(index + 1);
    s.score = best;
  }
  if (!list.length) throw Error("No worksheets with data found. Choose a file with payroll headings and rows.");
  return {
    name: path.basename(file),
    sheets: list.sort((a, b) => b.score - a.score),
  };
}
function mapBook(book, index, mapping) {
  const sheet = book.sheets[index];
  if (!sheet || !mapping || Array.isArray(mapping))
    throw Error("Choose a worksheet.");
  const indices = Object.values(mapping);
  if (
    indices.some(
      (v) => !Number.isInteger(v) || v < 0 || v >= sheet.header.length,
    ) ||
    new Set(indices).size !== indices.length
  )
    throw Error("Each field needs a separate column.");
  if (!Object.keys(mapping).length)
    throw Error("Map the worksheet columns first.");
  const keys = fields.map((x) => x[0]).filter((k) => Object.hasOwn(mapping, k));
  return sheet.rows
    .map(({ v, n }) => {
      const out = { source: book.name + " / " + sheet.name, row: n };
      for (const key of keys) if (v[mapping[key]]) out[key] = v[mapping[key]];
      return out;
    })
    .filter((r) => Object.keys(r).length > 2);
}
async function writeBook(
  target,
  rows = [],
  mode = "register",
  tick = async () => {},
) {
  const options = {
    useStyles: true,
    useSharedStrings: false,
    ...(typeof target === "string" ? { filename: target } : { stream: target }),
  };
  const book = new (workbookWriter())(options);
  const template = mode === "template",
    raw = template || mode === "input";
  if (template && !rows.length)
    rows = [0, 1, 2].map((i) => ({ ...sample(i), code: "DEMO-00" + (i + 1) }));
  // Keep manual amounts beside the frozen trainee identity in every export.
  const columns = [...fields.slice(0, 2), ...fields.slice(-4), ...fields.slice(2, -4)];
  const ws = book.addWorksheet(
    mode === "errors" ? "Needs review" : "Payslip Data",
    {
      views: [{ state: "frozen", xSplit: 2, ySplit: 2, showGridLines: false }],
    },
  );
  const headers = columns.map((x) => x[1]).concat(raw ? [] : totals);
  const font = (c, bold = false, size = 10) => ({
    name: "Aptos",
    color: { argb: "FF" + c },
    bold,
    size,
  });
  const fill = (c) => ({
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF" + c },
  });
  headers.forEach((h, i) => {
    const c = ws.getColumn(i + 1),
      key = columns[i]?.[0] || "";
    c.width =
      { address: 78, name: 26, company: 38, site: 24, client: 31, code: 19 }[key] ||
      (h === "Amount in Words"
        ? 75
        : h === "Issues" || h === "Source"
          ? 46
          : Math.max(19, h.length + 7));
    c.numFmt =
      amounts.test(key)
        ? "#,##0.00;[Red](#,##0.00);0.00"
        : "@";
  });
  const band = ws.addRow([
    "DMCFS",
    template ? "Payroll template" : mode === "errors" ? "Payroll corrections" : "Stipend register",
    template
      ? "MANUAL TOTALS   /   INR     •     Replace or delete all DEMO rows before importing."
      : mode === "input"
        ? "SYNTHETIC DATA   /   FOR TESTING ONLY"
        : "MANUAL TOTALS   /   INR     •     Values are shown as entered.",
  ]);
  for (const [range, title] of [
    ["C1:F1", band.getCell(3).value],
    ["G1:P1", "TRAINEE DETAILS   /   Period, attendance and identifiers"],
    ["Q1:AH1", "EARNINGS   /   Name, payable and earned amounts"],
    ["AI1:AT1", "DEDUCTIONS   /   Name and amount"],
    ["AU1:AW1", "ISSUER   /   Company details"],
    ...(!raw ? [["AX1:BB1", "REVIEW   /   Status and source"]] : []),
  ]) {
    ws.mergeCells(range);
    ws.getCell(range.split(":")[0]).value = title;
  }
  band.height = 36;
  band.font = font("FFFFFF", true, 11);
  band.fill = fill("102B43");
  band.alignment = { vertical: "middle", indent: 1, wrapText: true };
  band.commit();
  const h = ws.addRow(headers);
  h.height = 32;
  h.eachCell((c, j) => {
    c.font = font("FFFFFF", true);
    c.fill = fill(
      j <= 2 ? "244863" : j <= 6 ? "006C68" : j <= 16 ? "244863" :
        j <= 34 ? "276384" : j <= 46 ? "93492B" : "465571",
    );
    c.alignment = { vertical: "middle", indent: 1 };
  });
  h.commit();
  ws.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: Math.max(3, rows.length + 2), column: headers.length },
  };
  const bodyStyle = (i, j) => {
    const manual = j >= 3 && j <= 6;
    return {
      font: font(manual ? "005953" : j > fields.length ? "24384D" : "164D88", manual, 11),
      fill: fill(manual ? (i % 2 ? "CCEEE7" : "E1F6F1") : (i % 2 ? "EDF3F8" : "FFFFFF")),
      alignment: { vertical: "middle", wrapText: j === 48 || j === 50 || j === 52 },
    };
  };
  const body = rows.length
    ? require("./stream-write.cjs").payrollBody(
        book,
        ws,
        headers,
        bodyStyle,
      )
    : null;
  for (let i = 0; i < rows.length; i++) {
    if (i % 100 === 0) await tick(i);
    const r = rows[i],
      input = r.raw || r;
    const cells = columns.map(([k]) => {
      const v = input[k] ?? defaults[k];
      if (v == null || v === "") return null;
      if (amounts.test(k)) {
        try {
          return paise(v) / 100;
        } catch {
          return String(v); // Preserve invalid entries for correction.
        }
      }
      return String(v);
    });
    if (!raw)
      cells.push(
        r.status === "Ready" ? words(r.net) : null,
        r.status,
        r.issues.join(" | "),
        input.source,
        input.row,
      );
    if (body) {
      body.add(i, cells);
      continue;
    }
    const row = ws.addRow(cells);
    row.height = 28;
    row.eachCell({ includeEmpty: true }, (c, j) => {
      c.style = { ...ws.getColumn(j).style, ...bodyStyle(i, j) };
    });
    row.commit();
  }
  body?.flush();
  ws.commit();
  const guide = book.addWorksheet("Guide", { views: [{ showGridLines: false }] });
  guide.getColumn(1).width = 32;
  guide.getColumn(2).width = 110;
  const tips = [
    [
      "DMCFS   /   Payroll",
      template ? "Replace or remove the three DEMO rows before import. Keep row 2 headings and enter one trainee per row." :
        "Keep the headings in row 2. Each row represents one trainee and pay period.",
    ],
    [
      "Required fields",
      required.map((k) => fields.find((f) => f[0] === k)[1]).join(", "),
    ],
    [
      "Dates",
      "Use DD/MM/YYYY or YYYY-MM-DD. Use text for codes, PAN and Aadhaar to preserve leading zeros.",
    ],
    [
      "Attendance",
      "Use 1–31 month days and up to two decimal places for payable days. No automatic proration.",
    ],
    [
      "Earnings",
      "Enter at least one earned amount. Enter amounts in rupees with up to two decimals. Enter 0 for an unpaid item.",
    ],
    [
      "Names",
      "Rename components per row. Leave unused components completely blank, including the name.",
    ],
    ["Earning slots", earnings.join("  /  ")],
    ["Deduction slots", deductions.join("  /  ")],
    [
      "Manual totals  /  C–F",
      "Enter total payable, total earned, total deductions and net pay manually. Use 0 where applicable. Changing line items will not update totals.",
    ],
    [
      "Privacy",
      "PAN and Aadhaar are optional. Registers and printed files contain entered identifiers. Store securely.",
    ],
    [
      "Issuer",
      defaults.company +
        " is the default. Enter an alternate company and address only if needed.",
    ],
    [
      "Company logo",
      "Leave blank for DMCFS. For a custom mark, add the PNG or JPEG in Import and enter its filename here.",
    ],
    [
      "Duplicates",
      "Each company, code and pay period must identify one record. All repeated records are held for review.",
    ],
  ];
  tips.forEach(([k, t], i) => {
    const row = guide.addRow([k, t]);
    row.height = 34;
    row.alignment = { vertical: "middle", wrapText: true, indent: 1 };
    row.fill = fill(i ? (i % 2 ? "F1F5F9" : "FFFFFF") : "0F172A");
    row.font = font(i ? "334155" : "FFFFFF", i === 0, 11);
    row.getCell(1).font = font(i ? "006C68" : "FFFFFF", true, 11);
    row.commit();
  });
  guide.commit();
  await book.commit();
}
module.exports = { readBook, mapBook, writeBook };
