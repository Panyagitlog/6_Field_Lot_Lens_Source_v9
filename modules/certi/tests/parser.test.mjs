import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  compareNames, extractCertificateFields, extractCourseName, extractRegisterNumber, extractStudentName,
  filenameNameCandidate, isValidRegisterNumber,
} from "../shared/fieldParser.mjs";
import { buildLinesFromItems, normalizeCertificateText, prepareLines } from "../shared/text.mjs";

const fixture = (name) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name), "utf8");

/* ---- real OCR output from reference certificates ---- */

test("real OCR text (Kiran): all three fields extracted and valid", () => {
  const f = extractCertificateFields(fixture("real-ocr-kiran.txt"));
  assert.equal(f.studentName.value, "KIRAN PARDESHI");
  assert.equal(f.registerNumber.value, "24JCSV124802");
  assert.equal(f.courseName.value, "SKILL DIPLOMA IN ELECTRONICS MANUFACTURING (LEVEL - 1)");
  for (const k of ["studentName", "registerNumber", "courseName"]) assert.equal(f[k].state, "valid", k);
});

test("real OCR text (Bhushan): two-line 'ADVANCED SKILL DIPLOMA IN' title is joined, not truncated", () => {
  const f = extractCertificateFields(fixture("real-ocr-bhushan.txt"));
  assert.equal(f.courseName.value, "ADVANCED SKILL DIPLOMA IN ELECTRONICS MANUFACTURING (LEVEL - 1)");
  assert.equal(f.registerNumber.value, "24JCSV124770"); // "24JCSV 124770" - OCR inserted a space
});

test("REGRESSION: 'DIPLOMA IN' titles are recognised (parser previously only knew CERTIFICATE)", () => {
  assert.match(extractCourseName(["ADVANCED SKILL DIPLOMA IN", "ROBOTICS (LEVEL - 2)"]).value, /^ADVANCED SKILL DIPLOMA IN ROBOTICS/);
});

test("REGRESSION: garbled hidden text layer is never accepted as a clean verified value", () => {
  const b = extractCertificateFields(fixture("real-embedded-bhushan.txt"));
  assert.equal(b.registerNumber.value, "", "register must not be guessed from '24JCSV I 2477 OI'");
  assert.notEqual(b.registerNumber.state, "valid");
  assert.equal(b.studentName.value === "BHUSHAN VASANT NIKAM", false, "garbled name 'NII(AM' must not pass");
  assert.notEqual(b.courseName.state, "valid", "title with I'ANUFACTURING / lone T must be flagged");
  const d = extractCertificateFields(fixture("real-embedded-durgesh.txt"));
  assert.equal(d.studentName.value, "");
  assert.equal(d.studentName.state, "invalid");
  assert.equal(d.registerNumber.value, "");
});

/* ---- register number ---- */

test("register: different year prefixes are accepted (24 and 25, not hardcoded)", () => {
  assert.equal(extractRegisterNumber("REGISTER NUMBER: 24JCSV124770").value, "24JCSV124770");
  assert.equal(extractRegisterNumber("REGISTER NUMBER: 25JCSV000123").value, "25JCSV000123");
  assert.equal(extractRegisterNumber("(Register No. 26JCSV555555)").value, "26JCSV555555");
});

test("REGRESSION: placeholder 000000 is never a valid register number", () => {
  assert.equal(isValidRegisterNumber("25JCSV000000"), false);
  assert.equal(extractRegisterNumber("REGISTER NUMBER: 25JCSV000000").value, "");
  assert.equal(isValidRegisterNumber("24JCSV124770"), true);
});

test("register: wrong length / year out of range rejected", () => {
  assert.equal(isValidRegisterNumber("24JCSV12477"), false);
  assert.equal(isValidRegisterNumber("24JCSV1247700"), false);
  assert.equal(isValidRegisterNumber("99JCSV124770"), false);
  assert.equal(extractRegisterNumber("REGISTER NUMBER: 24JCSV12477").value, "");
});

test("register: OCR confusions are corrected only in the number slots and flagged for review", () => {
  const r = extractRegisterNumber("REGISTER NUMBER: 24JCSV I24770");
  assert.equal(r.value, "24JCSV124770");
  assert.equal(r.state, "ambiguous");
  assert.ok(r.corrections.length >= 1);
  const o = extractRegisterNumber("REGISTER NUMBER: 24JCSV12477O");
  assert.equal(o.value, "24JCSV124770");
  assert.equal(o.state, "ambiguous");
  // letters elsewhere are NOT converted
  assert.equal(extractRegisterNumber("REGISTER NUMBER: 24JCSV12A770").value, "");
});

test("register: fragments split across PDF text items / spaces are rejoined", () => {
  assert.equal(extractRegisterNumber("REGISTER NUMBER: 24 JCSV 124770").value, "24JCSV124770");
  assert.equal(extractRegisterNumber(["(REGISTER NUMBER:", "24JCSV124770)"]).value, "24JCSV124770");
});

test("register: conflicting numbers are ambiguous and not chosen silently", () => {
  const r = extractRegisterNumber("REGISTER NUMBER: 24JCSV124770 ... REGISTER NUMBER: 24JCSV124771");
  assert.equal(r.value, "");
  assert.equal(r.state, "ambiguous");
  assert.equal(r.candidates.length, 2);
});

test("register: prefix without number is reported as unreadable, not invented", () => {
  const r = extractRegisterNumber("REGISTER NUMBER: 24JCSV");
  assert.equal(r.value, "");
  assert.equal(r.state, "invalid");
});

test("register: missing => empty, state missing", () => {
  const r = extractRegisterNumber("nothing here");
  assert.equal(r.value, "");
  assert.equal(r.state, "missing");
});

/* ---- student name ---- */

test("name: on the same line as the anchor", () => {
  assert.equal(extractStudentName("THIS IS TO CERTIFY THAT RAHUL SHARMA (REGISTER NUMBER: 24JCSV124770)").value, "RAHUL SHARMA");
});

test("name: on a following line, mixed case, titles and punctuation stripped", () => {
  const r = extractStudentName(["This is to certify that", "Mr. Anil  Kumar Jain,", "(REGISTER NUMBER: 24JCSV124770)"]);
  assert.equal(r.value, "ANIL KUMAR JAIN"); // JAIN is a valid surname
  assert.equal(r.state, "valid");
});

test("name: flattened single-line text (no newlines) still works", () => {
  const flat = "CERTIFICATE This is to certify that PRIYA DESHMUKH (REGISTER NUMBER: 24JCSV124771) has successfully completed";
  assert.equal(extractStudentName(flat).value, "PRIYA DESHMUKH");
});

test("name: wrapped long name over two lines", () => {
  const r = extractStudentName(["This is to certify that", "VENKATA SUBRAMANIAN", "IYER", "(REGISTER NUMBER: 24JCSV124770)"]);
  assert.equal(r.value, "VENKATA SUBRAMANIAN IYER");
});

test("name: boilerplate is never returned as a name", () => {
  const r = extractStudentName(["This is to certify that", "ADVANCED SKILL DIPLOMA IN"]);
  assert.equal(r.value, "");
});

test("name: missing anchor and no context => empty (never invented)", () => {
  assert.equal(extractStudentName("SOME RANDOM TEXT\nANOTHER LINE").value, "");
});

test("name: position fallback is allowed but always ambiguous", () => {
  const r = extractStudentName(["CERTIFICATE", "ASHA PATIL", "(REGISTER NUMBER: 24JCSV124770)"]);
  assert.equal(r.value, "ASHA PATIL");
  assert.equal(r.state, "ambiguous");
});

test("name: single word is ambiguous", () => {
  const r = extractStudentName(["This is to certify that", "MADHAV", "(REGISTER NUMBER: 24JCSV124770)"]);
  assert.equal(r.state, "ambiguous");
});

test("filename fallback: candidates strip ids/prefixes; compare distinguishes match/near/differs", () => {
  assert.equal(filenameNameCandidate("BHUSHAN_VASANT_NIKAM_24JCSV.pdf"), "BHUSHAN VASANT NIKAM");
  assert.equal(filenameNameCandidate("CHETAN RAJPUT - DMCWP21771.pdf"), "CHETAN RAJPUT");
  assert.equal(filenameNameCandidate("12345.pdf"), "");
  assert.equal(compareNames("BHUSHAN VASANT NIKAM", "BHUSHAN_VASANT_NIKAM_24JCSV.pdf"), "match");
  assert.equal(compareNames("AMAR ASHOK JOSHI", "AMAR ASHOK JOSHI ASHOK JOSHI.pdf"), "match");
  assert.equal(compareNames("BHUSHAN VASANT NIKAN", "BHUSHAN_VASANT_NIKAM_24JCSV.pdf"), "near");
  assert.equal(compareNames("BHUSHAN VASANT KULKARNI", "BHUSHAN_VASANT_NIKAM_24JCSV.pdf"), "partial");
  // REGRESSION: files that do not carry a student name (e.g. split scans) must not be penalised
  assert.equal(compareNames("PANKAJ RAKHE", "Image_001_pages_0001-0002.pdf"), "n/a");
  assert.equal(compareNames("SOMEONE ELSE", "BHUSHAN_VASANT_NIKAM_24JCSV.pdf"), "n/a");
  assert.equal(compareNames("SOMEONE", "12345.pdf"), "n/a");
});

/* ---- course ---- */

test("course: variants Skill Certificate / Advanced Skill Certificate / Certificate in", () => {
  assert.equal(extractCourseName("has completed SKILL CERTIFICATE IN AUTOMOTIVE REPAIR securing A Grade").value, "SKILL CERTIFICATE IN AUTOMOTIVE REPAIR");
  assert.equal(extractCourseName(["Advanced Skill Certificate in", "Data Analytics"]).value, "ADVANCED SKILL CERTIFICATE IN DATA ANALYTICS");
  assert.equal(extractCourseName("Certificate in Welding Technology").value, "CERTIFICATE IN WELDING TECHNOLOGY");
});

test("course: heading 'CERTIFICATE' alone is not a course; unrelated text is not captured", () => {
  assert.equal(extractCourseName(["CERTIFICATE", "This is to certify that", "Centre for Skills, JAIN (Deemed-to-be University)"]).value, "");
});

test("course: stops at the next sentence and does not swallow the document", () => {
  const r = extractCourseName(["SKILL DIPLOMA IN", "ELECTRONICS MANUFACTURING (LEVEL - 1)", "securing S++ Grade as per the guidelines of the", "Centre for Skills, JAIN (Deemed-to-be University),"]);
  assert.equal(r.value, "SKILL DIPLOMA IN ELECTRONICS MANUFACTURING (LEVEL - 1)");
});

test("course: truncated / unbalanced titles are flagged", () => {
  const r = extractCourseName(["SKILL DIPLOMA IN ELECTRONICS MANUFACTURING (LEVEL"]);
  assert.equal(r.state, "ambiguous");
});

test("course: legal boilerplate 'certificate in testimony' is rejected", () => {
  assert.equal(extractCourseName("Certificate in testimony whereof the seal").value, "");
});

/* ---- text normalisation / line grouping ---- */

test("normalizeCertificateText: unicode, whitespace, dashes, blank lines", () => {
  assert.equal(normalizeCertificateText("  A  B – C  \n\n ​D\t E \n"), "A B - C\nD E");
  assert.deepEqual(prepareLines([{ text: " x ", confidence: 90 }, "", "y"]).map((l) => l.text), ["x", "y"]);
});

test("buildLinesFromItems: orders by position, rejoins fragments, splits lines", () => {
  const item = (str, x, y, width) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10 });
  const items = [
    item("SV124770)", 130, 700, 50), // out of order on purpose
    item("(REGISTER NUMBER:", 20, 700, 90),
    item("24JC", 112, 700, 17),
    item("KIRAN PARDESHI", 20, 720, 80),
    item("This is to certify that", 20, 740, 100),
  ];
  const lines = buildLinesFromItems(items).map((l) => l.text);
  assert.deepEqual(lines, ["This is to certify that", "KIRAN PARDESHI", "(REGISTER NUMBER: 24JCSV124770)"]);
  assert.equal(extractRegisterNumber(lines).value, "24JCSV124770");
});
