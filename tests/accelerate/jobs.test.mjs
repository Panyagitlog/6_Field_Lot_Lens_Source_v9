import test from "node:test";
import assert from "node:assert/strict";
import Excel from "exceljs";
import { readFile } from "node:fs/promises";
import XLSX from "xlsx";
import jobs from "../../electron/services/sheet-job.cjs";
test(
  "Independent sheet jobs for master, OJT, extraction and CertiScan",
  { timeout: 45000 },
  async () => {
    const x = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      x,
      XLSX.utils.aoa_to_sheet([
        ["Enrollment Number", "Student Name", "Aadhaar Number"],
        ["00007", "Test Student", ""],
      ]),
      "Input",
    );
    const bytes = XLSX.write(x, { bookType: "xlsx", type: "buffer" });
    const task = jobs.run("master", { name: "input.xlsx", bytes });
    assert.ok(jobs.busy());
    await assert.rejects(jobs.run("master", {}), /Wait/);
    assert.equal((await task).records[0].values.enrolmentNumber, "00007");
    assert.equal(jobs.busy(), false);
    assert.ok(
      (await jobs.run("ojt", { file: "OJT_Studio_Test_Input.xlsx" })).rows
        .length,
    );
    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      await jobs.run("extraction", [{ name: "Demo.pdf", state: "done" }]),
    );
    assert.equal(wb.worksheets[0].getCell("A2").value, "Demo.pdf");
    await wb.xlsx.load(
      (await jobs.run("certi", { records: [], meta: {} })).bytes,
    );
    assert.equal(wb.worksheets[0].name, "Summary");
    assert.equal(
      (await jobs.run("certi-clean", { records: [], meta: {} })).included,
      0,
    );
    await assert.rejects(jobs.run("unknown", {}), /Unknown/);
    assert.equal(jobs.busy(), false);
  },
);
test("Stopping a spreadsheet job releases the worker", async () => {
  const bytes = await readFile("OJT_Studio_Test_Input.xlsx");
  const task = jobs.run("master", { bytes, name: "demo.xlsx" });
  jobs.stop();
  await assert.rejects(task);
  assert.equal(jobs.busy(), false);
});
