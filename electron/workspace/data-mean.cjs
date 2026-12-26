"use strict";
// What a cell and a column mean. Pure functions: no file, no network, no guess without evidence.
const DAY = 864e5, KIND = { empty: 0, text: 1, number: 2, date: 3, flag: 4, error: 5, placeholder: 6, na: 7, blank: 8 };
const PLACE = new Set(["na", "n/a", "n.a.", "n.a", "null", "nil", "none", "-", "--", "---", "?", "??", "#n/a", "not available", "not known", "unknown", "tbd", "blank", "undefined", "nan", "(blank)", "."]), NOT = new Set(["not applicable", "does not apply"]);
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const isError = (v) => v !== null && typeof v === "object" && !(v instanceof Date) && "e" in v;
/** 1,20,000 · ₹ 5,000/- · (450) · 12.5%. A number with a leading zero or more than 15 digits is an identifier, not an amount. */
function parseNumber(s) {
  let t = String(s).trim(), sign = 1, pct = false;
  if (!/\d/.test(t) || t.length > 40) return null;
  if (/^\(.*\)$/.test(t)) { sign = -1; t = t.slice(1, -1).trim(); }
  t = t.replace(/^(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*/i, "").replace(/\s*(?:\/-|₹|inr|usd|eur|€)$/i, "");
  if (/%$/.test(t)) { pct = true; t = t.slice(0, -1).trim(); }
  if (/^[+-]/.test(t)) { if (t[0] === "-") sign *= -1; t = t.slice(1).trim(); }
  if (!/^(?:\d+|\d{1,3}(?:,\d{2,3})+)(?:\.\d+)?$|^\.\d+$/.test(t)) return null;
  const d = t.replace(/,/g, "");
  if (/^0\d/.test(d) || d.replace(".", "").length > 15) return null;
  return (sign * Number(d)) / (pct ? 100 : 1);
}
const utc = (y, m, d) => { if (y < 100) y += y < 70 ? 2000 : 1900; const t = Date.UTC(y, m - 1, d), x = new Date(t); return y >= 1900 && y <= 2200 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? t : NaN; };
/** Milliseconds, NaN for an impossible date such as 31/02/2026, or null when the text is no date. Day first unless `mdy`. */
function parseDate(s, mdy) {
  const t = String(s).trim().replace(/[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:am|pm|z)?$/i, "");
  let m;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t))) return utc(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t))) { let d = +m[1], o = +m[2]; if ((mdy && d <= 12) || (o > 12 && d <= 12)) [d, o] = [o, d]; return utc(+m[3], o, d); }
  if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[-\s/.]+([a-z]{3,9})\.?[-\s/.,]+(\d{4}|\d{2})$/i.exec(t)) || (m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(t))) { const w = isNaN(m[1]) ? [m[2], m[1]] : [m[1], m[2]], i = MONTHS.indexOf(w[1].slice(0, 3).toLowerCase()); return i < 0 ? null : utc(+m[3], i + 1, +w[0]); }
  return null;
}
const two = (n) => String(n).padStart(2, "0"), dateText = (d) => { const x = new Date(d); return two(x.getUTCDate()) + "-" + two(x.getUTCMonth() + 1) + "-" + x.getUTCFullYear(); };
/** The text that an employee sees. */
const show = (v) => (v === null || v === undefined ? "" : v instanceof Date ? dateText(v) : typeof v === "number" ? String(Number.isInteger(v) ? v : +v.toPrecision(15)) : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : isError(v) ? v.e : String(v));
function kindOf(v, extra) {
  if (v === null || v === undefined || v === "") return KIND.empty;
  if (typeof v === "number") return KIND.number;
  if (v instanceof Date) return KIND.date;
  if (typeof v === "boolean") return KIND.flag;
  if (typeof v === "object") return v.e === "#N/A" ? KIND.placeholder : KIND.error;
  const t = v.trim();
  if (!t) return KIND.blank;
  if (t.length < 22) { const l = t.toLowerCase(); if (PLACE.has(l) || extra?.has(l)) return KIND.placeholder; if (NOT.has(l)) return KIND.na; }
  return KIND.text;
}
const isMissing = (k) => k === 0 || k === 6 || k === 8;
/** Letters without accents, digits and single spaces: "  TATA-Motors Ltd. " and "Tata Motors LTD" are the same. */
const norm = (s) => String(s).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const SHORT = { no: "number", nos: "number", num: "number", nr: "number", "#": "number", mob: "mobile", ph: "phone", tel: "phone", cell: "mobile", addr: "address", dept: "department", dep: "department", desig: "designation", emp: "employee", stud: "student", std: "student", enrol: "enrollment", enrolment: "enrollment", enroll: "enrollment", enrl: "enrollment", enr: "enrollment", reg: "registration", regn: "registration", regd: "registration", dt: "date", amt: "amount", qty: "quantity", sr: "serial", sl: "serial", acc: "account", acct: "account", "a/c": "account", co: "company", comp: "company", org: "company", organisation: "company", organization: "company", prog: "program", programme: "program", loc: "location", adhar: "aadhaar", aadhar: "aadhaar", adhaar: "aadhaar", uid: "aadhaar", yr: "year", mth: "month", cat: "category", desc: "description", univ: "university", dist: "district", exp: "expected", cert: "certificate", certi: "certificate", certif: "certificate", ju: "jain university", alt: "alternative", alternate: "alternative", qual: "qualification", quali: "qualification", edu: "education", percent: "percentage", pct: "percentage", ekyc: "e kyc", sts: "status", yop: "year of passing", grd: "grade" };
// A date format written in the heading, such as "(DD-MM-YYYY)", says nothing about the meaning.
const FORMAT = /\(?\s*\b(?:dd|mm|mmm|yy|yyyy)(?:\s*[-/.\s]\s*(?:dd|mm|mmm|yy|yyyy))+\b\s*\)?/gi;
const head = (s) => norm(String(s).replace(FORMAT, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/a\/c/gi, "account").replace(/#/g, " number ").replace(/%/g, " percent ")).split(" ").map((w) => SHORT[w] || w).join(" ");
/** The heading without notes in brackets: "1st Year OJT (Received / Pending)" is "1st year ojt". */
const core = (s) => head(String(s).replace(FORMAT, " ").replace(/\([^)]*\)|\[[^\]]*\]/g, " "));
/** Jaro-Winkler, 0 to 1. */
function similar(a, b) {
  if (a === b) return 1; const x = a.length, y = b.length; if (!x || !y) return 0;
  const reach = Math.max(0, (Math.max(x, y) >> 1) - 1), p = new Uint8Array(x), q = new Uint8Array(y); let m = 0;
  for (let i = 0; i < x; i++) for (let j = Math.max(0, i - reach), e = Math.min(y, i + reach + 1); j < e; j++) if (!q[j] && a[i] === b[j]) { p[i] = q[j] = 1; m++; break; }
  if (!m) return 0; let t = 0, k = 0;
  for (let i = 0; i < x; i++) if (p[i]) { while (!q[k]) k++; if (a[i] !== b[k]) t++; k++; }
  const j = (m / x + m / y + (m - t / 2) / m) / 3; let l = 0; while (l < 4 && a[l] === b[l] && l < x && l < y) l++;
  return j + l * 0.1 * (1 - j);
}
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]], P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const digits = (s) => String(s).replace(/\D/g, ""), aadhaar = (s) => { const t = digits(s); if (!/^[2-9]\d{11}$/.test(t) || !/^[\d\s-]+$/.test(s)) return false; let c = 0; [...t].reverse().forEach((x, i) => { c = D[c][P[i % 8][+x]]; }); return c === 0; };
const phone = (s) => { const t = digits(s).replace(/^(?:0091|91|0)(?=[6-9]\d{9}$)/, ""); return /^[6-9]\d{9}$/.test(t) && /^[+\d\s().-]+$/.test(s); };
const TEST = {
  email: (s) => /^[^\s@,;<>]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(s.trim()), phone, aadhaar,
  pan: (s) => /^[A-Z]{5}\d{4}[A-Z]$/i.test(s.trim()), ifsc: (s) => /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(s.trim()), gst: (s) => /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/i.test(s.trim()), pin: (s) => /^[1-9]\d{5}$/.test(s.replace(/\s/g, "")),
};
// id, title, sort of column, words of the header, private, test of the values
const CONCEPTS = [
  ["serial", "Serial number", "serial", ["serial number", "serial", "s number", "sno", "srno", "s no", "row number", "index"]],
  ["enrollment", "Enrollment number", "id", ["enrollment number", "enrollment id", "enrollment", "dmc enrollment number"]],
  ["registration", "Registration number", "id", ["registration number", "registration id", "maxess number", "maxess", "usn", "roll number", "admission number"]],
  ["student_id", "Student ID", "id", ["student id", "student number", "student code", "candidate id", "trainee id"]],
  ["employee_id", "Employee ID", "id", ["employee id", "employee number", "employee code", "staff id", "token number", "ticket number", "personnel number"]],
  ["record_id", "Record ID", "id", ["id", "code", "reference number", "reference", "invoice number", "invoice", "order number", "order id", "bill number", "voucher number", "transaction id", "customer id", "product code", "item code", "sku", "new id", "old id", "unique id"]],
  ["father_name", "Parent name", "name", ["father name", "fathers name", "father s name", "mother name", "mother s name", "guardian name", "parent name"], true],
  ["person", "Person name", "name", ["name", "student name", "employee name", "full name", "candidate name", "trainee name", "first name", "last name", "name of student", "name of the student", "name of candidate", "customer name", "contact person", "manager", "नाव", "नाम"]],
  ["phone", "Phone number", "id", ["mobile number", "mobile", "phone number", "phone", "contact number", "contact", "whatsapp number", "whatsapp", "alternative mobile number", "alternative mobile", "alternative number", "alternative contact number", "parent mobile number"], true, "phone"],
  ["email", "Email address", "id", ["email", "email id", "email address", "mail id", "e mail", "e mail id"], true, "email"],
  ["aadhaar", "Aadhaar number", "id", ["aadhaar number", "aadhaar", "aadhaar card number"], true, "aadhaar"],
  ["pan", "PAN", "id", ["pan", "pan number", "pan card", "pan card number"], true, "pan"],
  ["account", "Bank account number", "id", ["account number", "bank account number", "bank account"], true],
  ["ifsc", "IFSC code", "id", ["ifsc", "ifsc code"], false, "ifsc"],
  ["gst", "GST number", "id", ["gst number", "gstin", "gst"], false, "gst"],
  ["uan", "UAN or PF number", "id", ["uan", "uan number", "pf number", "esic number", "esi number"], true],
  ["pin", "PIN code", "id", ["pin code", "pincode", "pin", "postal code", "zip", "zip code"], false, "pin"],
  ["birth", "Date of birth", "date", ["date of birth", "dob", "birth date", "birthdate", "जन्मतारीख"], true],
  ["start", "Start date", "date", ["date of joining", "joining date", "doj", "start date", "commencement", "commencement date", "from date", "date of commencement", "enrollment date"]],
  ["end", "End date", "date", ["end date", "expected completion", "completion date", "date of completion", "date of leaving", "leaving date", "last date", "to date", "expected completion date", "due date", "expiry date"]],
  ["date", "Date", "date", ["date", "order date", "invoice date", "payment date", "transaction date", "created date", "दिनांक", "तारीख"]],
  ["month", "Month or period", "category", ["month", "period", "quarter", "year", "academic year", "financial year", "semester"]],
  ["company", "Company", "category", ["company", "company name", "employer", "industry partner", "client", "client name", "vendor", "supplier", "plant", "customer", "industry client", "institutional client", "name of the institutional client", "institution client", "client company", "कंपनी"]],
  ["department", "Department", "category", ["department", "division", "section", "business unit", "team"]],
  ["designation", "Designation", "category", ["designation", "job title", "role", "position"]],
  ["program", "Program or course", "category", ["program", "program name", "course", "course name", "trade", "specialization", "branch", "stream", "diploma", "course as per enrollment letter", "course as per letter", "enrolled course", "program studied", "course studied"]],
  ["institute", "Institute", "category", ["university", "institute", "institute name", "college", "college name", "school", "institution", "institution name", "institution studied", "school name", "previous institution"]],
  ["product", "Product", "category", ["product", "product name", "item", "item name", "material", "description"]],
  ["status", "Status", "category", ["status", "current status", "state of work", "remark status", "active"]],
  ["category", "Category", "category", ["category", "type", "group", "class", "segment", "gender", "sex", "caste", "mode"]],
  ["location", "Location", "category", ["location", "city", "state", "district", "taluka", "region", "country", "zone", "site", "branch name", "place", "client location", "institutional client location", "centre location"]],
  ["address", "Address", "text", ["address", "permanent address", "current address", "residential address", "पत्ता"], true],
  ["stipend", "Stipend", "money", ["stipend", "stipend amount", "monthly stipend", "net stipend", "gross stipend"], true],
  ["salary", "Salary or pay", "money", ["salary", "gross salary", "net salary", "basic", "basic pay", "ctc", "net pay", "wages", "gross pay", "take home"], true],
  ["revenue", "Revenue or sales", "money", ["revenue", "sales", "sales amount", "turnover", "income", "collection"]],
  ["expense", "Expense or cost", "money", ["expense", "expenses", "cost", "spend", "deduction", "deductions", "fee", "fees", "fine"]],
  ["price", "Price", "money", ["price", "rate", "unit price", "mrp", "unit cost"]],
  ["tax", "Tax", "money", ["tax", "tax amount", "cgst", "sgst", "igst", "tds", "gst", "gst amount", "professional tax"]],
  ["amount", "Amount", "money", ["amount", "total", "total amount", "net amount", "value", "balance", "paid amount", "paid", "payable"]],
  ["quantity", "Quantity", "number", ["quantity", "units", "count", "number of units", "days", "present days", "working days", "attendance", "hours", "age", "duration"]],
  // Enrollment, training and education records.
  ["sidh_id", "SIDH ID", "id", ["sidh id", "sidh registration id", "sidh registration number", "sidh number", "sidh"]],
  ["maxus_id", "Maxus ID", "id", ["maxus id", "maxus number", "maxus code", "maxus registration number"]],
  ["batch", "Batch", "category", ["batch", "batch id", "batch number", "batch code", "batch name"]],
  ["batch_stage", "Batch stage", "category", ["batch stage", "batch status"]],
  ["enrollment_stage", "Enrollment stage", "category", ["enrollment stage", "enrollment status", "admission stage", "admission status"]],
  ["upload_status", "Upload status", "category", ["upload status", "enrollment upload status", "certificate upload status", "jain certificate upload status", "uploaded"]],
  ["certification", "Certification type", "category", ["certification type", "certificate type", "certification", "course type", "program type"]],
  ["job_role", "Job role", "category", ["job role", "job role aligned with ssc", "ssc job role", "qualification pack", "qp name", "job role name"]],
  ["nsqf", "NSQF level", "category", ["nsqf level", "nsqf", "nsqf level aligned with job role"]],
  ["ekyc", "e-KYC status", "category", ["e kyc", "kyc", "kyc status", "e kyc status"]],
  ["ojt", "OJT status", "category", ["ojt", "ojt status", "year ojt", "1st year ojt", "2nd year ojt", "on job training", "on the job training"]],
  ["sent_ju", "Sent to Jain University", "category", ["sent to jain university", "1st sent to jain university", "2nd sent to jain university", "sent to university", "sent"]],
  ["exam_status", "Exam status", "category", ["exam status", "1st exam status", "2nd exam status", "examination status", "exam"]],
  ["certificate_status", "Certificate status", "category", ["certificate status", "exam certificate", "year exam certificate", "1st year exam certificate", "2nd year exam certificate", "certificate received", "certificate"]],
  ["lms", "LMS status", "category", ["lms", "lms status", "lms id", "lms login"]],
  ["nationality", "Nationality", "category", ["nationality", "citizenship"]],
  ["qualification", "Highest qualification", "category", ["qualification", "highest qualification", "student highest qualification", "educational qualification", "education", "last qualification"]],
  ["board", "Board", "category", ["board", "board name", "board of education", "exam board"]],
  ["bank", "Bank name", "category", ["bank name", "bank", "name of bank", "bank branch"]],
  ["passing_year", "Year of passing", "category", ["year of passing", "passing year", "pass out year", "passout year", "year of pass", "year passed"]],
  ["score", "Percentage or CGPA", "number", ["percentage", "total percentage", "total percentage or cgpa", "percentage or cgpa", "cgpa", "sgpa", "gpa", "aggregate", "aggregate percentage"]],
  ["marks", "Marks", "number", ["marks", "total marks", "marks obtained", "obtained marks", "year marks", "1st year marks", "2nd year marks", "score"]],
  ["grade", "Grade", "category", ["grade", "year grade", "1st year grade", "2nd year grade", "grade obtained"]],
  ["result", "Result", "category", ["result", "pass fail", "pass or fail", "final result", "exam result", "pass fail status"]],
  ["note", "Note", "text", ["remark", "remarks", "comment", "comments", "note", "notes", "feedback"]],
].map(([id, title, sort, words, secret = false, test]) => ({ id, title, sort, words: words.map(head), secret, test }));
const byId = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]));
const share = (list, f) => (list.length ? list.filter(f).length / list.length : 0);
/** One column: type, meaning and the evidence for it. `learned` maps a header to a meaning that an employee approved. */
function understand(name, values, { learned = {}, extra, fixed } = {}) {
  const kinds = new Uint8Array(values.length), n = new Array(9).fill(0); for (let i = 0; i < values.length; i++) n[(kinds[i] = kindOf(values[i], extra))]++;
  const filled = n[1] + n[2] + n[3] + n[4] + n[5], texts = [], sample = [], step = Math.max(1, Math.floor(filled / 1500)); let seen = 0;
  for (let i = 0; i < values.length; i++) { const k = kinds[i]; if (k === 1 || (k > 1 && k < 5)) if (seen++ % step === 0) { sample.push(show(values[i]).trim()); if (k === 1) texts.push(values[i].trim()); } }
  // Day first is the rule here. Month first only if the values prove it.
  let first = 0, second = 0; for (const t of texts) { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(t); if (m) { if (+m[1] > 12) first++; else if (+m[2] > 12) second++; } }
  const mdy = second > 0 && first === 0, asNumber = share(texts, (t) => parseNumber(t) !== null), asDate = share(texts, (t) => parseDate(t, mdy) !== null), solid = filled - n[5] || 1;
  let type = !filled ? "empty" : (n[3] + n[1] * asDate) / solid >= 0.7 ? "date" : (n[2] + n[1] * asNumber) / solid >= 0.7 ? "number" : n[4] / solid > 0.7 ? "flag" : "text";
  const h = head(name), why = [], found = new Map(), distinct = new Set(sample).size / (sample.length || 1), put = (id, s, reason) => { const o = found.get(id); if (!o) found.set(id, { score: s, why: [reason] }); else { o.score += s; o.why.push(reason); } };
  // A word of three letters, such as "dob" or "ojt", counts only as a whole word of the heading.
  const forms = [...new Set([h, core(name)].filter(Boolean))], fit = (w, x) => (w === x ? 1 : w.length > 2 && (" " + x + " ").includes(" " + w + " ") ? 0.62 + (0.25 * w.length) / x.length : w.length > 3 && x.length > 3 ? (similar(w, x) - 0.9) * 7 : 0);
  if (h) for (const c of CONCEPTS) { let best = 0, word = ""; for (const w of c.words) for (const x of forms) { const s = fit(w, x); if (s > best) { best = s; word = w; } } if (best > 0.12) put(c.id, best * 0.7, best === 1 ? `The heading "${name}" has this meaning.` : `The heading is similar to "${word}".`); }
  if (sample.length) for (const c of CONCEPTS) if (c.test) { const s = share(sample, TEST[c.test]); if (s > 0.6) put(c.id, s * (c.test === "pin" ? 0.25 : 0.6), Math.round(s * 100) + "% of the values have this form."); else if (found.has(c.id) && s < 0.2) { found.get(c.id).score -= 0.25; found.get(c.id).why.push("Few values have the usual form."); } }
  for (const [id, f] of found) { const s = byId[id].sort; if (type === "empty") f.score *= 0.9; else if (s === "date" ? type !== "date" : s === "money" || s === "number" ? type !== "number" : ((s === "category" || s === "name" || s === "text") && type === "date") || (["gst", "pan", "ifsc"].includes(id) && type === "number")) { f.score -= 0.35; f.why.push("The values are of another type."); } }
  const l = learned[h]; if (l && byId[l]) put(l, 1, "You approved this meaning before.");
  const list = [...found].map(([id, f]) => ({ id, title: byId[id].title, score: Math.max(0, Math.min(1, f.score)), why: f.why })).filter((f) => f.score > 0.2).sort((a, b) => b.score - a.score), top = list[0];
  let concept = top && top.score >= 0.4 ? top.id : "", trust = top ? (l === top.id || top.score >= 0.68 ? "sure" : top.score >= 0.4 ? "likely" : "unknown") : "unknown";
  if (trust === "sure" && list[1] && l !== top.id && top.score - list[1].score < 0.06) trust = "likely";
  if (fixed !== undefined) { concept = byId[fixed] ? fixed : ""; trust = "approved"; }
  const c = byId[concept]; why.push(...(fixed !== undefined ? ["You chose this meaning."] : top?.why || ["Nothing in the heading or the values shows a known meaning."]));
  // Long whole numbers that hardly repeat are identifiers even with an unknown heading. They are never added or averaged.
  const whole = type === "number" && share(sample, (t) => /^\d{7,}$/.test(t)) > 0.9 && distinct > 0.5 && c?.sort !== "money";
  const role = !filled ? "empty" : c?.sort === "serial" ? "serial" : c?.sort === "id" || whole ? "id" : type === "date" ? "date" : type === "number" ? (c?.sort === "category" ? "category" : "measure") : type === "flag" || c?.sort === "category" ? "category" : c?.sort === "name" ? "name" : c?.sort === "text" ? "text" : sample.length > 4 && new Set(sample).size <= Math.max(12, sample.length * 0.2) ? "category" : sample.length > 9 && distinct > 0.97 && share(sample, (t) => /\d/.test(t) && !/\s/.test(t)) > 0.9 ? "id" : "text";
  if (role === "id" || role === "serial") type = "text"; if (role === "category" && type === "number") type = "text";
  return { name, type, role, concept, title: c?.title || "", trust, why, secret: !!c?.secret, mdy, kinds, count: n, others: list.filter((x) => x.id !== concept).slice(0, 3).map(({ id, title, why: w }) => ({ id, title, why: w[0] })) };
}
/** Only the end of a private value is shown. */
const mask = (s) => { s = String(s); if (s.includes("@")) return s[0] + "•••" + s.slice(s.lastIndexOf("@")); return s.length < 5 ? "•".repeat(s.length) : "•".repeat(Math.min(8, s.length - 4)) + s.slice(-4); };
module.exports = { DAY, KIND, CONCEPTS, byId, TEST, parseNumber, parseDate, dateText, show, kindOf, isMissing, isError, norm, head, core, similar, understand, mask, digits };
