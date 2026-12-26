// npm run bench:cpp -- /path/to/8.1.0   (or omit for local compatibility mode)
// This benchmark only generates synthetic examples. It needs no account or network.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir, cpus } from "node:os";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const here = fileURLToPath(new URL("../", import.meta.url));
const hash = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const ms = () => performance.now();
const round = (n) => Math.round(n * 10) / 10;

async function run(root, folder, n, tag) {
  const { readBook, mapBook, writeBook } = require(
    join(root, "electron/payroll/excel.cjs"),
  );
  const { sample, validate, summary } = require(
    join(root, "electron/payroll/rules.cjs"),
  );
  if (tag === "generate") {
    await writeBook(
      join(folder, n + ".xlsx"),
      Array.from({ length: n }, (_, i) => sample(i)),
      "input",
    );
    return;
  }
  const f = join(folder, n + ".xlsx"),
    out = join(folder, tag + "-register.xlsx");
  let path = "old";
  const t = ms();
  const book = await readBook(f, (x) => (path = x));
  const read = ms();
  const records = validate(mapBook(book, 0, book.sheets[0].mapping));
  const validated = ms();
  assert.equal(records.length, n);
  assert.equal(summary(records).Ready, n);
  assert.equal(records[0].code, "000001");
  assert.equal(records[0].net, 2303800);
  await writeBook(out, records);
  const written = ms();
  const peak = Math.ceil(process.resourceUsage().maxRSS / 1024);
  const decoded = await readBook(out);
  const register = decoded.sheets[0].rows;
  assert.equal(register.length, n);
  const digest = hash([summary(records), register, book.sheets[0].rows]);
  console.log(
    JSON.stringify({
      path,
      read: round(read - t),
      readValidate: round(validated - t),
      write: round(written - validated),
      peak,
      digest,
    }),
  );
}

function median(values) {
  const a = [...values].sort((a, b) => a - b);
  return a[Math.floor(a.length / 2)];
}
async function bench() {
  const folder = await mkdtemp(join(tmpdir(), "lotlens-speed-"));
  const ref = process.argv[2] ? resolve(process.argv[2]) : here;
  const count = Number(process.env.LL_BENCH_TRIALS || 3);
  const trial = (tag, n) =>
    execFileSync(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        "--trial",
        tag === "fast" ? here : ref,
        folder,
        String(n),
        tag,
      ],
      {
        env: { ...process.env, LOTLENS_COMPAT: tag === "fast" ? "0" : "1" },
        encoding: "utf8",
        timeout: 180000,
      },
    );
  try {
    console.log(
      "CPU",
      cpus()[0].model,
      "Node",
      process.version,
      "Trials",
      count,
      "Reference",
      ref === here ? "compatibility" : "external source",
    );
    for (const n of [1, 100, 1000, 10000]) {
      trial("generate", n);
      let digest;
      const results = { old: [], fast: [] };
      for (let i = 0; i < count; i++)
        for (const tag of i % 2 ? ["fast", "old"] : ["old", "fast"]) {
          const v = JSON.parse(trial(tag, n));
          if (tag === "fast") assert.equal(v.path, "cpp");
          digest ??= v.digest;
          if (v.digest !== digest)
            throw Error("Data or totals differ at " + n + " rows.");
          results[tag].push(v);
        }
      const row = { n };
      for (const [tag, values] of Object.entries(results)) {
        row[tag] = Object.fromEntries(
          ["read", "readValidate", "write", "peak"].map((k) => [
            k,
            median(values.map((t) => t[k])),
          ]),
        );
      }
      console.log(JSON.stringify(row));
    }
    const engine = require(join(here, "electron/ojt/engine.cjs"));
    const fast = require(join(here, "electron/ojt/verify.cjs"));
    const old = require(join(ref, "electron/ojt/verify.cjs"));
    if (!(await fast.diagnose()).ready) {
      console.log("OJT skipped, missing local OCR tools.");
      return;
    }
    const times = { old: [], fast: [] };
    const total = 10;
    for (let i = 0; i < total; i++) {
      const values = [
        "Aarav Patil",
        "B.Voc. Manufacturing Technology",
        "DMCFSJU" + (90001 + i),
        "Production - Trainee",
        "01/06/2026 to 30/11/2026",
        "0000000000\nstudent1@example.com\nSample Colony, Pune, Maharashtra",
        i % 3
          ? "Demo Manufacturing Pvt. Ltd.\nSample Industrial Area, Pune"
          : "",
        i % 4 ? "Demo Supervisor" : "",
      ];
      const file = join(folder, "ojt.pdf");
      await writeFile(file, await engine.render(values));
      if (i === 5) values[1] = "Different course";
      let expected;
      for (const tag of i % 2 ? ["fast", "old"] : ["old", "fast"]) {
        const start = ms(),
          result = await (tag === "fast" ? fast : old).verify(file, values, 0, {
            ...process.env,
            LOTLENS_COMPAT: tag === "fast" ? "0" : "1",
          });
        times[tag].push(ms() - start);
        const comparable = result.map((x) => [
          x.index,
          x.status,
          x.embedded,
          x.ocr,
          x.ocrPass,
        ]);
        expected ??= comparable;
        assert.deepEqual(comparable, expected);
      }
    }
    console.log(
      JSON.stringify({
        forms: total,
        oldMs: round(times.old.reduce((a, b) => a + b)),
        fastMs: round(times.fast.reduce((a, b) => a + b)),
        oldMedian: round(median(times.old)),
        fastMedian: round(median(times.fast)),
      }),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
if (process.argv[2] === "--trial")
  await run(
    process.argv[3],
    process.argv[4],
    Number(process.argv[5]),
    process.argv[6],
  );
else await bench();
