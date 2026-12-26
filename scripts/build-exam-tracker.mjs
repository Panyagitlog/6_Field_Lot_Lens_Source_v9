// Builds DMCFS Exam Tracker (modules/exam-tracker): its screens into out/exam-tracker, and its strong reading model
// beside the fast one, so the installed application reads screenshots offline without development packages.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = path.join(root, "modules", "exam-tracker");
const model = path.join(root, "node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int", "eng.traineddata.gz");
const target = path.join(mod, "core", "lang", "eng-best.traineddata.gz");
if (!fs.existsSync(model)) throw new Error("Missing " + model + ". Run npm install first.");
if (!fs.existsSync(target) || fs.statSync(target).size !== fs.statSync(model).size) fs.copyFileSync(model, target);
await build({ configFile: path.join(mod, "vite.config.mjs"), logLevel: "warn" });
if (!fs.existsSync(path.join(root, "out", "exam-tracker", "index.html"))) throw new Error("Exam Tracker build produced no index.html.");
console.log("Exam Tracker built into out/exam-tracker");
