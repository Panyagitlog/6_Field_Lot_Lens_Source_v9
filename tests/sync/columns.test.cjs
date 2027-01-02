"use strict";
// The rules of template columns, and what the local AI may say about them.
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../../electron/workspace/sync/columns.cjs"), A = require("../../electron/workspace/sync/ai-rules.cjs");
const col = (o) => C.clean({ name: "X", ...o }), kinds = (v, o) => C.check(v, col(o)).issues.map((i) => i.kind), val = (v, o) => C.check(v, col(o)).value;
test("types are suggested from the names", () => {
  const want = { "Enrollment Number": "alphanumeric", "Student Name": "text", "Aadhaar No.": "aadhaar", "WhatsApp Number": "mobile", "E-mail ID": "email", "Date of Birth": "date", "Stipend Amount": "currency", "Attendance %": "percentage", "Marks": "decimal", "Age": "number", "PAN": "custom", "Address": "text", "Sr. No.": "number" };
  for (const [n, t] of Object.entries(want)) assert.equal(C.suggest(n).type, t, n); assert.equal(C.suggest("Sr. No.").serial, true); assert.equal(C.suggest("Zorb").by, ""); assert.equal(C.suggest("Zorb", "0.00%").type, "percentage");
});
test("Aadhaar: digits only, exactly 12, text with its leading zeros, optional check digit", () => {
  const t = { type: "aadhaar" }; assert.strictEqual(val("0123 4567 8901", t), "012345678901"); assert.deepEqual(kinds("0123 4567 8901", t), []); for (const v of ["12345", "1234567890123", "12345678901a"]) assert.deepEqual(kinds(v, t), ["aadhaar"], v); assert.equal(val("12345678901a", t), "12345678901a");
  assert.deepEqual(kinds("234123412346", { ...t, verhoeff: true }), []); assert.deepEqual(kinds("234123412347", { ...t, verhoeff: true }), ["aadhaar"]); assert.deepEqual(kinds("234123412347", t), []);
});
test("dates, mobiles, numbers, percentages and custom formats", () => {
  assert.equal(C.plain(val("5/3/2001", { type: "date" })), "05/03/2001"); for (const v of ["31/02/2001", "soon"]) assert.deepEqual(kinds(v, { type: "date" }), ["date"], v); assert.deepEqual(kinds("12345", { type: "mobile" }), ["mobile"]); assert.equal(val("+91 98765 43210", { type: "mobile" }), "9876543210");
  assert.equal(val("1,00,000", { type: "currency" }), 100000); assert.deepEqual(kinds("1.5", { type: "number" }), ["invalid"]); assert.deepEqual(kinds("1.5", { type: "decimal" }), []); assert.equal(val("85%", { type: "percentage" }), 0.85); assert.deepEqual(kinds("AB12", { type: "custom", mask: "@@##" }), []); assert.deepEqual(kinds("A112", { type: "custom", mask: "@@##" }), ["invalid"]); assert.deepEqual(kinds("a@b", { type: "email" }), ["invalid"]);
});
test("mandatory, default, spaces, case, length and own validation", () => {
  assert.deepEqual(kinds("  ", { required: true }), ["missing"]); assert.equal(val("", { required: true, default: "NA" }), "NA"); assert.deepEqual(kinds("", { required: true, default: "NA" }), []); assert.equal(val("  asha   rao ", { case: "title" }), "Asha Rao"); assert.equal(C.check("  a  b ", col({ spaces: true }), { spaces: false }).value, "  a  b ");
  assert.deepEqual(kinds("abc", { min: 4 }), ["invalid"]); assert.deepEqual(kinds("abc", { test: { op: "starts", value: "AB" } }).length, kinds("abc", { test: { op: "starts", value: "ab" } }).length); assert.deepEqual(kinds("c", { test: { op: "oneof", value: "a, b" } }), ["invalid"]);
  for (const bad of [{ type: "x" }, { min: 5, max: 2 }, { type: "custom" }, { type: "date", default: "never" }, { test: { op: "eval", value: "1" } }]) assert.throws(() => col(bad), { code: "INPUT" });
});
test("no issue message repeats an Aadhaar number", () => { for (const v of ["12345678901x", "9999 8888 777"]) assert.ok(!C.check(v, col({ type: "aadhaar" })).issues[0].message.includes(v)); });
test("local AI: only unknown names are asked, only known answers are used", async () => {
  const columns = ["Student Name", "Zorb", "Flim", "Quux"].map((n) => C.suggest(n)); let asked; const ai = { ask: async (r) => ((asked = JSON.parse(r.user)), { columns: [{ id: "c0", type: "date" }, { id: "c0", type: "text" }, { id: "c1", type: "script" }, { id: "c9", type: "text" }] }) };
  assert.deepEqual(await A.propose({ ai, columns }), { Zorb: "date" }); assert.deepEqual(asked.columns.map((c) => c.name), ["Zorb", "Flim", "Quux"]); assert.deepEqual(A.validate(null, []), {}); assert.deepEqual(await A.propose({ ai: { ask: () => assert.fail() }, columns: columns.slice(0, 1) }), {});
});
test("a date format with slashes shows slashes on every PC, whatever the date separator of Windows is", () => {
  const of = (date) => C.formatOf(C.clean({ name: "DOB", type: "date", date })); assert.equal(of("DD/MM/YYYY"), "dd\\/mm\\/yyyy"); assert.equal(of("MM/DD/YYYY"), "mm\\/dd\\/yyyy"); assert.equal(of("DD-MM-YYYY"), "dd-mm-yyyy");
  for (const [f, want] of [["dd/mm/yyyy", "DD/MM/YYYY"], ["dd\\/mm\\/yyyy", "DD/MM/YYYY"], ["mm\\/dd\\/yyyy", "MM/DD/YYYY"], ["mm/dd/yyyy", "MM/DD/YYYY"]]) assert.equal(C.suggest("DOB", f).date, want, f);
});
