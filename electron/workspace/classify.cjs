"use strict";
// Rule-based document classification and identifier extraction. Offline, explainable, never invents values.
const { loadFeature } = require("../esm.cjs");
const CATEGORIES = {
  enrollment: "Enrollment letters",
  certificate: "Jain University certificates",
  payslip: "Stipend payslips",
  ojt: "OJT diaries",
  master: "Company master Excel",
  education: "Education certificates",
  experience: "Experience letters",
  student: "Student documents",
  company: "Company documents",
  unknown: "Unclassified",
};
const RULES = [
  ["enrollment", [[/enrol?lment\s+letter/i, 4], [/\benrol?lment\s*(no|number|id)\b/i, 2], [/expected\s+completion|commencement/i, 2], [/program(me)?\s+name/i, 1]]],
  ["certificate", [[/jain\s*\(?.{0,24}university/i, 3], [/register\s*number|registration\s*(no|number)/i, 2], [/advanced\s+skill\s+diploma|has\s+successfully\s+completed|hereby\s+(certif|award)/i, 2], [/grade|cgpa/i, 1]]],
  ["payslip", [[/pay\s*slip|stipend\s+(statement|slip|payslip)/i, 4], [/net\s+(pay|payable|stipend)/i, 2], [/deductions?|earnings/i, 1], [/paid\s+days|days\s+payable/i, 1]]],
  ["ojt", [[/on[\s-]*the[\s-]*job\s+training/i, 3], [/\bOJT\b/, 3], [/diary|log\s*book|daily\s+(report|activity)/i, 2]]],
  ["experience", [[/experience\s+(letter|certificate)/i, 4], [/was\s+(enrolled\s+as\s+a\s+trainee|working|employed)/i, 3], [/future\s+endeavou?rs/i, 2]]],
  ["education", [[/secondary\s+school|higher\s+secondary|board\s+of\s+(secondary|technical)|marks?\s*(sheet|card)|leaving\s+certificate/i, 4], [/statement\s+of\s+marks|percentage|seat\s+n(o|umber)/i, 2]]],
  ["student", [[/aadhaar|unique\s+identification|permanent\s+account\s+number|driving\s+licen[cs]e/i, 3], [/bank\s+pass\s*book|\bresume\b|curriculum\s+vitae/i, 3]]],
  ["company", [[/purchase\s+order|tax\s+invoice|\bGSTIN\b|memorandum\s+of\s+understanding|work\s+order/i, 4], [/agreement/i, 2]]],
];
function classify(text, name = "", { spreadsheet = false } = {}) {
  const scores = {};
  for (const [cat, rules] of RULES)
    for (const [re, w] of rules) {
      if (re.test(text)) scores[cat] = (scores[cat] || 0) + w;
      if (re.test(name.replace(/[_-]+/g, " "))) scores[cat] = (scores[cat] || 0) + w * 0.75;
    }
  if (spreadsheet && /company|plant/i.test(text) && /enrol?lment|student|candidate|employee/i.test(text)) scores.master = (scores.master || 0) + 5;
  const [[cat, best] = ["unknown", 0], [, second] = ["", 0]] = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const confidence = best < 2.5 ? 0 : Math.min(0.98, (best / (best + second + 1)) * Math.min(1, best / 4 + 0.35));
  return confidence >= 0.5 ? { category: cat, confidence } : { category: "unknown", confidence, hint: best ? cat : "" };
}
const label = (words) => new RegExp("(?:" + words + ")\\s*(?:no\\.?|number|code|id)?\\s*[:#-]?\\s*([A-Z0-9][A-Z0-9/-]{4,24})\\b", "gi");
const safe = (src) => {
  try {
    return src && src.length < 120 ? new RegExp("\\b(?:" + src + ")\\b", "gi") : null;
  } catch {
    return null;
  }
};
function identifiers(text, patterns = {}) {
  const out = [],
    add = (kind, v) => {
      v = v.toUpperCase().replace(/\s+/g, "");
      if (/\d/.test(v) && !out.some((o) => o.kind === kind && o.value === v)) out.push({ kind, value: v });
    };
  for (const m of text.matchAll(/DMCFSJU\s*[-_]?\s*(\d{3,})/gi)) add("enrollment", "DMCFSJU" + m[1]);
  for (const m of text.matchAll(label("max+ess\\s*(?:employee|emp)?"))) add("maxess", m[1]);
  for (const m of text.matchAll(label("(?:JU\\s*)?regist(?:er|ration)\\s*(?:no\\.?|number)"))) if (!/^DMCFSJU/i.test(m[1])) add("registration", m[1]);
  for (const kind of ["maxess", "registration"]) {
    const re = safe(patterns[kind]);
    if (re) for (const m of text.matchAll(re)) add(kind, m[0]);
  }
  for (const m of text.matchAll(/\blot\s*(?:no\.?|number)?\s*[:#_-]?\s*(\d{1,5}[A-Z]?)\b/gi)) add("lot", m[1]);
  for (const m of text.matchAll(/\bbatch\s*(?:no\.?|number|code)?\s*[:#_-]\s*([A-Z0-9][A-Z0-9/-]{0,19})\b/gi)) add("batch", m[1]);
  return out;
}
const field = (text, words) => {
  const m = new RegExp("(?:^|\\n|\\s{3})\\s*(?:" + words + ")\\s*[:\\-–]\\s*([^\\n]{2,80}?)(?=\\s{3}|\\n|$)", "i").exec(text);
  return m ? m[1].trim().replace(/[.,;]+$/, "") : "";
};
async function analyse(text, name, options = {}) {
  const c = classify(text, name, options),
    ids = identifiers(text + "\n" + name.replace(/_/g, " "), options.patterns);
  const out = { ...c, ids, student: "", company: field(text, "company(?:\\s+name)?|employer|organi[sz]ation"), plant: field(text, "plant(?:\\s+name)?|location"), program: "", date: "" };
  if (!options.spreadsheet) {
    const { textToLines, parseLetter } = await loadFeature("verification/letterParser.js");
    const { parseDate } = await loadFeature("verification/dates.js");
    const f = parseLetter(textToLines(text)).fields;
    out.student = f.studentName?.value || "";
    out.program = f.programName?.value || "";
    const raw = f.commencement?.value || field(text, "date(?:\\s+of\\s+issue)?|issued(?:\\s+on)?|month");
    const d = raw && parseDate(raw);
    if (d?.iso) out.date = d.iso;
  }
  return out;
}
// Sensitive data patterns. Aadhaar needs a valid Verhoeff checksum unless it is labelled.
async function sensitive(text, kinds) {
  const { verhoeffValid } = await loadFeature("verification/aadhaar.js");
  const hits = [],
    push = (kind, m, value = m[0], offset = 0) => hits.push({ kind, value, index: m.index + offset });
  const want = (k) => !kinds || kinds.includes(k);
  if (want("aadhaar"))
    for (const m of text.matchAll(/(?<![\d])[2-9]\d{3}[ -]{0,2}\d{4}[ -]{0,2}\d{4}(?![\d])/g))
      if (verhoeffValid(m[0].replace(/\D/g, "")) || /a+dha+r|uid/i.test(text.slice(Math.max(0, m.index - 40), m.index))) push("aadhaar", m);
  if (want("pan")) for (const m of text.matchAll(/\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g)) push("pan", m);
  if (want("bank")) {
    for (const m of text.matchAll(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g)) push("bank", m);
    for (const m of text.matchAll(/(?:a\/c|account|acct)[^\d\n]{0,30}(\d[\d ]{7,20}\d)/gi)) push("bank", m, m[1], m[0].lastIndexOf(m[1]));
  }
  if (want("phone")) for (const m of text.matchAll(/(?<![\d])(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?![\d])/g)) push("phone", m);
  if (want("email")) for (const m of text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) push("email", m);
  return hits.filter((h, i) => !hits.some((o, j) => j < i && o.index < h.index + h.value.length && h.index < o.index + o.value.length));
}
const maskText = (t) => t.replace(/(?<!\d)([2-9]\d{3})[ -]?(\d{4})[ -]?(\d{4})(?!\d)/g, "XXXX XXXX $3");
module.exports = { CATEGORIES, classify, identifiers, analyse, sensitive, maskText };
