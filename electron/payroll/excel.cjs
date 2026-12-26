const fs = require("node:fs"),
  path = require("node:path");
const {
  fields,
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
  "Total Earnings Payable",
  "Total Earnings Earned",
  "Total Deductions",
  "Net Pay Amount",
  "Amount in Words",
  "Status",
  "Issues",
  "Source",
  "Excel row",
];
const amounts = /^[ed]\d[ap]$/;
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
        fast = true;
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
  } else {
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
            c.t === "d"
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
  if (!list.length) throw Error("No worksheets.");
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
  const ws = book.addWorksheet(
    mode === "errors" ? "Needs review" : "Payslip Data",
    {
      views: [{ state: "frozen", xSplit: 2, ySplit: 2, showGridLines: false }],
    },
  );
  const headers = fields.map((x) => x[1]).concat(raw ? [] : totals);
  const font = (c, bold = false, size = 10) => ({
    name: "Calibri",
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
      key = fields[i]?.[0] || "";
    c.width =
      { address: 66, name: 30, company: 38, site: 24, client: 31 }[key] ||
      (h === "Amount in Words"
        ? 75
        : h === "Issues" || h === "Source"
          ? 46
          : Math.max(20, h.length + 6));
    c.numFmt =
      amounts.test(key) || (i >= fields.length && i < fields.length + 4)
        ? "#,##0.00;[Red](#,##0.00);0.00"
        : "@";
  });
  const band = ws.addRow([
    "DMCFS",
    "Stipend register",
    template
      ? "Enter one trainee per row from row 3. See Guide for dates, names and optional amounts."
      : mode === "input"
        ? "SYNTHETIC DATA   /   FOR TESTING ONLY"
        : "Amounts in INR. Only Ready rows have final totals.",
  ]);
  ws.mergeCells("C1:J1");
  band.height = 26;
  band.font = font("FFFFFF", true, 11);
  band.fill = fill("B84512");
  band.alignment = { vertical: "middle" };
  band.commit();
  const h = ws.addRow(headers);
  h.height = 28;
  h.eachCell((c, j) => {
    c.font = font("FFFFFF", true);
    c.fill = fill(
      j <= 12 ? "0F172A" : j <= 30 ? "13553F" : j <= 42 ? "813714" : "334155",
    );
    c.alignment = { vertical: "middle", indent: 1 };
  });
  h.commit();
  ws.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: Math.max(3, rows.length + 2), column: headers.length },
  };
  const body = rows.length
    ? require("./stream-write.cjs").payrollBody(
        book,
        ws,
        headers,
        fields.length,
        font,
        fill,
      )
    : null;
  for (let i = 0; i < rows.length; i++) {
    if (i % 100 === 0) await tick(i);
    const r = rows[i],
      input = r.raw || r;
    const cells = fields.map(([k]) => {
      const v = input[k] ?? defaults[k];
      if (v == null || v === "") return null;
      if (
        amounts.test(k) &&
        /^\d+(\.\d{1,2})?$/.test(String(v)) &&
        String(v).length < 14
      )
        return Number(v);
      return String(v);
    });
    if (!raw)
      cells.push(
        ...(r.status === "Ready"
          ? [
              r.payable / 100,
              r.earned / 100,
              r.deductions / 100,
              r.net / 100,
              words(r.net),
            ]
          : [null, null, null, null, null]),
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
    row.eachCell((c, j) => {
      c.font = font(j > fields.length ? "0F172A" : "164D88");
      if (i % 2 === 1) c.fill = fill("F0F5F9");
      if (j === 44) c.alignment = { wrapText: true, vertical: "middle" };
    });
    row.commit();
  }
  body?.flush();
  ws.commit();
  const guide = book.addWorksheet("Guide");
  guide.getColumn(1).width = 32;
  guide.getColumn(2).width = 110;
  const tips = [
    [
      "DMCFS   /   Payroll",
      "Enter one trainee per row. Keep the column headings on row 2. No macros are required.",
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
      "Calculation",
      "Net pay = total earned less deductions. Enter positive deductions. The application calculates all totals.",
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
    row.getCell(1).font = font(i ? "B84512" : "FFFFFF", true, 11);
    row.commit();
  });
  guide.commit();
  await book.commit();
}
module.exports = { readBook, mapBook, writeBook };
