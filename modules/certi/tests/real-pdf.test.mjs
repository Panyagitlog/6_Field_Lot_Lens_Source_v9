// Runs the REAL PDF.js on the reference certificates when they are available:
//   CERTISCAN_SAMPLES=/path/to/folder npm test
// Otherwise these tests are skipped (we never invent expected values).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { analyzeOperatorList } from "../shared/pdfAnalysis.mjs";
import { buildLinesFromItems } from "../shared/text.mjs";

const dir = process.env.CERTISCAN_SAMPLES;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".pdf")) : [];
const require = createRequire(import.meta.url);

test("reference PDFs are detected as scanned (image page + invisible text layer) and yield position-ordered lines", { skip: files.length === 0 && "set CERTISCAN_SAMPLES to a folder with the reference PDFs" }, async () => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const fontDir = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts") + path.sep;
  for (const file of files) {
    const data = new Uint8Array(fs.readFileSync(path.join(dir, file)));
    const pdf = await pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false, standardFontDataUrl: fontDir }).promise;
    const page = await pdf.getPage(1);
    const info = analyzeOperatorList(await page.getOperatorList(), pdfjs.OPS, page.view);
    assert.equal(info.scanned, true, `${file}: scanned`);
    assert.equal(info.visibleTextOps, 0, `${file}: no visible text`);
    assert.ok(info.invisibleTextOps > 10, `${file}: hidden OCR layer present`);
    const lines = buildLinesFromItems((await page.getTextContent()).items).map((l) => l.text);
    const idx = lines.findIndex((l) => /certify/i.test(l));
    assert.ok(idx >= 0 && /REGISTER/i.test(lines[idx + 2] ?? ""), `${file}: name line sits between the anchor and the register line`);
    await pdf.loadingTask.destroy();
  }
});

test("analyzeOperatorList: visible text over a background image is NOT scanned (born-digital)", () => {
  const OPS = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, showText: 5, setTextRenderingMode: 6 };
  const fnArray = [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore, OPS.setTextRenderingMode, OPS.showText];
  const argsArray = [null, [600, 0, 0, 800, 0, 0], ["img"], null, [0], ["x"]];
  const info = analyzeOperatorList({ fnArray, argsArray }, OPS, [0, 0, 600, 800]);
  assert.equal(info.imageCoverage, 1);
  assert.equal(info.scanned, false);
  // same, but invisible text => scanned
  argsArray[4] = [3];
  assert.equal(analyzeOperatorList({ fnArray, argsArray }, OPS, [0, 0, 600, 800]).scanned, true);
});
