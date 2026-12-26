import test from "node:test";
import assert from "node:assert/strict";
import { applyManualEdit, deriveBatch, summarize, validateCertificateRecord } from "../shared/validation.mjs";
import { field, record } from "./helpers.mjs";

const status = (r, ctx) => validateCertificateRecord(r, ctx).status;

test("complete, valid, OCR-corroborated record is VERIFIED", () => {
  assert.equal(status(record()), "VERIFIED");
});

test("REGRESSION: OCR success / non-empty fields alone never verify (100% confidence bug)", () => {
  const r = record({ ocrConfidence: 100 });
  r.fields.registerNumber = field("", "OCR", { state: "missing" });
  assert.equal(status(r), "REVIEW_REQUIRED");
  r.fields.registerNumber = field("25JCSV000000"); // placeholder, non-empty
  assert.equal(status(r), "REVIEW_REQUIRED");
  r.fields.registerNumber = field("garbage");
  assert.equal(status(r), "REVIEW_REQUIRED");
});

test("missing name / register / course each force review", () => {
  for (const key of ["studentName", "registerNumber", "courseName"]) {
    const r = record();
    r.fields[key] = field("", "OCR", { state: "missing" });
    const v = validateCertificateRecord(r);
    assert.equal(v.status, "REVIEW_REQUIRED", key);
    assert.match(v.reasons.join(" "), /missing/i);
  }
});

test("ambiguous / conflicting field forces review", () => {
  const r = record();
  r.fields.courseName = field(r.fields.courseName.value, "OCR", { state: "ambiguous", warnings: ["passes disagree"] });
  assert.equal(status(r), "REVIEW_REQUIRED");
});

test("processing error => FAILED", () => {
  assert.equal(status(record({ error: { code: "CORRUPT", message: "bad" } })), "FAILED");
});

test("unprocessed => DISCOVERED", () => {
  assert.equal(status(record({ processed: false })), "DISCOVERED");
});

test("filename-derived name is never verified, even when the format is valid", () => {
  const r = record();
  r.fields.studentName = field("KIRAN PARDESHI", "FILENAME", { state: "ambiguous", confidence: null });
  const v = validateCertificateRecord(r);
  assert.equal(v.status, "REVIEW_REQUIRED");
  assert.equal(v.confirmable, false);
  assert.match(v.reasons.join(" "), /file name/i);
});

test("OCR confidence: single pass needs 80, two agreeing passes need 50", () => {
  const r = record();
  r.fields.registerNumber = field("24JCSV124802", "OCR", { confidence: 60, passes: 1 });
  assert.equal(status(r), "REVIEW_REQUIRED");
  r.fields.registerNumber = field("24JCSV124802", "OCR", { confidence: 60, passes: 2 });
  assert.equal(status(r), "VERIFIED");
  r.fields.registerNumber = field("24JCSV124802", "OCR", { confidence: 40, passes: 2 });
  assert.equal(status(r), "REVIEW_REQUIRED");
});

test("REGRESSION: a file name with no name in it (Image_001_pages_0001-0002.pdf) does not block verification", () => {
  assert.equal(status(record({ originalName: "Image_001_pages_0001-0002.pdf" })), "VERIFIED");
});

test("name that only partly matches the file name needs review; Confirm clears it", () => {
  const r = record({ originalName: "KIRAN_SHARMA_24JCSV.pdf" });
  let v = validateCertificateRecord(r);
  assert.equal(v.status, "REVIEW_REQUIRED");
  assert.equal(v.confirmable, true);
  r.reviewed = true;
  v = validateCertificateRecord(r);
  assert.equal(v.status, "VERIFIED");
});

test("manual edit is tagged MANUAL, re-validated by the same format rules", () => {
  const r = record();
  r.fields.registerNumber = applyManualEdit(r.fields.registerNumber, "24JCSV124999");
  assert.equal(r.fields.registerNumber.source, "MANUAL");
  assert.equal(status(r), "VERIFIED");
  r.fields.registerNumber = applyManualEdit(r.fields.registerNumber, "25JCSV000000");
  assert.equal(status(r), "REVIEW_REQUIRED");
  r.fields.registerNumber = applyManualEdit(r.fields.registerNumber, "");
  assert.equal(status(r), "REVIEW_REQUIRED");
});

test("duplicate register numbers: both flagged, Confirm not offered, even if reviewed", () => {
  const a = record({ id: "x/A_B.pdf" });
  const b = record({ id: "y/C_D.pdf" });
  a.fields.studentName = field("A B");
  b.fields.studentName = field("C D");
  const d = deriveBatch([a, b]);
  for (const id of [a.id, b.id]) {
    assert.equal(d.get(id).status, "REVIEW_REQUIRED");
    assert.equal(d.get(id).duplicate, true);
    assert.equal(d.get(id).confirmable, false);
    assert.match(d.get(id).reasons.join(" "), /Duplicate register number/);
  }
  a.reviewed = true;
  assert.equal(deriveBatch([a, b]).get(a.id).status, "REVIEW_REQUIRED");
});

test("summarize counts every status", () => {
  const ok = record({ id: "ok/KIRAN_PARDESHI.pdf" });
  const review = record({ id: "r/KIRAN_PARDESHI.pdf" });
  review.fields.registerNumber = field("24JCSV124803", "OCR", { state: "ambiguous", warnings: ["x"] });
  const failed = record({ id: "f/F.pdf", error: { message: "e" } });
  const pending = record({ id: "p/P.pdf", processed: false });
  assert.deepEqual(summarize([ok, review, failed, pending]), { total: 4, pending: 1, processed: 3, verified: 1, reviewRequired: 1, failed: 1 });
});
