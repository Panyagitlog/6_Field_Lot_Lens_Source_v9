const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
const { Worker } = require("node:worker_threads");
const { validate: validateRequest } = require("../../electron/payroll/register.cjs");
const { sample } = require("../../electron/payroll/rules.cjs");
const {
  writeBook,
  readBook,
  mapBook,
} = require("../../electron/payroll/excel.cjs");
test("worker roundtrip, mapping, masking, validation, ZIP, grouped export, pause and recovery", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "payroll-"));
  const input = path.join(dir, "A.xlsx"),
    csv = path.join(dir, "B.csv");
  await writeBook(
    input,
    [
      { ...sample(0), pan: "ABCDE1234X", aadhaar: "001234567890" },
      sample(1),
      sample(2),
    ],
    "input",
  );
  await fs.writeFile(csv, "Code,Name,Stipend\n00009,Sample,3.34\n");
  const w = new Worker(path.resolve("electron/payroll/worker.cjs"), {
    workerData: { database: path.join(dir, "test.db") },
  });
  t.after(async () => {
    await w.terminate();
    await fs.rm(dir, { recursive: true, force: true });
  });
  let rid = 0,
    progress,
    printed = 0;
  function call(type, args = {}) {
    const message = { type, rid: ++rid, ...args };
    return new Promise((resolve, reject) => {
      const listen = (m) => {
        if (m.progress) return progress?.(m.progress);
        if (m.pages) {
          printed += m.pages.length;
          w.postMessage({ type: "printed", ok: true });
          return;
        }
        if (message.rid === m.rid) {
          w.off("message", listen);
          m.error ? reject(Error(m.error)) : resolve(m.result);
        }
      };
      w.on("message", listen);
      w.postMessage(message);
    });
  }
  const schema = Object.fromEntries((await call("info")).fields);
  const books = await call("inspect", { files: [input, csv] });
  assert.equal(books[0].sheets[0].name, "Payslip Data");
  const plans = books.map((b) => ({ index: 0, map: b.sheets[0].mapping }));
  const request = { type: "import", plans };
  const stale = { ...schema };
  delete stale.net;
  assert.throws(() => validateRequest(request, stale), /Unsupported payroll field/);
  assert.throws(() => validateRequest({ type: "import", plans: [{ index: 0, map: { bogus: 0 } }] }, schema), /Unsupported payroll field/);
  const result = await call("import", validateRequest(request, schema));
  assert.equal(result.summary.total, 4);
  assert.equal(result.summary.Ready, 3);
  assert.ok(!JSON.stringify(result).includes("001234567890"));
  assert.equal((await call("detail", { id: 0 })).aadhaar, "•••• 7890");
  assert.match(await call("preview", { id: 0 }), /^data:image/);
  assert.equal(
    (await call("edit", validateRequest({ type: "edit", id: 3, patch: sample(3) }, schema))).summary.Ready,
    4,
  );
  const ids = [0, 1, 2, 3];
  for (const mode of [
    "combined",
    "individual",
    "company",
    "site",
    "zip",
    "register",
    "print",
    "template",
  ]) {
    const x = await call("run", { mode, ids, dir, batch: 2 });
    assert.equal(x.status, "completed", mode);
    if (mode === "print") {
      assert.equal(printed, 4);
      continue;
    }
    const files = await fs.readdir(x.folder);
    assert.ok(!files.some((f) => f.endsWith(".part")));
    if (mode === "combined")
      assert.equal(
        (
          await require("pdf-lib").PDFDocument.load(
            await fs.readFile(
              path.join(
                x.folder,
                files.find((n) => n.endsWith(".pdf")),
              ),
            ),
          )
        ).getPageCount(),
        4,
      );
    if (mode === "individual")
      assert.equal(files.filter((n) => n.endsWith(".pdf")).length, 4);
    if (mode === "template") {
      const b = await readBook(path.join(x.folder, "Stipend_template.xlsx"));
      const sheet = b.sheets[0];
      assert.deepEqual(["payable", "earned", "deductions", "net"].map(k => sheet.mapping[k]), [2, 3, 4, 5]);
      const examples = mapBook(b, 0, sheet.mapping);
      assert.equal(examples.length, 3);
      assert.ok(examples.every(r => r.code.startsWith("DEMO-")));
      assert.equal(examples[0].net, "23038");
    }
    if (mode === "register") {
      const b = await readBook(path.join(x.folder, "Stipend_register.xlsx"));
      assert.equal(mapBook(b, 0, b.sheets[0].mapping).length, 4);
    }
    if (mode === "zip") {
      const zip = await require("jszip").loadAsync(
        await fs.readFile(path.join(x.folder, "Stipend_Payslips.zip")),
      );
      assert.equal(Object.keys(zip.files).length, 4);
    }
  }
  progress = () => {
    w.postMessage({ type: "control", action: "pause" });
    setTimeout(() => w.postMessage({ type: "control", action: "cancel" }), 50);
  };
  const x = await call("run", { mode: "individual", ids, dir, batch: 2 });
  assert.equal(x.status, "cancelled");
  assert.deepEqual((await call("recover", { job: x.id })).ids, x.retry);
});
