const { test } = require("node:test"),
  assert = require("node:assert/strict");
const {
  paise,
  words,
  day,
  validate,
  detect,
  summary,
  sample,
} = require("../../electron/payroll/rules.cjs");
test("exact paise and no unintended rounding", () => {
  assert.equal(paise("12,34,567.09"), 123456709);
  assert.equal(paise("0.1") + paise("0.2"), 30);
  for (const s of [
    "1.003",
    "12,00",
    "1e5",
    "-300",
    "#N/A",
    "oops",
    "NaN",
    "1 25",
    "",
  ])
    assert.throws(() => paise(s));
  assert.equal(
    words(2303800),
    "RUPEES TWENTY-THREE THOUSAND THIRTY-EIGHT ONLY",
  );
  assert.equal(words(1000000000), "RUPEES ONE CRORE ONLY");
  assert.match(words(12000009), /ONE LAKH TWENTY THOUSAND AND NINE PAISE/);
});
test("calendar dates and leading zeros", () => {
  assert.equal(day("02/03/2026"), "2026-03-02");
  assert.equal(day("26-Sep-2026"), "2026-09-26");
  assert.throws(() => day("2026-02-29"));
  assert.equal(day(45292), "2024-01-01");
  assert.equal(detect(["Code", "Name", "Stipend", "Site"]).e1a, 2);
});
test("totals match the source, reject both duplicate records and invalid components", () => {
  const raw = sample(0),
    one = validate([raw])[0];
  assert.equal(one.code, "000001");
  assert.deepEqual(
    [one.payable, one.earned, one.deductions, one.net],
    [1933400, 2353800, 50000, 2303800],
  );
  assert.equal(one.status, "Ready");
  const mixed = validate([
    raw,
    { ...raw, code: " 000001 " },
    { ...sample(1), d2a: "abc" },
    { ...sample(2), paid: "40" },
    sample(3),
  ]);
  assert.deepEqual(
    mixed.map((r) => r.status),
    ["Duplicate", "Duplicate", "Invalid", "Invalid", "Ready"],
  );
  assert.equal(summary(mixed).net, mixed[4].net);
  for (const change of [
    { name: "" },
    { e1a: "" },
    { net: "" },
    { earned: "abc" },
    { payable: "" },
    { deductions: "" },
    { from: "2026-12-31" },
    { doj: "2026-02-30" },
    { aadhaar: "9" },
    { pan: "Bad" },
  ]) {
    assert.notEqual(validate([{ ...raw, ...change }])[0].status, "Ready");
  }
});
test("line items do not overwrite manual totals", () => {
  const row = validate([{ ...sample(0), e1a: "1", d4a: "999999", net: "12.34", deductions: "0" }])[0];
  assert.equal(row.status, "Ready");
  assert.deepEqual([row.payable, row.earned, row.deductions, row.net], [1933400, 2353800, 0, 1234]);
});
