// Master Sync Studio benchmark: synthetic company workbooks, one full sync and one incremental change per size.
// Each size runs in its own process so the peak memory belongs to that run. Writes docs/sync/BENCHMARKS.md.
// Usage: node scripts/bench-sync.mjs            (all sizes)
//        node scripts/bench-sync.mjs 10x100     (one size: files x rows per sheet)
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), SIZES = ["10x100", "50x250", "100x500"];
async function one(size) {
  const [files, rows] = size.split("x").map(Number), X = require("xlsx"), F = require(path.join(root, "tests/sync/fixtures.cjs")), T = require(path.join(root, "electron/workspace/sync/template.cjs"));
  const { openStore } = require(path.join(root, "electron/workspace/sync/store.cjs")), { createPipeline } = require(path.join(root, "electron/workspace/sync/pipeline.cjs"));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-bench-")), src = path.join(d, "src"), out = path.join(d, "out"); fs.mkdirSync(out, { recursive: true });
  const t0 = Date.now(), set = F.makeSet(src, files, rows), made = Date.now() - t0;
  const p = Object.assign(T.sdAsd("Bench"), { sources: [{ path: src, recursive: true }], destination: path.join(out, "Combined_Master.xlsx") });
  const store = await openStore(path.join(d, "db", "sync.duckdb")), pipe = createPipeline({ project: p, store, settle: 1000 });
  const a = Date.now(), full = await pipe.look(), fullMs = Date.now() - a, raw = (await store.one("select count(*) n from raw")).n, master = (await store.one("select count(*) n from master")).n;
  const f = set.files[0].file, wb = X.readFile(f, { cellNF: true }); wb.Sheets[wb.SheetNames[0]].B10 = { t: "s", v: "Bench Changed" }; X.writeFile(wb, f); const t = new Date(Date.now() + 2000); fs.utimesSync(f, t, t);
  const b = Date.now(), inc = await pipe.look(), incMs = Date.now() - b;
  await store.close(); fs.rmSync(d, { recursive: true, force: true });
  return { size, files, rows, made, raw, master, fullMs, incMs, incChanged: inc.changed, published: full.published?.version || 0, rss: Math.round(process.resourceUsage().maxRSS / 1024) };
}
if (process.argv[2]) { console.log(JSON.stringify(await one(process.argv[2]))); process.exit(0); }
const results = [];
for (const s of SIZES) { process.stderr.write("Running " + s + " …\n"); results.push(JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), s], { cwd: root, encoding: "utf8", maxBuffer: 1e7 }).trim().split("\n").pop())); }
const cpu = os.cpus()[0]?.model.trim() || "unknown", ram = (os.totalmem() / 2 ** 30).toFixed(1) + " GB", fmt = (n) => n.toLocaleString("en-US");
const head = "| Workbooks | Rows per sheet | Source rows read | Master records | Full sync | Rows/s (full) | Incremental (1 file changed) | Records changed | Peak RSS |\n|---:|---:|---:|---:|---:|---:|---:|---:|---:|";
const table = results.map((r) => `| ${r.files} | ${r.rows} | ${fmt(r.raw)} | ${fmt(r.master)} | ${(r.fullMs / 1000).toFixed(1)} s | ${fmt(Math.round(r.raw / (r.fullMs / 1000)))} | ${(r.incMs / 1000).toFixed(1)} s | ${r.incChanged} | ${r.rss} MB |`).join("\n");
console.log(head + "\n" + table);
const md = `# Master Sync Studio — benchmarks

Measured with \`node scripts/bench-sync.mjs\` on ${new Date().toISOString().slice(0, 10)}.

Machine: ${cpu}, ${os.cpus().length} logical processors, ${ram} RAM, ${os.type()} ${os.release()}, Node ${process.version}.

What runs: the real engine in one process (store, watcher scan, pipeline, publisher; the same code the sync worker hosts). Workbooks come from
\`tests/sync/fixtures.cjs\` \`makeSet\` (layouts in turn: split SD/ASD sheets, merged two-row headers, mixed sheet split by program, Sheet1 only,
legacy .xls; about one row in six carries a deliberate error, and some students repeat across files). "Full sync" is the first look: listing,
fingerprinting, reading, classifying, mapping, validating, storing in DuckDB, recalculating the master and publishing Combined_Master.xlsx
(written, read back and verified, renamed, backed up). "Incremental" changes one cell in one workbook and runs the next look. Both include
the 1 second stability wait (size and time must not change across two checks). Peak RSS is the whole process.

${head}
${table}

Not measured: more than 100 workbooks or more than 500 rows per sheet (about 100,000 source rows), NAS shares (all files were on the local
SSD; a network share adds listing and reading time), and the separate worker process overhead (one IPC message per call).
`;
fs.writeFileSync(path.join(root, "docs/sync/BENCHMARKS.md"), md); console.log("Written docs/sync/BENCHMARKS.md");
