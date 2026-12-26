"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
const { PDFDocument } = require("pdf-lib"),
  JSZip = require("jszip");
const { ranges, split } = require("../../electron/modules/split.cjs");
const {
  clean,
  workbook,
  columns,
  sheet,
  unique,
} = require("../../electron/modules/common.cjs");
const { lookup, match, sort } = require("../../electron/modules/sort.cjs");
const {
  parseResult,
  similarity,
  sidh,
} = require("../../electron/modules/sidh.cjs");
const { allowed } = require("../../electron/modules/portal.cjs");
const { fill } = require("../../electron/modules/letter.cjs");
const context = { stopped: () => false, progress() {} };
async function folder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ll-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function sample(n) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < n; i++)
    doc
      .addPage([330 + i, 500])
      .drawText("Test page " + (i + 1), { x: 15, y: 270 });
  return Buffer.from(await doc.save());
}
test("splitter preserves odd last pages and groups adjacent selected pages", () => {
  assert.deepEqual(ranges(5, { mode: "fixed", step: 2 }), [
    [1, 2],
    [3, 4],
    [5, 5],
  ]);
  assert.deepEqual(ranges(9, { mode: "pages", list: "5,1,3-4,5,9-10" }), [
    [1, 1],
    [3, 5],
    [9, 9],
  ]);
  assert.deepEqual(ranges(10, { mode: "ranges", list: "5,1-2,3-4" }), [
    [5, 5],
    [1, 2],
    [3, 4],
  ]);
  for (const list of ["", "0", "3-1", "abc", "11-20"])
    assert.throws(() => ranges(9, { mode: "pages", list }));
  assert.throws(() => ranges(5, { mode: "fixed", step: 0 }));
});
test("100-page duplex PDF generates 50 ordered two-page copies without changing input", async (t) => {
  const output = await folder(t),
    file = path.join(output, "Sample.pdf"),
    bytes = await sample(100);
  await fs.writeFile(file, bytes);
  const res = await split(
    { files: [file], output, options: { mode: "fixed", step: 2 } },
    context,
  );
  assert.equal(res.rows[0][2], 50);
  const dir = path.join(output, "Sample");
  const files = (await fs.readdir(dir)).sort();
  assert.equal(files.length, 50);
  for (const [i, f] of files.entries()) {
    const pdf = await PDFDocument.load(await fs.readFile(path.join(dir, f)));
    assert.deepEqual(
      pdf.getPages().map((p) => p.getWidth()),
      [330 + 2 * i, 331 + 2 * i],
    );
  }
  assert.deepEqual(await fs.readFile(file), bytes);
});
test("size mode reports an oversized single page and honors stop", async (t) => {
  const output = await folder(t),
    file = path.join(output, "S.pdf");
  await fs.writeFile(file, await sample(5));
  let stop = false;
  const res = await split(
    { files: [file], output, options: { mode: "size", mb: 0.0001 } },
    {
      stopped: () => stop,
      progress() {
        stop = true;
      },
    },
  );
  assert.equal(res.rows[0][2], 1);
  assert.equal(res.notes.length, 1);
  assert.equal(res.rows[0][3], "Stopped");
});
test("clean Windows names and collision-safe output for identical files", async (t) => {
  const output = await folder(t);
  assert.equal(clean("CON"), "_CON");
  assert.ok(!clean("../abc").includes("/"));
  const data = Buffer.from("a");
  await unique(output, "one", "txt", data);
  assert.equal(await unique(output, "one", "txt", data, true), null);
  const copy = await unique(output, "one", "txt", data);
  assert.equal(path.basename(copy), "one (2).txt");
});
test("conflicting enrollments are held for review", () => {
  const map = lookup(
    {
      headers: ["Code", "Company"],
      rows: [
        ["001", "X"],
        [" 001", "Y"],
        ["002", "Z"],
      ],
    },
    { code: 0, company: 1 },
  );
  assert.equal(match(map, "001.pdf").company, null);
  assert.equal(match(map, "002_A.pdf").company, "Z");
});
test("company preview, rename, unmapped code, ID conflict and report", async (t) => {
  const root = await folder(t),
    output = path.join(root, "Out");
  await fs.mkdir(output);
  const excel = path.join(root, "input.xlsx");
  await fs.writeFile(
    excel,
    await workbook(
      ["Enrolment No", "Organization"],
      [
        ["DMCFSJU90001", "Training / Unit"],
        ["DMCFSJU90002", "Training / Unit"],
      ],
    ),
  );
  const files = ["DMCFSJU90001", "DMCFSJU90002", "unknown"].map((name) =>
    path.join(root, name + ".pdf"),
  );
  for (const file of files) await fs.writeFile(file, await sample(1));
  const options = {
    ...columns(sheet(excel).headers),
    rename: true,
    sort: true,
  };
  const job = { files, excel, output, options };
  await sort({ ...job, preview: true }, context);
  assert.deepEqual(await fs.readdir(output), []);
  const res = await sort(job, {
    ...context,
    request: async () => ({ name: "Arjun Test", number: "DMCFSJU90001" }),
  });
  assert.deepEqual(
    res.rows.map((r) => r[3]),
    ["COMPLETED", "REVIEW", "UNMATCHED"],
  );
  assert.equal(res.rows[0][4], "DMCFSJU90001_Arjun_Test.pdf");
  assert.equal(res.rows[1][5], "_Review");
  assert.equal(
    sheet(path.join(output, "Enrollment sorting report.xlsx")).rows.length,
    3,
  );
});
test("SIDH restricts the portal host and rejects unknown or ambiguous responses", () => {
  assert.ok(allowed("https://www.skillindiadigital.gov.in/view-batch-details"));
  for (const url of [
    "http://skillindiadigital.gov.in",
    "https://skillindiadigital.gov.in.invalid/",
    "file:///test",
    "https://sidh.example",
  ])
    assert.ok(!allowed(url));
  assert.equal(parseResult("No matching records"), null);
  assert.throws(() => parseResult("Please wait"));
  assert.throws(() => parseResult("CAN_1 TEST Male CAN_2 TEST Female"));
  assert.equal(similarity("demo student", "DEMO STUDENT"), 1);
  assert.ok(similarity("DEMO STUDENT", "DIFFERENT") < 0.85);
});
test("SIDH simulated portal returns match, mismatch, empty, no result, and error", async (t) => {
  const output = await folder(t),
    excel = path.join(output, "test.xlsx");
  const rows = [
    ["Demo Name", "0123456789"],
    ["Other", "1222222222"],
    ["Blank", ""],
    ["Absent", "3333333333"],
    ["Timeout", "4444444444"],
  ];
  await fs.writeFile(
    excel,
    await workbook(["Candidate Name", "Phone Number"], rows),
  );
  const result = await sidh(
    { excel, output, options: columns(sheet(excel).headers) },
    {
      ...context,
      request: async (kind, mobile) => {
        if (mobile.startsWith("4")) throw Error("Timed out");
        return mobile.startsWith("3") ? "No data" : "CAN_1000 DEMO NAME Other";
      },
    },
  );
  assert.deepEqual(
    result.rows.map((r) => r[3]),
    ["MATCH", "MISMATCH", "MOBILE EMPTY", "NOT REGISTERED", "ERROR"],
  );
  assert.equal(
    sheet(path.join(output, "SIDH results.xlsx")).rows[0][1],
    "0123456789",
  );
});
test("WILP replaces names, escaped text and ordinal date while retaining letterhead", async () => {
  const o = {
    student: "Demo Student",
    company: "Example & Test",
    title: "Ms.",
    start: "2025-07-01",
    end: "2026-02-02",
    issued: "2026-03-21",
  };
  const zip = await JSZip.loadAsync(await fill(null, o)),
    xml = await zip.file("word/document.xml").async("string");
  assert.ok(zip.file("word/header1.xml") && zip.file("word/footer1.xml"));
  for (const value of [
    "Demo Student",
    "Example &amp; Test",
    "01/07/2025",
    "02/02/2026",
    "March 2026",
    ">st<",
  ])
    assert.ok(xml.includes(value), value);
  await assert.rejects(() => fill(null, { ...o, issued: "2026-02-30" }));
  await assert.rejects(() => fill(null, { ...o, end: "2024-02-01" }));
});

test("bulk WILP keeps Excel row numbers, dates and duplicate filenames", async (t) => {
  const { bulkLetters, headers, readLetters } = require("../../electron/modules/bulk-letter.cjs");
  const output = await folder(t);
  const book = new (require("exceljs").Workbook)();
  await book.xlsx.readFile(path.resolve(__dirname, "../../electron/modules/resources/WILP Experience Letters.xlsx"));
  const ws = book.worksheets[0];
  assert.deepEqual(ws.getRow(1).values.slice(1), headers);
  const good = ["Ms.", "Demo", "Example & Co", new Date("2025-07-01"), "30/06/2026", "2026-07-01"];
  ws.addRows([good, [], [...good.slice(0,5), "31/02/2026"], good]);
  const excel = path.join(output, "input.xlsx");
  await book.xlsx.writeFile(excel);
  const result = await bulkLetters({excel,output}, context, async data => {
    assert.equal(data.start, "2025-07-01");
    assert.equal(data.end, "2026-06-30");
    return sample(1);
  });
  assert.deepEqual(result.rows.map(r => [r[0],r[2]]), [[2,"COMPLETED"],[4,"FAILED"],[5,"COMPLETED"]]);
  assert.match(result.rows[1][3], /Issue Date/);
  assert.notEqual(result.rows[0][3], result.rows[2][3]);
  assert.equal(sheet(path.join(output, "Experience Letter Report.xlsx")).rows.length,3);
  ws.getCell("F1").value = "Title";
  await book.xlsx.writeFile(excel);
  assert.throws(() => readLetters(excel), /exactly one Title/);
});
