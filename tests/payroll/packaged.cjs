// Run via ELECTRON_RUN_AS_NODE with the packaged Linux executable or Windows Electron runtime.
const { Worker } = require("node:worker_threads"),
  path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const root = path.resolve(process.argv[2]),
  testDir = path.resolve(process.argv[3]);
const dir = fs.mkdtempSync(path.join(testDir, "asar-"));
const worker = new Worker(
  path.join(root, "electron", "payroll", "worker.cjs"),
  { workerData: { database: path.join(dir, "test.sqlite") } },
);
const testfile = process.argv[4] || "Test_100.xlsx";
const zipped = process.argv[5] === "zip";
let rid = 0,
  count = 0,
  last = 0;
const send = (a) => worker.postMessage({ ...a, rid: ++rid });
const t = performance.now();
send({ type: "info" });
worker.on("message", (m) => {
  if (m.progress) {
    if (m.progress.done >= last + 1000) {
      last = m.progress.done;
      console.log(last, "of", m.progress.total);
    }
    return;
  }
  if (m.error) throw Error(m.error);
  switch (m.rid) {
    case 1:
      assert.equal(m.result.fields.length, 45);
      console.log("Worker launched", Math.round(performance.now() - t), "ms");
      send({ type: "inspect", files: [path.join(testDir, testfile)] });
      break;
    case 2:
      send({
        type: "import",
        plans: [{ index: 0, map: m.result[0].sheets[0].mapping }],
      });
      break;
    case 3:
      count = m.result.rows.length;
      assert.equal(m.result.summary.Ready, count);
      assert.equal(m.result.rows[0].net, 2303800);
      console.log("Rows ready", count, Math.round(performance.now() - t), "ms");
      send({
        type: "run",
        mode: zipped ? "zip" : "combined",
        ids: m.result.rows.map((r) => r.id),
        batch: 250,
        dir,
      });
      break;
    case 4:
      assert.equal(m.result.status, "completed");
      assert.equal(m.result.done, count);
      assert.ok(
        fs.statSync(
          path.join(
            m.result.folder,
            zipped ? "Stipend_Payslips.zip" : "All_Stipend.pdf",
          ),
        ).size > 10000,
      );
      console.log(
        zipped ? "ASAR worker ZIP" : "ASAR worker PDF",
        count,
        m.result.elapsed,
        "ms",
        "RSS high water",
        Math.round(process.resourceUsage().maxRSS / 1024),
        "MiB",
      );
      send({ type: "run", mode: "register", ids: [], batch: 250, dir });
      break;
    case 5:
      assert.equal(m.result.status, "completed");
      console.log("ASAR worker register", m.result.elapsed, "ms");
      worker.terminate();
  }
});
