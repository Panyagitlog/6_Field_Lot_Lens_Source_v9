const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  sample,
  validate,
  summary,
  fields,
} = require("../../electron/payroll/rules.cjs");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { readBook, mapBook } = require("../../electron/payroll/excel.cjs");
test("namespace-prefixed XLSX retains manual totals and leading zeros", async (t) => {
  const { writeBook } = require("../../electron/payroll/excel.cjs");
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "payroll-prefix-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, "prefixed.xlsx");
  const raw = { ...sample(0), net: 12.34, deductions: 0 };
  await writeBook(file, [raw], "input");
  const zip = await require("jszip").loadAsync(await fs.readFile(file));
  for (const part of ["xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]) {
    const xml = await zip.file(part).async("string");
    zip.file(part, xml.replace(/<(\/?)(\w+)/g, "<$1x:$2").replace("xmlns=", "xmlns:x="));
  }
  await fs.writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
  const imported = await readBook(file);
  const [row] = validate(mapBook(imported, 0, imported.sheets[0].mapping));
  assert.equal(row.status, "Ready");
  assert.deepEqual([row.code, row.net, row.deductions], ["000001", 1234, 0]);
});
for (const count of [1, 100, 1000, 10000]) {
  test(
    "Exact batch totals and leading zero codes for " + count + " rows",
    () => {
      const input = Array.from({ length: count }, (_, i) => ({
        ...sample(i),
        e1a: "1,23,456.78",
        e2a: "0.11",
        e3a: "0",
        e4a: "0",
        d1a: "0.09",
        d2a: "0",
        d3a: "0",
        net: "123456.80",
      }));
      const verified = validate(input),
        totals = summary(verified);
      assert.equal(totals.Ready, count);
      assert.equal(totals.net, count * 12345680);
      assert.equal(verified[0].code, "000001");
      assert.equal(verified.at(-1).code, String(count).padStart(6, "0"));
    },
  );
}
test("Legacy XLS with text codes, zero-padded numbers and custom worksheet mapping", async (t) => {
  const x = require("xlsx"),
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "lotlens-test-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const file = path.join(tmp, "test.xls"),
    wb = x.utils.book_new();
  const sheet = x.utils.aoa_to_sheet([
    fields.map(([, name]) => name),
    fields.map(([k]) => sample(0)[k] ?? ""),
  ]);
  sheet.A2 = { t: "n", v: 1, z: "000000" };
  x.utils.book_append_sheet(wb, sheet, "Trainees");
  x.writeFile(wb, file);
  const b = await readBook(file);
  const r = validate(mapBook(b, 0, b.sheets[0].mapping))[0];
  assert.equal(r.code, "000001");
  assert.equal(r.net, 2303800);
  assert.equal(r.status, "Ready");
  assert.throws(() => mapBook(b, 0, { code: 0, name: 0 }));
});
test("Missing formula results do not become numbers or valid trainee fields", () => {
  for (const key of ["e2a", "client", "site", "name", "d1a"]) {
    assert.equal(
      validate([{ ...sample(0), [key]: "#NO_RESULT" }])[0].status,
      "Invalid",
    );
  }
});
test("Incremental edits agree with full validation across duplicate groups", () => {
  const { revise, brief } = require("../../electron/payroll/rules.cjs");
  const rows = [sample(0), sample(1), sample(2), sample(3)];
  const records = validate(rows);
  for (const [id, patch] of [
    [2, { code: "000001" }],
    [1, { code: "000001" }],
    [2, { code: "000004" }],
    [3, { code: "" }],
    [0, { site: "Test", e1a: "bad" }],
    [1, { code: "000002" }],
  ]) {
    rows[id] = { ...rows[id], ...patch };
    const delta = revise(records, id, rows[id]);
    assert.ok(delta.changes.some((x) => x.id === id));
    const full = validate(rows);
    assert.deepEqual(delta.summary, summary(full));
    assert.deepEqual(records.map(brief), full.map(brief));
  }
});
