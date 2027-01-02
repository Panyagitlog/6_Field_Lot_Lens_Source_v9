// Start the desktop application. Installs packages and builds only when something changed since the last start.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const stop = (text) => { console.error("\n" + text + "\n"); process.exit(1); };
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 14)) stop("Install Node.js 22 LTS (22.14 or later) or 24 LTS. This computer has " + process.version + ".");
const settings = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
for (const k of ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"])
  if (!new RegExp("^\\s*" + k + "\\s*=\\s*\\S", "m").test(settings)) stop("The server address is missing. Put the .env file with " + k + " next to package.json, then start again.");
const npm = (...args) => {
  // npm sets its own path when it starts this script. Otherwise run it through the shell with fixed arguments only.
  const cli = process.env.npm_execpath, r = cli ? spawnSync(process.execPath, [cli, ...args], { stdio: "inherit" }) : spawnSync("npm " + args.join(" "), { stdio: "inherit", shell: true });
  if (r.status !== 0) stop("npm " + args.join(" ") + " did not finish. Read the message above.");
};
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const lock = json("package-lock.json"), pkg = json("package.json");
const stale = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => json("node_modules/" + n + "/package.json")?.version !== lock.packages["node_modules/" + n]?.version);
let electron = "";
try { electron = createRequire(import.meta.url)("electron"); } catch { /* Installed below. */ }
if (stale.length || !electron || !fs.existsSync(electron)) {
  console.log("Installing packages. This happens once after an update.");
  npm("ci", "--no-fund", "--no-audit");
  electron = createRequire(import.meta.url)("electron");
}
const hash = crypto.createHash("sha256"), made = /^public\/(ocr|pdfjs|bulk-mail)(\/|$)/;
const walk = (f) => {
  const st = fs.statSync(f, { throwIfNoEntry: false });
  if (!st || made.test(f) || /(^|\/)node_modules$/.test(f)) return;
  if (st.isDirectory()) for (const n of fs.readdirSync(f).sort()) walk(f + "/" + n);
  else hash.update(f + "|" + st.size + "|" + Math.round(st.mtimeMs) + "\n");
};
for (const f of ["src", "electron", "public", "modules", "web-apps", "scripts", "index.html", "certiscan.html", ".env", "package-lock.json", "vite.config.js", "electron.vite.config.mjs", "tailwind.config.cjs", "postcss.config.cjs"]) walk(f);
const now = hash.digest("hex"), stamp = "dist/.build-stamp";
const built = ["dist/index.html", "dist/bulk-mail/index.html", "dist/features/reports/pdfReport.cjs", "out/main/index.cjs", "out/preload/index.cjs", "out/exam-tracker/index.html"].every((f) => fs.existsSync(f));
if (process.argv.includes("--rebuild") || !built || !fs.existsSync(stamp) || fs.readFileSync(stamp, "utf8") !== now) {
  console.log("Preparing the application. Later starts skip this step.");
  npm("run", "build");
  fs.writeFileSync(stamp, now);
}
if (process.argv.includes("--check")) process.exit(0);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
spawn(electron, ["."], { stdio: "inherit", env }).on("exit", (code) => process.exit(code ?? 0));
