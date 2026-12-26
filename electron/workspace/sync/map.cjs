"use strict";
// Suggests which source column fills which destination column. Deterministic: names, aliases, fuzzy similarity, the look of the values
// and earlier approved choices. A column with another meaning (Father Name, Mother Mobile, Date of Joining) is never matched by similarity.
const AUTO = 0.85, FLOOR = 0.5;

// Written forms that mean the same word. Applied word by word after punctuation is removed.
const WORD = {
  no: "no", num: "no", number: "no", nbr: "no", nos: "no", numbr: "no",
  aadhar: "aadhaar", adhar: "aadhaar", adhaar: "aadhaar", aadhaar: "aadhaar", aadhra: "aadhaar",
  dob: "date of birth", bdate: "birth date", dt: "date", yr: "year", mob: "mobile", mobno: "mobile no", ph: "phone", tel: "phone", telephone: "phone",
  email: "email", mail: "email", emailid: "email", enrolment: "enrollment", enrollment: "enrollment", enrol: "enrollment", enroll: "enrollment", enrl: "enrollment",
  regn: "registration", reg: "registration", regd: "registration", programme: "program", programs: "program", course: "course", stud: "student", students: "student",
  candidates: "candidate", maxus: "maxess", maxes: "maxess", maxxess: "maxess", fathers: "father", mothers: "mother", organisation: "organization", adm: "admission", doj: "date of joining",
};
const STOP = new Set(["of", "the", "s", "in", "a"]);

/** Lower case, no punctuation, one space, common abbreviations written out. "D.O.B." → "date of birth", "Aadhar No." → "aadhaar no". */
function norm(s) {
  if (s === null || s === undefined) return "";
  let t = String(s).toLowerCase().replace(/e-mail/g, "email").replace(/&/g, " and ").replace(/#/g, " no ").replace(/'s\b/g, "").replace(/\bd\.\s*o\.\s*b\.?/g, "dob").replace(/\bd\.\s*o\.\s*j\.?/g, "doj");
  t = t.replace(/[^\p{L}\p{N}]+/gu, " ").trim(); if (!t) return "";
  return t.split(" ").map((w) => WORD[w] ?? w).join(" ").split(" ").filter((w) => w && !STOP.has(w)).join(" ");
}

// Built-in meanings for student data. Every alias is compared after norm().
const CONCEPTS = {
  serial: ["sr no", "s no", "sl no", "serial no", "sno", "srno", "slno", "serial", "sr", "index"],
  maxess: ["maxess code", "maxess id", "maxess no", "maxess", "maxess student code", "student code", "candidate code", "maxess registration no"],
  name: ["student name", "candidate name", "full name", "name", "name student", "name candidate", "trainee name", "learner name", "apprentice name", "student full name", "name as per aadhaar"],
  aadhaar: ["aadhaar no", "aadhaar", "aadhaar number", "uid", "uid no", "uid number", "uidai no", "aadhaar card no", "aadhaar card", "aadhaar card number", "aadhaar id"],
  dob: ["date of birth", "birth date", "birthdate", "dob", "birth day"],
  mobile: ["mobile", "mobile no", "phone", "phone no", "contact", "contact no", "cell", "cell no", "mobile number", "whatsapp no", "whatsapp", "student mobile", "contact number", "phone number"],
  email: ["email", "email id", "email address", "student email", "mail address"],
  gender: ["gender", "sex", "m f"],
  company: ["company", "company name", "employer", "organization", "organization name", "establishment", "establishment name", "industry partner", "employer name", "firm"],
  program: ["program", "course", "program name", "course name", "qualification", "diploma", "program type", "course type", "programme name"],
  enrollmentNo: ["enrollment no", "registration no", "roll no", "enrollment number", "application no", "enrollment id", "registration number"],
  enrollmentDate: ["enrollment date", "date enrollment", "registration date", "date registration", "admission date", "date admission"],
  joinDate: ["date of joining", "joining date", "doj", "date joining", "join date"],
  batch: ["batch", "batch no", "batch code", "batch name", "cohort", "batch id"],
  father: ["father name", "father", "guardian name", "father full name", "father guardian name"],
  mother: ["mother name", "mother", "mother full name"],
  address: ["address", "permanent address", "residential address", "full address"],
  city: ["city", "town", "village", "city village"], district: ["district"], state: ["state"], pincode: ["pincode", "pin code", "pin", "postal code", "zip"],
};
const ALIAS = new Map(); for (const [k, l] of Object.entries(CONCEPTS)) for (const a of l) if (!ALIAS.has(norm(a))) ALIAS.set(norm(a), k);
// Words that change the meaning: "Father Mobile" is not "Mobile". A name must not carry one of these unless the other side carries it too.
const QUALIFIER = new Set(["father", "mother", "guardian", "parent", "spouse", "husband", "wife", "emergency", "alternate", "alt", "alternative", "office", "official", "company", "employer", "joining", "admission", "leaving", "issue", "expiry", "exit", "completion", "bank", "account", "ifsc", "previous", "old", "permanent", "present", "nominee", "relative", "reference", "second", "secondary", "2nd", "trainer", "supervisor", "manager", "hr", "registration", "enrollment", "birth", "certificate", "passing"]);
const HEAD = {}; for (const [g, l] of Object.entries({ id: "no code id number", phone: "mobile phone contact cell whatsapp", date: "date birth dob year", aadhaar: "aadhaar uid", email: "email", name: "name", gender: "gender sex", address: "address", program: "program course diploma", company: "company employer organization establishment", batch: "batch cohort", pin: "pincode pin" })) for (const w of l.split(" ")) HEAD[w] = g;
const IDWORD = new Set(["no", "code", "id"]), DATEWORD = new Set(["date", "year", "day", "month"]);

const conceptOf = (n) => ALIAS.get(n) || null;
/** The meaning of a destination column: its own name or one of its aliases names a built-in meaning. */
function destConcept(col) { const c = conceptOf(norm(col.name)); if (c) return c; for (const a of col.aliases || []) { const x = conceptOf(norm(a)); if (x) return x; } return null; }

function jaroWinkler(a, b) {
  if (a === b) return 1; const la = a.length, lb = b.length; if (!la || !lb) return 0;
  const win = Math.max(0, (Math.max(la, lb) >> 1) - 1), ma = new Uint8Array(la), mb = new Uint8Array(lb); let m = 0;
  for (let i = 0; i < la; i++) for (let j = Math.max(0, i - win), e = Math.min(lb - 1, i + win); j <= e; j++) if (!mb[j] && a[i] === b[j]) { ma[i] = mb[j] = 1; m++; break; }
  if (!m) return 0; let t = 0, k = 0; for (let i = 0; i < la; i++) if (ma[i]) { while (!mb[k]) k++; if (a[i] !== b[k]) t++; k++; }
  const j = (m / la + m / lb + (m - t / 2) / m) / 3; let p = 0; while (p < 4 && p < la && p < lb && a[p] === b[p]) p++;
  return j + p * 0.1 * (1 - j);
}
function dice(a, b) { const x = new Set(a.split(" ")), y = new Set(b.split(" ")); let n = 0; for (const w of x) if (y.has(w)) n++; return (2 * n) / (x.size + y.size); }
const similar = (a, b) => (a && b ? Math.max(dice(a, b), jaroWinkler(a, b) * (a.length < 4 || b.length < 4 ? 0.8 : 0.95)) : 0);
const words = (n) => new Set(n.split(" ").filter(Boolean));

/** Why two names cannot mean the same thing, or "" when they may. */
function clash(src, dst, sc, dc) {
  if (sc && dc) return sc === dc ? "" : "means " + sc + ", not " + dc;
  const a = words(src), b = words(dst);
  for (const w of a) if (QUALIFIER.has(w) && !b.has(w)) return "\"" + w + "\" changes the meaning";
  for (const w of b) if (QUALIFIER.has(w) && !a.has(w)) return "the destination is about \"" + w + "\"";
  const ai = [...a].some((w) => IDWORD.has(w)), ad = [...a].some((w) => DATEWORD.has(w)) || sc === "dob", bi = [...b].some((w) => IDWORD.has(w)), bd = [...b].some((w) => DATEWORD.has(w)) || dc === "dob";
  if ((ai && bd && !bi) || (ad && bi && !bd)) return "a number and a date are different things";
  if ((ai && b.has("name") && !a.has("name")) || (bi && a.has("name") && !b.has("name"))) return "a code and a name are different things";
  // The last word says what a column holds: "Company Email" holds an email, not a company.
  const la = HEAD[src.split(" ").at(-1)], lb = HEAD[dst.split(" ").at(-1)];
  if (la && lb && la !== lb) return "holds " + la + ", not " + lb;
  return "";
}

// What the values look like, from a sample.
const AADHAAR = /^[2-9]\d{11}$/, MOBILE = /^(?:\+?91|0)?[6-9]\d{9}$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/, DATE = /^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[\s-][a-z]{3,9}[\s,-]+\d{2,4}|[a-z]{3,9}\s\d{1,2},?\s\d{4})$/i;
function looks(values) {
  const n = { aadhaar: 0, mobile: 0, email: 0, date: 0, number: 0, text: 0, gender: 0, filled: 0 };
  for (const v of values) {
    if (v === null || v === undefined || v === "") continue; n.filled++;
    if (v instanceof Date) { n.date++; continue; }
    const s = String(v).trim(), d = s.replace(/[\s-]/g, "");
    if (AADHAAR.test(d)) n.aadhaar++; else if (MOBILE.test(d)) n.mobile++; else if (EMAIL.test(s)) n.email++; else if (DATE.test(s)) n.date++;
    else if (/^(m|f|male|female|other|transgender)$/i.test(s)) n.gender++; else if (typeof v === "number" || /^-?\d+(\.\d+)?$/.test(s)) n.number++; else n.text++;
  }
  const f = n.filled || 1; return { aadhaar: n.aadhaar / f, mobile: n.mobile / f, email: n.email / f, date: n.date / f, number: n.number / f, text: n.text / f, gender: n.gender / f, filled: n.filled };
}
const WANT = { aadhaar: "aadhaar", mobile: "mobile", email: "email", date: "date", gender: "gender" };
/** A destination type and its values: +0.1 when they agree, a penalty when they clearly disagree. */
function evidence(type, concept, L) {
  if (!L || L.filled < 3) return 0;
  const want = WANT[type] || (concept === "gender" ? "gender" : null);
  if (want) { const share = L[want]; if (share >= 0.6) return 0.1; if (share < 0.1 && (L.text + L.email + L.date + L.aadhaar + L.mobile) > 0.6) return -0.35; return 0; }
  if (type === "number" || type === "integer") return L.number + L.aadhaar + L.mobile > 0.6 ? 0.05 : L.text > 0.6 ? -0.3 : 0;
  if (type === "text" && (L.date > 0.7 || L.email > 0.7) && !["program", "batch"].includes(concept)) return -0.3;
  return 0;
}

/**
 * suggest(sourceNames, sampleRows, destColumns, approved) → [{ source, index, dest|null, confidence, reason, review }]
 * approved: { "<source column name>": "<dest column name>" | null } (earlier decisions for this destination; null = leave unmapped).
 * Each source column fills at most one destination column and the other way round; the best scores are assigned first.
 */
function suggest(sourceNames, sampleRows = [], destColumns = [], approved = {}) {
  const src = sourceNames.map((s, i) => ({ source: s, index: i, n: norm(s) })), dst = destColumns.map((c) => ({ col: c, name: c.name, concept: destConcept(c), own: new Set([c.name, ...(c.aliases || [])].map(norm).filter(Boolean)) }));
  for (const d of dst) d.names = [...d.own];
  for (const d of dst) if (d.concept) for (const a of CONCEPTS[d.concept]) d.names.push(norm(a));
  const sample = sampleRows.slice(0, 200), approvedN = new Map(Object.entries(approved || {}).map(([k, v]) => [norm(k), v]));
  const out = src.map((s) => ({ source: s.source, index: s.index, dest: null, confidence: 0, reason: s.n ? "No matching column" : "Column without a heading", review: false }));
  const pairs = [], fixedSrc = new Set(), fixedDst = new Set();
  for (const s of src) {
    const has = Object.prototype.hasOwnProperty.call(approved || {}, s.source) ? approved[s.source] : approvedN.has(s.n) ? approvedN.get(s.n) : undefined;
    if (has === undefined) continue; fixedSrc.add(s.index);
    if (has === null) { out[s.index].reason = "Left unmapped earlier"; continue; }
    if (!dst.some((d) => d.name === has) || fixedDst.has(has)) continue;
    fixedDst.add(has); Object.assign(out[s.index], { dest: has, confidence: 1, reason: "Approved earlier", review: false });
  }
  for (const s of src) {
    if (fixedSrc.has(s.index) || !s.n || /^column [a-z]{1,3}$/.test(s.n)) continue;
    const sc = conceptOf(s.n); if (sc === "serial") { out[s.index].reason = "Serial number column"; continue; }
    let L = null; const look = () => L || (L = looks(sample.map((r) => r?.[s.index])));
    for (const d of dst) {
      if (fixedDst.has(d.name)) continue;
      const why = clash(s.n, norm(d.name), sc, d.concept); if (why) continue;
      let score, reason;
      if (d.own.has(s.n)) { score = norm(d.name) === s.n ? 1 : 0.98; reason = score === 1 ? "Same name" : "Known name for " + d.name; }
      else if (sc && sc === d.concept) { score = 0.95; reason = "Known name for " + d.name; }
      else {
        let best = 0, by = ""; for (const n of d.names) { if (clash(s.n, n, sc, null)) continue; const x = similar(s.n, n); if (x > best) { best = x; by = n; } }
        score = best * 0.88; reason = "Similar to \"" + by + "\"";
      }
      const ev = evidence(d.col.type, d.concept, look()); score += ev;
      if (ev > 0 && score < 1) reason += ", values fit";
      if (ev < 0) reason += ", but the values do not fit";
      // A column named badly but with values that only fit one type (12-digit numbers, emails) is offered for review.
      if (score < FLOOR && ev > 0 && ["aadhaar", "email", "mobile"].includes(d.col.type) && look()[d.col.type] >= 0.8 && !sc) { score = 0.6; reason = "Values look like " + d.col.type + " numbers"; if (d.col.type === "email") reason = "Values look like email addresses"; }
      if (score >= FLOOR) pairs.push({ s: s.index, d: d.name, score: Math.min(1, score), reason });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.s - b.s);
  const usedS = new Set(fixedSrc), usedD = new Set(fixedDst);
  for (const p of pairs) { if (usedS.has(p.s) || usedD.has(p.d)) continue; usedS.add(p.s); usedD.add(p.d); const c = Math.round(p.score * 100) / 100; Object.assign(out[p.s], { dest: p.d, confidence: c, reason: p.reason, review: c < AUTO }); }
  return out;
}

module.exports = { suggest, norm, conceptOf, destConcept, similar, jaroWinkler, looks, clash, CONCEPTS, AUTO };
