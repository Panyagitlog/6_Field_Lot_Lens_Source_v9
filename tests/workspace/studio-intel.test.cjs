"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { PDFDocument } = require("pdf-lib"), sharp = require("sharp");
const { temp, photo, letter, tool, job } = require("./helpers.cjs");
const E = require("../../electron/workspace/engines.cjs"), C = require("../../electron/workspace/classify.cjs");
const put = (d, n, b) => { const f = path.join(d, n); fs.writeFileSync(f, b); return f; };
const text = async (f) => (await E.pdfText(fs.readFileSync(f))).pages;
const one = async (id, files, p) => { const r = await tool(id, [files].flat(), p, temp("out")); assert.equal(r.outputs.length, 1, id); return Object.assign(r, { f: r.outputs[0] }); };
const page = (async () => { const v = await E.openPdf(await letter({ extra: Array.from({ length: 10 }, (_, i) => "Sample training record line number " + (i + 1)) })); const r = await E.renderPage(v, 1, { scale: 200 / 72 }); const b = r.canvas.toBuffer("image/png"); await v.destroy(); return b; })();
const scan = async (list) => { const d = await PDFDocument.create(); for (const b of list) { const i = await d.embedPng(b); d.addPage([(i.width * 72) / 200, (i.height * 72) / 200]).drawImage(i, { x: 0, y: 0, width: (i.width * 72) / 200, height: (i.height * 72) / 200 }); } return Buffer.from(await d.save()); };

test("OCR adds a searchable layer aligned with the scan, and skips pages with text", async () => {
  const f = put(temp(), "scan.pdf", await scan([await page])), o = await one("ocr", f, { langs: "eng" }), v = await E.openPdf(fs.readFileSync(o.f));
  const l = (await E.pageLines(await v.getPage(1))).find((x) => /DMCFSJU90001/.test(x.text)); await v.destroy(); assert.ok(l); assert.ok(Math.abs(l.y - (841.89 - 760 + 26)) < 8, "y " + l.y);
  assert.match((await one("ocr", put(temp(), "t.pdf", await letter()), {})).rows[0][2], /already contain text/);
});
test("Hindi and Marathi OCR", async () => {
  const d = await PDFDocument.create(); require("regenerator-runtime/runtime"); d.registerFontkit(require("@pdf-lib/fontkit")); const font = await d.embedFont(fs.readFileSync(path.join(__dirname, "../../electron/payroll/NotoSansDevanagari-Regular.ttf"))); d.addPage([595, 300]).drawText("महाराष्ट्र शासन प्रशिक्षण", { x: 40, y: 180, size: 30, font });
  const v = await E.openPdf(Buffer.from(await d.save())), png = (await E.renderPage(v, 1, { scale: 3 })).canvas.toBuffer("image/png"); await v.destroy();
  const f = put(temp(), "mr.png", png), t = (await text((await one("ocr", f, { langs: "eng+mar" })).f))[0]; assert.match(t, /[\u0900-\u097f]{4,}/, t);
});
test("scan clean-up: upright, straight, no blanks", async () => {
  const p = await page, white = await sharp({ create: { width: 1654, height: 2339, channels: 3, background: "#fff" } }).png().toBuffer();
  const f = put(temp(), "x.pdf", await scan([await sharp(p).rotate(180).png().toBuffer(), white, await sharp(p).rotate(3, { background: "#fff" }).png().toBuffer()]));
  const o = await one("scan-fix", f, {}); assert.match(o.rows[0][2], /1 rotated, 1 straightened, 1 blank removed/); assert.equal((await PDFDocument.load(fs.readFileSync(o.f))).getPageCount(), 2);
  assert.match((await text((await one("ocr", o.f, {})).f)).join(), /DMCFSJU90001[\s\S]*DMCFSJU90001/);
});
test("quality check flags blur and blank", async () => {
  const p = await page, d = temp(), r = await tool("quality", [put(d, "ok.png", p), put(d, "blur.png", await sharp(p).blur(9).png().toBuffer())], {}, temp("out")); assert.deepEqual(r.rows.map((x) => x[2]), ["Clear", "Blurred"]);
});
test("classification is explainable, names copies, never invents an identifier", async () => {
  const d = temp(), f = put(d, "a.pdf", await letter()), n = put(d, "n.pdf", await (async () => { const x = await PDFDocument.create(); x.addPage().drawText("Quarterly notes without any identifying numbers at all"); return x.save(); })());
  const r = await tool("classify", [f, n], { rename: true }, temp("out")); assert.equal(r.rows[0][1], "Enrollment letters"); assert.equal(r.rows[0][3], "DMCFSJU90001"); assert.equal(path.basename(r.outputs[0]), "DMCFSJU90001_ARJUN TEST SAMPLE.pdf"); assert.equal(r.rows[1][1], "Unclassified"); assert.equal(r.rows[1][3], ""); assert.equal(r.outputs.length, 1);
  assert.deepEqual(C.identifiers("Maxess Code: MX-20455 Registration Number: 24JUDC1234 lot no 12 batch: B7").map((i) => i.kind + i.value).sort(), ["batchB7", "lot12", "maxessMX-20455", "registration24JUDC1234"].sort());
});
test("compare finds text and visual changes; identical files report none", async () => {
  const d = temp(), a = put(d, "a.pdf", await letter()), b = put(d, "b.pdf", await letter({ name: "OTHER PERSON" })); const r = await tool("compare", [a, b], {}, temp("out")); assert.ok(r.rows.some((x) => x[1] === "Added" && /OTHER/.test(x[2]))); assert.ok(r.rows.some((x) => /Visual/.test(x[1]))); assert.equal(r.outputs.length, 2);
  const s = await tool("compare", [a, put(d, "c.pdf", fs.readFileSync(a))], {}, temp("out")); assert.equal(s.rows.length, 0); assert.equal(s.outputs.length, 0);
});
test("image tools", async () => {
  const d = temp(), f = put(d, "i.jpg", await (await photo(800, 600)).jpeg().toBuffer()), g = put(d, "g.png", await (await photo(400, 400)).png().toBuffer()), area = [{ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }];
  const meta = async (id, files, p) => sharp((await one(id, files, p)).f).metadata(), dim = (m) => [m.width, m.height, m.format];
  const R = await Promise.all([meta("img-resize", f, { width: 400 }), meta("img-crop", f, { boxes: area }), meta("img-rotate", f, { angle: 90 }), meta("img-convert", f, { format: "webp" }), meta("img-convert", f, { format: "avif" }), meta("img-upscale", g, { factor: "2" }), meta("img-stitch", [f, g], { direction: "vertical", gap: 10 }), meta("img-passport", f, { sheet: "4x6" }), meta("img-watermark", f, { text: "<DMCFS> &" }), meta("img-enhance", f, { denoise: true }), meta("img-scan", f, { mode: "bw" })]);
  assert.deepEqual(R.map(dim), [[400, 300, "jpeg"], [400, 300, "jpeg"], [600, 800, "jpeg"], [800, 600, "webp"], [800, 600, "heif"], [800, 800, "png"], [800, 1410, "png"], [1800, 1200, "jpeg"], [800, 600, "jpeg"], [800, 600, "jpeg"], [800, 600, "png"]]);
  const b = await one("img-blur", g, { style: "black", boxes: area }), px = await sharp(b.f).extract({ left: 200, top: 200, width: 1, height: 1 }).removeAlpha().raw().toBuffer(); assert.deepEqual([...px], [0, 0, 0]);
  const h = await one("img-blur", g, { style: "blur", boxes: area }); const S = require("../../electron/workspace/pdfops.cjs").sharpness, cut = (x) => sharp(x).extract({ left: 110, top: 110, width: 180, height: 180 }).png().toBuffer(); assert.ok((await S(await cut(h.f))) < (await S(await cut(g))) / 20);
});
test("workflow: conditions, failure state, resume", async () => {
  const d = temp(), a = put(d, "a.pdf", await letter({ pages: 3 })), b = put(d, "skip.pdf", await letter()), out = temp("out"), P = require("../../electron/workspace/tools.cjs").params;
  const steps = [{ tool: "rotate", title: "Rotate", params: P("rotate", { angle: "90" }), when: "name", match: "a" }, { tool: "metadata", title: "Clean", params: {} }, { tool: "compress", title: "Compress" }];
  const r = await job({ type: "workflow", files: [a, b], steps, output: out }); assert.equal(r.outputs.length, 2); assert.equal(r.rows.length, 3); assert.equal(r.rows[0][2], 1); assert.equal(r.events.filter((e) => e.checkpoint).length, 3);
  const keep = temp("keep"), bad = [steps[1], { tool: "extract", title: "Extract", params: P("extract", { pages: "9" }) }];
  const err = await job({ type: "workflow", files: [a], steps: bad, output: temp("out"), stage: keep, keep }).catch((e) => e); assert.match(err.message, /Step 2 failed/); assert.equal(err.state.next, 1); assert.equal(err.state.files.length, 1);
});
