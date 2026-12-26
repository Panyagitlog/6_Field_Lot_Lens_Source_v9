// Load every native library from an installed or unpacked application, with that application's own runtime.
// Usage: node scripts/check-packaged.cjs <application executable>
const path = require("node:path"), { spawnSync } = require("node:child_process");
if (!process.env.ELECTRON_RUN_AS_NODE) {
  const exe = path.resolve(process.argv[2] || "");
  const r = spawnSync(exe, [__filename, path.join(path.dirname(exe), "resources", "app.asar")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 180000 });
  process.stdout.write((r.stdout || "") + (r.stderr || ""));
  if (r.error) console.error(r.error.message);
  process.exit(r.status === 0 ? 0 : 1);
}
const assert = require("node:assert/strict"), load = require("node:module").createRequire(path.join(process.argv[2], "package.json"));
const checks = {
  async sharp() {
    const b = await load("sharp")({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toBuffer();
    assert.equal(b.subarray(1, 4).toString(), "PNG");
  },
  async canvas() {
    const c = load("@napi-rs/canvas").createCanvas(8, 8);
    c.getContext("2d").fillRect(0, 0, 8, 8);
    assert.ok(c.toBuffer("image/png").length > 50);
  },
  async duckdb() {
    const db = await load("@duckdb/node-api").DuckDBInstance.create(":memory:"), c = await db.connect();
    assert.equal((await c.runAndReadAll("select 6 * 7 as n")).getRows()[0][0], 42);
  },
  async "sherpa-onnx"() { assert.equal(typeof load("sherpa-onnx-node").OfflineRecognizer, "function"); },
  async koffi() { assert.equal(load("koffi").sizeof("void *"), 8); },
  async "node:sqlite"() {
    const db = new (require("node:sqlite").DatabaseSync)(":memory:");
    assert.equal(db.prepare("select 1 as n").get().n, 1);
  },
};
(async () => {
  let bad = 0;
  for (const [name, run] of Object.entries(checks))
    try { await run(); console.log("ok   " + name); }
    catch (e) { bad++; console.log("FAIL " + name + ": " + e.message.split("\n")[0]); }
  process.exit(bad ? 1 : 0);
})();
