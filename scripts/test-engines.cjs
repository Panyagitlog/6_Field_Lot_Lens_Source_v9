// Run the engine tests inside Electron, where native libraries and OCR behave differently from Node.
// Usage: node scripts/test-engines.cjs [packaged executable]. With an executable, the engines inside its app.asar are tested.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { spawn } = require("node:child_process");
const root = path.join(__dirname, ".."), exe = process.argv[2] && path.resolve(process.argv[2]);
let dir = path.join(root, "tests/workspace"), tmp;
if (exe) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-engines-"));
  const asar = path.join(path.dirname(exe), "resources/app.asar").split(path.sep).join("/");
  fs.mkdirSync(path.join(tmp, "tests"));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(tmp, "node_modules"), "junction");
  fs.cpSync(dir, (dir = path.join(tmp, "tests/workspace")), { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    fs.writeFileSync(p, fs.readFileSync(p, "utf8").replaceAll('path.join(__dirname, "../../electron', 'path.join("' + asar + "/electron").replaceAll("../../electron", asar + "/electron"));
  }
}
Promise.all(["compress", "studio-intel", "studio-pages", "studio-secure"].map((name) => new Promise((resolve) => {
  let out = "";
  const p = spawn(exe || require("electron"), [path.join(dir, name + ".test.cjs")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 180000 });
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (out += d));
  p.on("close", (code) => {
    console.log(name + ": " + (out.match(/# pass \d+/)?.[0] || "no summary").slice(2) + ", exit " + code);
    if (code) console.log(out.slice(-6000));
    resolve(code);
  });
}))).then((codes) => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  process.exitCode = codes.some((c) => c !== 0) ? 1 : 0;
});
