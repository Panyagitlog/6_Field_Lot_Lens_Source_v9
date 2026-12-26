"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { PDFDocument, degrees } = require("pdf-lib"), sharp = require("sharp");
const { temp, photo, letter, tool } = require("./helpers.cjs");
const E = require("../../electron/workspace/engines.cjs"), T = require("../../electron/workspace/tools.cjs");
const { pageList } = require("../../electron/workspace/pdfops.cjs");
const put = (d, n, b) => { const f = path.join(d, n); fs.writeFileSync(f, b); return f; };
const load = (f) => PDFDocument.load(fs.readFileSync(f));
const text = async (f) => (await E.pdfText(fs.readFileSync(f))).pages;
const markers = async (f) => (await text(f)).map((t) => +/Page marker (\d+)/.exec(t)[1]);
const one = async (id, files, p) => { const r = await tool(id, [files].flat(), p, temp("out")); assert.equal(r.outputs.length, 1, id); return Object.assign(r, { f: r.outputs[0] }); };
const src = (async () => put(temp(), "नमुना doc.pdf", await letter({ pages: 5 })))();

test("page ranges reject anything outside the document", () => {
  assert.deepEqual(pageList("1-2, last, 4-3", 5), [1, 2, 5, 4, 3]); assert.deepEqual(pageList("even", 5), [2, 4]);
  for (const bad of ["0", "6", "1-9", "a", "1;2", ","]) assert.throws(() => pageList(bad, 5), { code: "PAGES" });
});
test("extract, delete, arrange, reverse, duplicate keep the right pages in order", async () => {
  const f = await src, b = fs.readFileSync(f);
  const cases = [["extract", { pages: "2-3" }, [2, 3]], ["delete", { pages: "1, last" }, [2, 3, 4]], ["arrange", { pages: "3,1,2" }, [3, 1, 2]], ["reverse", {}, [5, 4, 3, 2, 1]], ["duplicate", { pages: "2", copies: 2 }, [1, 2, 2, 2, 3, 4, 5]], ["organize", { plan: [{ file: 0, page: 4, rotate: 90 }, { file: 0, page: 1 }] }, [4, 1]]];
  const got = await Promise.all(cases.map(([id, p]) => one(id, f, p)));
  for (const [i, [id, , want]] of cases.entries()) assert.deepEqual(await markers(got[i].f), want, id);
  assert.equal((await load(got[5].f)).getPage(0).getRotation().angle, 90);
  assert.ok(fs.readFileSync(f).equals(b), "source unchanged");
});
test("merge, split, insert", async () => {
  const f = await src, d = temp(), g = put(d, "b.pdf", await letter({ pages: 2 }));
  assert.deepEqual(await markers((await one("merge", [f, g], { name: "joined" })).f), [1, 2, 3, 4, 5, 1, 2]);
  assert.deepEqual(await markers((await one("insert", [f, g], { after: 1 })).f), [1, 1, 2, 2, 3, 4, 5]);
  const s = await tool("split", [f], { mode: "every", every: 2 }, temp("out")); assert.equal(s.outputs.length, 3); assert.deepEqual(await markers(s.outputs[2]), [5]);
  const r = await tool("split", [f], { mode: "ranges", ranges: "1; 4-last" }, temp("out")); assert.deepEqual(await markers(r.outputs[1]), [4, 5]);
});
test("rotate, crop and resize; crop explains that content is hidden", async () => {
  const f = await src;
  assert.equal((await load((await one("rotate", f, { pages: "2", angle: "90" })).f)).getPage(1).getRotation().angle, 90);
  const c = await one("crop", f, { pages: "all", left: 20, top: 0, right: 0, bottom: 0 }); assert.ok(Math.abs((await load(c.f)).getPage(0).getCropBox().x - 56.7) < 1); assert.match(c.rows[0][2], /hidden, not removed/);
  const rot = put(temp(), "rot.pdf", await (async () => { const d = await PDFDocument.load(await letter()); d.getPage(0).setRotation(degrees(90)); return d.save(); })());
  const z = await one("resize", rot, { paper: "A5" }); const p = (await load(z.f)).getPage(0); assert.deepEqual([Math.round(p.getWidth()), Math.round(p.getHeight())], [595, 420]); assert.match((await text(z.f))[0], /DMCFSJU90001/);
  // The fitted page must look like the original, not turned or shifted.
  const img = async (x) => { const v = await E.openPdf(fs.readFileSync(x)); const r = await E.renderPage(v, 1, { width: 400 }); const b = await sharp(r.canvas.toBuffer("image/png")).greyscale().resize(400, 280, { fit: "fill" }).raw().toBuffer(); await v.destroy(); return b; };
  const [a, b] = [await img(rot), await img(z.f)]; let diff = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 90) diff++; assert.ok(diff / a.length < 0.02, "layout " + diff / a.length);
});
test("optimise group: repair, flatten, metadata, linearize, inspect", async () => {
  const d = temp(), D = await PDFDocument.load(await letter()); D.setTitle("Secret title"); D.setAuthor("Somebody"); const F = D.getForm(); F.createTextField("city").addToPage(D.getPage(0), { x: 60, y: 300, width: 200, height: 24 }); F.getTextField("city").setText("PUNE");
  const f = put(d, "f.pdf", await D.save({ useObjectStreams: false }));
  const flat = await one("flatten", f, {}); assert.equal((await load(flat.f)).getForm().getFields().length, 0); assert.match((await text(flat.f))[0], /PUNE/);
  const m = await one("metadata", f, {}), raw = fs.readFileSync(m.f); assert.ok(!raw.includes("Secret title")); assert.equal((await PDFDocument.load(raw, { updateMetadata: false })).getAuthor(), undefined);
  assert.ok(fs.readFileSync((await one("linearize", f, {})).f).subarray(0, 300).includes("/Linearized"));
  const broken = put(d, "broken.pdf", (() => { const b = fs.readFileSync(f); return Buffer.from(b.toString("latin1").replace(/startxref\s+\d+/, "startxref\n1"), "latin1"); })());
  const rep = await one("repair", broken, {}); assert.match((await text(rep.f))[0], /ENROLMENT/); assert.match(rep.rows[0][2], /problems rebuilt/);
  const i = await tool("inspect", [f], {}, temp("out")); assert.ok(i.rows.some((r) => r[1] === "Structure" && /No errors/.test(r[2]))); assert.ok(i.rows.some((r) => r[1] === "Title" && r[2] === "Secret title")); assert.equal(i.outputs.length, 0);
});
test("convert: images, text, markdown, json, Excel, PowerPoint, images to PDF", async () => {
  const f = await src, d = temp();
  const im = await tool("pdf-image", [f], { pages: "1-2", format: "png", dpi: 100 }, temp("out")); assert.equal(im.outputs.length, 2); assert.equal((await sharp(im.outputs[0]).metadata()).width, 827);
  assert.match(fs.readFileSync((await one("pdf-text", f, { format: "txt" })).f, "utf8"), /Student Name: ARJUN/); assert.equal(JSON.parse(fs.readFileSync((await one("pdf-text", f, { format: "json" })).f, "utf8")).pages.length, 5); assert.match(fs.readFileSync((await one("pdf-text", f, { format: "md" })).f, "utf8"), /---/);
  const X = require("exceljs"), wb = new X.Workbook(); await wb.xlsx.readFile((await one("pdf-xlsx", f, {})).f); assert.equal(wb.worksheets.length, 5); assert.match(JSON.stringify(wb.worksheets[0].getSheetValues()), /DMCFSJU90001/);
  const z = await require("jszip").loadAsync(fs.readFileSync((await one("pdf-pptx", f, {})).f)); assert.equal(Object.keys(z.files).filter((n) => /slides\/slide\d+\.xml$/.test(n)).length, 5);
  const a = put(d, "a.jpg", await (await photo(400, 300)).jpeg().toBuffer()), b = put(d, "b.webp", await (await photo(300, 400)).webp().toBuffer());
  const c = await load((await one("images-pdf", [a, b], { combine: true, paper: "A4", margin: 5 })).f); assert.equal(c.getPageCount(), 2); assert.ok(c.getPage(0).getWidth() > c.getPage(0).getHeight());
});
test("Office conversions (LibreOffice or Microsoft Office)", { skip: !E.capabilities().soffice }, async () => {
  const d = temp(), f = await src; const X = require("exceljs"), wb = new X.Workbook(); wb.addWorksheet("S").addRow(["Total", 42]); const x = path.join(d, "s.xlsx"); await wb.xlsx.writeFile(x);
  const [p, w] = await Promise.all([one("office-pdf", x, {}), one("pdf-docx", f, {})]);
  assert.match((await text(p.f))[0], /Total.*42/); const z = await require("jszip").loadAsync(fs.readFileSync(w.f)); assert.match(await z.file("word/document.xml").async("string"), /DMCFSJU90001/);
  const back = await one("office-pdf", (await one("pdf-pptx", f, {})).f, {}); assert.equal((await load(back.f)).getPageCount(), 5, "PowerPoint opens");
});
test("bad files and bad options fail clearly without output", async () => {
  const d = temp(), bad = put(d, "bad.pdf", "nope"), out = temp("out");
  await assert.rejects(tool("rotate", [bad], {}, out), /damaged|not a valid/i); assert.deepEqual(fs.readdirSync(out), []);
  assert.throws(() => T.params("rotate", { angle: "45" })); assert.throws(() => T.params("pdf-image", { dpi: 9999 })); assert.throws(() => T.params("nope")); assert.throws(() => T.params("compress"));
  const m = await tool("rotate", [bad, await src], {}, temp("out")); assert.deepEqual(m.rows.map((r) => r[1]), ["Failed", "Completed"]);
});
test("every tool has a handler, and every handler has a tool", () => {
  const ops = { ...require("../../electron/workspace/pdfops.cjs").ops, ...require("../../electron/workspace/imageops.cjs").ops };
  assert.deepEqual(T.TOOLS.filter((t) => !t.app && !t.main).map((t) => t.id).sort(), Object.keys(ops).sort());
});
