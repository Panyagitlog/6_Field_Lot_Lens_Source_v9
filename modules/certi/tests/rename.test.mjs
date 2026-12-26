import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeRenames, planRenames } from "../electron/lib/renamePlanner.mjs";
import { sanitizeFileName } from "../electron/lib/pathGuard.mjs";
import { field, record } from "./helpers.mjs";

const PDF = Buffer.from("%PDF-1.4\n%fake body for tests\n");

async function setup(files) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "certiscan-rn-"));
  const input = path.join(base, "in");
  const output = path.join(base, "out");
  await fs.mkdir(input);
  await fs.mkdir(output);
  for (const f of files) {
    await fs.mkdir(path.dirname(path.join(input, f)), { recursive: true });
    await fs.writeFile(path.join(input, f), PDF);
  }
  return { input, output };
}
const rec = (id, register, name = "KIRAN PARDESHI") => {
  const r = record({ id, originalName: path.basename(id) });
  r.fields.registerNumber = field(register);
  r.fields.studentName = field(name);
  return r;
};

test("dry-run plans copies named by register number and preserves nested folders", async () => {
  const { input, output } = await setup(["a/KIRAN_PARDESHI.pdf", "a/b/KIRAN_PARDESHI.pdf"]);
  const plan = await planRenames({
    records: [rec("a/KIRAN_PARDESHI.pdf", "24JCSV124802"), rec("a/b/KIRAN_PARDESHI.pdf", "24JCSV124803")],
    inputRoot: input, outputRoot: output,
  });
  assert.equal(plan.copyCount, 2);
  assert.deepEqual(plan.items.map((i) => i.targetRelative), [path.join("a", "24JCSV124802.pdf"), path.join("a", "b", "24JCSV124803.pdf")]);
  assert.deepEqual(await fs.readdir(output), [], "dry-run writes nothing");
});

test("unverified / placeholder records are never renamed", async () => {
  const { input, output } = await setup(["x.pdf", "y.pdf", "z.pdf"]);
  const unverified = rec("x.pdf", "25JCSV000000");
  const missing = rec("y.pdf", "");
  const pending = record({ id: "z.pdf", processed: false });
  const plan = await planRenames({ records: [unverified, missing, pending], inputRoot: input, outputRoot: output });
  assert.equal(plan.copyCount, 0);
  assert.ok(plan.items.every((i) => i.action === "SKIP" && i.reason));
});

test("duplicate register numbers: neither is copied (batch validation flags both)", async () => {
  const { input, output } = await setup(["a/P.pdf", "b/Q.pdf"]);
  const plan = await planRenames({ records: [rec("a/P.pdf", "24JCSV124802"), rec("b/Q.pdf", "24JCSV124802", "OTHER NAME")], inputRoot: input, outputRoot: output });
  assert.equal(plan.copyCount, 0);
});

test("filename collision inside one folder is detected before writing", async () => {
  // Same folder, two records whose targets coincide (case-insensitive) but that
  // slipped past duplicate validation: collision guard must still stop both.
  const { input, output } = await setup(["a/P.pdf", "a/Q.pdf"]);
  const a = rec("a/P.pdf", "24JCSV124802");
  const b = rec("a/Q.pdf", "24jcsv124802".toUpperCase(), "OTHER NAME");
  b.fields.registerNumber.value = "24JCSV124802";
  const plan = await planRenames({ records: [a, b], inputRoot: input, outputRoot: output, exists: async () => false });
  assert.equal(plan.copyCount, 0);
});

test("existing destination file is never overwritten", async () => {
  const { input, output } = await setup(["a/P.pdf"]);
  await fs.mkdir(path.join(output, "a"));
  await fs.writeFile(path.join(output, "a", "24JCSV124802.pdf"), "ORIGINAL CONTENT");
  const res = await executeRenames({ records: [rec("a/P.pdf", "24JCSV124802")], inputRoot: input, outputRoot: output });
  assert.equal(res.copied, 0);
  assert.equal(res.skipped, 1);
  assert.equal(await fs.readFile(path.join(output, "a", "24JCSV124802.pdf"), "utf8"), "ORIGINAL CONTENT");
});

test("execute: copies, verifies, leaves originals intact and writes a mapping report", async () => {
  const { input, output } = await setup(["a/P.pdf", "a/R.pdf"]);
  const res = await executeRenames({ records: [rec("a/P.pdf", "24JCSV124802"), rec("a/R.pdf", "24JCSV124803", "ANOTHER PERSON")], inputRoot: input, outputRoot: output, now: new Date(2026, 9, 24, 10, 0, 0) });
  assert.equal(res.copied, 2);
  assert.equal(res.failed, 0);
  assert.deepEqual((await fs.readFile(path.join(output, "a", "24JCSV124802.pdf"))), PDF);
  assert.deepEqual((await fs.readFile(path.join(input, "a", "P.pdf"))), PDF, "source untouched");
  assert.equal((await fs.readdir(path.join(input, "a"))).length, 2, "no source files removed or added");
  assert.match(path.basename(res.reportPath), /^rename_mapping_20261024-100000\.csv$/);
  const csv = await fs.readFile(res.reportPath, "utf8");
  assert.match(csv, /COPIED,a[\\/]P\.pdf/);
  assert.match(csv, /24JCSV124803/);
});

test("a missing/vanished source is reported as FAILED, batch continues", async () => {
  const { input, output } = await setup(["a/R.pdf"]);
  const gone = rec("a/GONE.pdf", "24JCSV124802");
  gone.reviewed = true; // name differs from file name; operator confirmed
  const res = await executeRenames({ records: [gone, rec("a/R.pdf", "24JCSV124803", "ANOTHER PERSON")], inputRoot: input, outputRoot: output });
  assert.equal(res.failed, 1);
  assert.equal(res.copied, 1);
});

test("a target inside the input folder is refused", async () => {
  const { input } = await setup(["a/P.pdf"]);
  const plan = await planRenames({ records: [rec("a/P.pdf", "24JCSV124802")], inputRoot: input, outputRoot: input });
  assert.equal(plan.copyCount, 0);
});

test("sanitizeFileName: Windows-invalid characters, reserved names, trailing dots", () => {
  assert.equal(sanitizeFileName('a<b>:c"d/e\\f|g?h*i'), "a_b__c_d_e_f_g_h_i");
  assert.equal(sanitizeFileName("CON"), "_CON");
  assert.equal(sanitizeFileName("name. "), "name");
  assert.equal(sanitizeFileName(""), "_");
  assert.equal(sanitizeFileName("x".repeat(300)).length, 120);
});

test("top-level files are copied into a folder named after the input folder", async () => {
  const { input, output } = await setup(["Image_001_pages_0001-0002.pdf"]);
  const r = rec("Image_001_pages_0001-0002.pdf", "25JCSV104886");
  const plan = await planRenames({ records: [r], inputRoot: input, outputRoot: output });
  assert.equal(plan.items[0].targetRelative, path.join(path.basename(input), "25JCSV104886.pdf"));
});
