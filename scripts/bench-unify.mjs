// Speed of a template project with synthetic data: node scripts/bench-unify.mjs [workbooks] [rows per workbook]
import { createRequire } from "node:module"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const need = createRequire(import.meta.url), X = need("xlsx"), S = (n) => need("../electron/workspace/sync/" + n + ".cjs");
const files = +process.argv[2] || 40, per = +process.argv[3] || 2500, d = fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-bench-unify-")), src = path.join(d, "in"); fs.mkdirSync(src);
const HEAD = ["Sr No", "Enrollment Number", "Student Name", "Company Name", "Aadhaar Number", "Mobile Number", "Date of Birth", "Email ID", "City", "Stipend Amount"], C = S("columns"), T = S("template");
const book = (f, tabs) => { const wb = X.utils.book_new(); for (const [n, r] of tabs) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(r), n); X.writeFile(wb, f); };
const row = (n) => [n, "DMC" + String(n).padStart(7, "0"), "Student " + n, "Company " + (n % 90), String(200000000000 + n), n % 97 ? "98" + String(10000000 + n) : "12", "05/03/2001", "s" + n + "@x.in", n % 53 ? "Mumbai" : "", 12000 + (n % 9)];
for (let i = 0; i < files; i++) { const l = Array.from({ length: per }, (_, k) => row(i * per + k - (k < 20 && i ? 20 : 0))); book(path.join(src, `b${i}.xlsx`), [["SD", [HEAD, ...l.slice(0, per / 2)]], ["ASD", [HEAD, ...l.slice(per / 2)]]]); }
const tpl = path.join(d, "t.xlsx"); book(tpl, [["Master", [HEAD]]]);
const t = await S("layout").readTemplate(tpl), layout = await S("layout").store(d, t), store = await S("store").openStore(path.join(d, "s.duckdb"));
const project = { ...T.blank("B"), id: "bench", kind: "template", sources: [{ path: src, recursive: true }], destination: path.join(d, "out", "Combined_Master.xlsx"), layout, combos: [], checks: {}, memory: { mappings: {} }, sheets: T.sdAsd("x").sheets.map((s) => ({ name: s.name, match: s.match, key: [], columns: C.suggestAll(t.sheets[s.name].cols).map(C.clean) })) };
fs.mkdirSync(path.dirname(project.destination)); const u = S("unify").createUnifier({ project, store, home: d, settle: 0 }); let peak = 0; const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 100);
const time = async (n, f) => { const a = Date.now(), r = await f(); console.log(n.padEnd(34), ((Date.now() - a) / 1000).toFixed(1) + " s", r.published?.version ? "written" : "unchanged"); };
console.log(`${files} workbooks, ${(files * per).toLocaleString("en-IN")} rows`);
await time("first run", () => u.look()); await time("nothing changed", () => u.look()); book(path.join(src, "b0.xlsx"), [["SD", [HEAD, ...Array.from({ length: per }, (_, k) => row(9e6 + k))]]]); await time("one workbook changed", () => u.look());
console.log("highlighted", JSON.stringify((await u.summary()).summary.rows), "peak memory", Math.round(peak / 1048576) + " MB", "output", Math.round(fs.statSync(project.destination).size / 1048576) + " MB");
clearInterval(timer); await store.close(); fs.rmSync(d, { recursive: true, force: true }); // Its own temporary folder.
