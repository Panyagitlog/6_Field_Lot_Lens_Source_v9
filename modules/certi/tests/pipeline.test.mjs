import test from "node:test";
import assert from "node:assert/strict";
import { PipelineError, classifyOpenError, combineOcrPasses, processPdf, runBatch } from "../shared/pipeline.mjs";
import { extractCertificateFields } from "../shared/fieldParser.mjs";
import { validateCertificateRecord } from "../shared/validation.mjs";

const GOOD = ["This is to certify that", "KIRAN PARDESHI", "(REGISTER NUMBER: 24JCSV 124802)", "has successfully completed the requirements for the", "SKILL DIPLOMA IN", "ELECTRONICS MANUFACTURING (LEVEL - 1)", "securing S++ Grade as per the guidelines of the"];
const L = (lines, conf = 90) => lines.map((text) => ({ text, confidence: conf }));
const GARBLED = ["This is to certify tftat", "KIRAN PARDESHI", "(REGISTER NU MBER: 24JC SV I 24AO2l.", "SKILL DIPLOMA IN", "ELECTRONICS IVIANUFACTURING (LEVEL' I )"];

function deps({ embedded = [], scanned = false, ocr = [GOOD, GOOD], pages = 1, extraPages = [], open, read } = {}) {
  const calls = { ocr: 0, closed: 0, psm: [] };
  return {
    calls,
    readPdf: read ?? (async () => new Uint8Array([37, 80, 68, 70, 45, 49])),
    openPdf: open ?? (async () => ({ numPages: pages })),
    closePdf: async () => { calls.closed++; },
    getPageLines: async (_pdf, n) => ({ lines: n === 1 ? L(embedded, null) : L(extraPages, null), scanned: n === 1 && scanned }),
    ocrPage: async (_pdf, _n, { psm }) => {
      calls.psm.push(psm);
      const lines = ocr[calls.ocr++] ?? GOOD;
      return { lines: L(lines), confidence: 85 };
    },
  };
}
const rec = (name = "KIRAN_PARDESHI_24JCSV.pdf") => ({ id: name, originalName: name, relativePath: name });
const asRecord = (patch, name) => ({ ...rec(name), ...patch });

test("born-digital PDF with good embedded text: PDF_TEXT, no OCR", async () => {
  const d = deps({ embedded: GOOD });
  const patch = await processPdf(rec(), d);
  assert.equal(patch.textMethod, "PDF_TEXT");
  assert.equal(d.calls.ocr, 0);
  assert.equal(d.calls.closed, 1);
  assert.equal(patch.fields.studentName.source, "PDF_TEXT");
  assert.equal(validateCertificateRecord(asRecord(patch)).status, "VERIFIED");
});

test("REGRESSION: scanned page ignores its garbled hidden text and always OCRs (2 passes, PSM 6 then 4)", async () => {
  const d = deps({ embedded: GARBLED, scanned: true });
  const patch = await processPdf(rec(), d);
  assert.equal(patch.textMethod, "OCR");
  assert.deepEqual(d.calls.psm, ["6", "4"]);
  assert.equal(patch.fields.registerNumber.value, "24JCSV124802");
  assert.equal(patch.fields.registerNumber.passes, 2);
  assert.equal(patch.diagnostics.scanned, true);
  assert.equal(validateCertificateRecord(asRecord(patch)).status, "VERIFIED");
});

test("even a PLAUSIBLE-looking embedded layer on a scanned page is not trusted", async () => {
  const wrong = GOOD.map((l) => l.replace("124802", "124808")); // plausible but wrong
  const d = deps({ embedded: wrong, scanned: true });
  const patch = await processPdf(rec(), d);
  assert.equal(patch.fields.registerNumber.value, "24JCSV124802");
});

test("OCR passes that disagree make the field ambiguous => review", async () => {
  const other = GOOD.map((l) => l.replace("124802", "124862"));
  const patch = await processPdf(rec(), deps({ scanned: true, ocr: [GOOD, other] }));
  assert.equal(patch.fields.registerNumber.state, "ambiguous");
  assert.match(patch.fields.registerNumber.warnings[0], /disagree/);
  assert.equal(validateCertificateRecord(asRecord(patch)).status, "REVIEW_REQUIRED");
});

test("doubleCheck=false runs one pass (and weaker confidence rule applies)", async () => {
  const d = deps({ scanned: true });
  const patch = await processPdf(rec(), d, { doubleCheck: false });
  assert.deepEqual(d.calls.psm, ["6"]);
  assert.equal(patch.fields.registerNumber.passes, undefined);
});

test("born-digital incomplete embedded text: OCR fills gaps, valid embedded values are kept", async () => {
  const partial = ["This is to certify that", "KIRAN PARDESHI", "SKILL DIPLOMA IN", "ELECTRONICS MANUFACTURING (LEVEL - 1)"]; // register missing
  const d = deps({ embedded: partial });
  const patch = await processPdf(rec(), d);
  assert.equal(patch.textMethod, "PDF_TEXT+OCR");
  assert.equal(patch.fields.studentName.source, "PDF_TEXT");
  assert.equal(patch.fields.registerNumber.source, "OCR");
  assert.deepEqual(d.calls.psm, ["6"]);
});

test("embedded vs OCR disagreement is flagged, not silently resolved", async () => {
  const embedded = GOOD.map((l) => l.replace("PARDESHI", "PARDESHE")).filter((l) => !/REGISTER/.test(l));
  const patch = await processPdf(rec("X.pdf"), deps({ embedded }));
  assert.equal(patch.fields.studentName.state, "ambiguous");
});

test("later pages are inspected only when needed", async () => {
  const page1 = ["CERTIFICATE"];
  const d = deps({ embedded: page1, pages: 2, extraPages: GOOD, ocr: [[]] });
  const patch = await processPdf(rec(), d);
  assert.equal(patch.fields.studentName.value, "KIRAN PARDESHI");
});

test("missing name falls back to the filename, labelled FILENAME and never verified", async () => {
  const noName = GOOD.filter((l) => !/KIRAN|certify/.test(l));
  const patch = await processPdf(rec("KIRAN_PARDESHI_24JCSV.pdf"), deps({ scanned: true, ocr: [noName, noName] }));
  assert.equal(patch.fields.studentName.value, "KIRAN PARDESHI");
  assert.equal(patch.fields.studentName.source, "FILENAME");
  assert.equal(validateCertificateRecord(asRecord(patch)).status, "REVIEW_REQUIRED");
});

test("no usable text anywhere => NO_TEXT error", async () => {
  await assert.rejects(processPdf(rec(), deps({ embedded: [], scanned: true, ocr: [[], []] })), (e) => e.code === "NO_TEXT");
});

test("scanned page + OCR failure => OCR_FAILED (honest failure, not garbage)", async () => {
  const d = deps({ scanned: true, embedded: GARBLED });
  d.ocrPage = async () => { throw new PipelineError("OCR_ASSET_MISSING", "OCR asset missing: English language data (public/ocr/lang/eng.traineddata.gz)", "ocr"); };
  await assert.rejects(processPdf(rec(), d), (e) => e.code === "OCR_ASSET_MISSING" && /eng\.traineddata/.test(e.message));
  assert.equal(d.calls.closed, 1, "PDF is still closed");
});

test("born-digital + OCR failure keeps embedded result with a warning", async () => {
  const d = deps({ embedded: GARBLED.slice(0, 2) });
  d.ocrPage = async () => { throw new Error("worker died"); };
  const patch = await processPdf(rec(), d);
  assert.match(patch.fields.registerNumber.warnings.join(" "), /OCR fallback failed/);
});

test("empty bytes, corrupt and encrypted PDFs give actionable errors", async () => {
  await assert.rejects(processPdf(rec(), deps({ read: async () => new Uint8Array(0) })), (e) => e.code === "EMPTY");
  const corrupt = Object.assign(new Error("Invalid PDF structure"), { name: "InvalidPDFException" });
  await assert.rejects(processPdf(rec(), deps({ open: async () => { throw corrupt; } })), (e) => e.code === "CORRUPT");
  const enc = Object.assign(new Error("No password given"), { name: "PasswordException" });
  await assert.rejects(processPdf(rec(), deps({ open: async () => { throw enc; } })), (e) => e.code === "ENCRYPTED" && /password/i.test(e.message));
  assert.equal(classifyOpenError(new Error("boom")).code, "PDF_OPEN_FAILED");
});

test("IPC read failure keeps its structured code", async () => {
  const read = async () => { throw Object.assign(new Error("outside"), { code: "PATH_OUTSIDE" }); };
  await assert.rejects(processPdf(rec(), deps({ read })), (e) => e.code === "PATH_OUTSIDE" && e.stage === "reading");
});

test("combineOcrPasses: agreement keeps value, takes lower confidence", () => {
  const a = extractCertificateFields(L(GOOD, 90));
  const b = extractCertificateFields(L(GOOD, 70));
  const tag = (f) => Object.fromEntries(["studentName", "registerNumber", "courseName"].map((k) => [k, { ...f[k], source: "OCR" }]));
  const c = combineOcrPasses(tag(a), tag(b));
  assert.equal(c.registerNumber.confidence, 70);
  assert.equal(c.registerNumber.passes, 2);
});

/* ---- batch runner ---- */

test("batch continues after a failing file and reports every result", async () => {
  const records = ["a", "b", "c", "d"].map((n) => rec(`${n}.pdf`));
  const results = [];
  const summary = await runBatch({
    records,
    processOne: async (r) => { if (r.id === "b.pdf") throw new PipelineError("CORRUPT", "bad", "opening"); return { ok: r.id }; },
    onResult: (r, outcome) => results.push([r.id, outcome.ok, outcome.error?.code]),
  });
  assert.deepEqual(results, [["a.pdf", true, undefined], ["b.pdf", false, "CORRUPT"], ["c.pdf", true, undefined], ["d.pdf", true, undefined]]);
  assert.deepEqual(summary, { attempted: 4, failed: 1, stopped: false, remaining: 0 });
});

test("Stop lets the current file finish, starts no new one, and keeps completed results", async () => {
  const records = ["a", "b", "c", "d"].map((n) => rec(`${n}.pdf`));
  let stop = false;
  const done = [];
  const started = [];
  const summary = await runBatch({
    records,
    shouldStop: () => stop,
    onStart: (r) => started.push(r.id),
    processOne: async (r) => { if (r.id === "b.pdf") stop = true; await new Promise((res) => setTimeout(res, 5)); return r.id; }, // stop requested DURING b
    onResult: (r, o) => done.push([r.id, o.ok]),
  });
  assert.deepEqual(started, ["a.pdf", "b.pdf"]);
  assert.deepEqual(done, [["a.pdf", true], ["b.pdf", true]]); // b finished; nothing lost
  assert.equal(summary.stopped, true);
  assert.equal(summary.remaining, 2);
});

test("a stopped batch can be resumed with the remaining records", async () => {
  const records = ["a", "b", "c"].map((n) => rec(`${n}.pdf`));
  let stop = true;
  const first = await runBatch({ records, shouldStop: () => stop, processOne: async () => 1 });
  assert.equal(first.attempted, 0);
  stop = false;
  const second = await runBatch({ records, shouldStop: () => stop, processOne: async () => 1 });
  assert.equal(second.attempted, 3);
});
