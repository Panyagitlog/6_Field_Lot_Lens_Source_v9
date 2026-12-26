const {
  writeBook,
  readBook,
  mapBook,
} = require("../electron/payroll/excel.cjs");
const { sample, validate, summary } = require("../electron/payroll/rules.cjs");
const { document } = require("../electron/payroll/layout.cjs");
const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { pipeline } = require("node:stream/promises");
(async () => {
  const out = path.resolve(process.argv[2] || "test-output");
  fs.mkdirSync(out, { recursive: true });
  const metrics = [];
  await writeBook(path.join(out, "Stipend_Template.xlsx"), [], "template");
  for (const n of [1, 100, 1000, 10000]) {
    const file = path.join(
      out,
      n === 10000 ? "Stipend_Test_10000.xlsx" : "Test_" + n + ".xlsx",
    );
    const pdf = path.join(
      out,
      n === 1 ? "Sample_Payslip.pdf" : "Combined_" + n + ".pdf",
    );
    const t = performance.now();
    await writeBook(
      file,
      Array.from({ length: n }, (_, i) => sample(i)),
      "input",
    );
    const w = performance.now();
    const b = await readBook(file);
    const data = mapBook(b, 0, b.sheets[0].mapping);
    const rows = validate(data);
    assert.equal(rows.length, n);
    assert.equal(summary(rows).Ready, n);
    assert.equal(rows[0].net, 2303800);
    assert.equal(rows[0].code, "000001");
    const i = performance.now();
    const { doc, page } = document();
    const done = pipeline(doc, fs.createWriteStream(pdf));
    for (let k = 0; k < n; k++) {
      page(rows[k]);
      if (k % 10 === 0) await new Promise((r) => setImmediate(r));
    }
    doc.end();
    await done;
    const end = performance.now();
    const item = {
      n,
      writeMs: Math.round(w - t),
      importValidateMs: Math.round(i - w),
      pdfMs: Math.round(end - i),
      peakRSSMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
    };
    metrics.push(item);
    console.log(item);
    fs.writeFileSync(
      path.join(out, "timings.json"),
      JSON.stringify(metrics, null, 2),
    );
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
