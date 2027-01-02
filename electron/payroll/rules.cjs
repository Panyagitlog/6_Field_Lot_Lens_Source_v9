"use strict";
const { norm } = require("../modules/common.cjs");
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const earnings = [
  "Stipend",
  "Arrears",
  "Extra Training Charges",
  "Sunday Working",
  "Other Earnings",
  "Additional Earnings",
];
const deductions = [
  "Canteen",
  "Bus",
  "Education Fee",
  "Other Deductions",
  "Recovery",
  "Additional Deduction",
];
const defaults = {
  company: "DMC FINISHING SCHOOL PVT LTD",
  address:
    "ST. CRISPIN'S HOME, 3RD FLOOR, RIGHT WING, NAL STOP, KARVE ROAD\nPUNE - 411004",
  logo: "DMCFS",
};
const fields = [
  [
    "code",
    "Trainee Code",
    "code",
    "employee code",
    "enrolment no",
    "student code",
    "trainee id",
  ],
  ["name", "Trainee Name", "student name", "employee name", "name"],
  ["client", "Client Name", "client"],
  ["site", "Site Name", "site", "plant", "location"],
  ["from", "Period From", "Stipend Period From", "from", "start date"],
  ["to", "Period To", "Stipend Period To", "to", "end date"],
  ["doj", "Date of Joining", "DOJ", "joining date"],
  ["designation", "Designation", "position"],
  ["days", "Month Days", "working days", "total days"],
  ["paid", "Payable Days", "paid days"],
  ["pan", "PAN Number", "pan", "pan no"],
  [
    "aadhaar",
    "Aadhaar Number",
    "aadhaar",
    "aadhar",
    "aadhar no",
    "aadhaar no",
    "aadhar number",
  ],
  ...earnings.flatMap((e, i) => [
    ["e" + (i + 1) + "n", "Earning " + (i + 1) + " Name", e + " name"],
    ["e" + (i + 1) + "p", "Earning " + (i + 1) + " Payable", e + " payable"],
    [
      "e" + (i + 1) + "a",
      "Earning " + (i + 1) + " Earned",
      e,
      e + " earned",
      e + " amount",
    ],
  ]),
  ...deductions.flatMap((d, i) => [
    ["d" + (i + 1) + "n", "Deduction " + (i + 1) + " Name", d + " name"],
    [
      "d" + (i + 1) + "a",
      "Deduction " + (i + 1) + " Amount",
      d,
      d + " deduction",
      d + " amount",
    ],
  ]),
  ["company", "Company Name", "issuer"],
  ["address", "Company Address", "address"],
  ["logo", "Company Logo", "logo"],
  ["payable", "Total Earnings Payable", "Total Payable"],
  ["earned", "Total Earnings Earned", "Total Earned"],
  ["deductions", "Total Deductions", "Deductions"],
  ["net", "Net Pay Amount", "Net Pay"],
];
const required = [
  "code",
  "name",
  "client",
  "site",
  "from",
  "to",
  "doj",
  "days",
  "paid",
  "designation",
];
const labels = Object.fromEntries(fields.map(([k, l]) => [k, l]));
const clean = (x) => String(x ?? "").trim();
function detect(h) {
  const cols = h.map(norm),
    map = {};
  for (const [key, ...names] of fields) {
    const index = names.map((n) => cols.indexOf(norm(n))).find((i) => i >= 0);
    if (index != null) map[key] = index;
  }
  return map;
}
function paise(value) {
  const s = clean(value).replace(/^(?:₹|INR)\s*/i, "");
  if (
    !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(
      s,
    )
  )
    throw Error("Invalid amount");
  const [a, b = ""] = s.replaceAll(",", "").split(".");
  const n = Number(a) * 100 + Number(b.padEnd(2, "0"));
  if (!Number.isSafeInteger(n) || n > 99999999999)
    throw Error("Amount out of range");
  return n;
}
const small =
  "ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN".split(
    " ",
  );
const tens =
  "ZERO TEN TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY".split(" ");
function cardinal(n) {
  if (n < 20) return small[n];
  if (n < 100)
    return tens[Math.floor(n / 10)] + (n % 10 ? "-" + small[n % 10] : "");
  for (const [unit, label] of [
    [1e7, "CRORE"],
    [1e5, "LAKH"],
    [1e3, "THOUSAND"],
    [100, "HUNDRED"],
  ]) {
    if (n >= unit)
      return (
        cardinal(Math.floor(n / unit)) +
        " " +
        label +
        (n % unit ? " " + cardinal(n % unit) : "")
      );
  }
}
function words(n) {
  return (
    "RUPEES " +
    cardinal(Math.floor(n / 100)) +
    (n % 100 ? " AND " + cardinal(n % 100) + " PAISE" : "") +
    " ONLY"
  );
}
function day(value) {
  if (value instanceof Date) value = value.toISOString().slice(0, 10);
  let s = clean(value);
  if (/^\d{5}$/.test(s) || typeof value === "number") {
    const n = Number(s);
    if (!Number.isInteger(n) || n < 61 || n > 110000)
      throw Error("Date out of range");
    return new Date((n - 25569) * 86400000).toISOString().slice(0, 10);
  }
  const m = s.match(/^(\d{1,4})[-/. ](\d{1,2}|[A-Za-z]{3,9})[-/. ](\d{1,4})$/);
  if (!m) throw Error("Invalid date");
  let [, d, mo, y] = m;
  if (d.length === 4) [d, y] = [y, d];
  if (/[a-z]/i.test(mo))
    mo = String(
      months.findIndex(
        (x) => x.toLowerCase() === mo.slice(0, 3).toLowerCase(),
      ) + 1,
    );
  const iso = [y, mo.padStart(2, "0"), d.padStart(2, "0")].join("-");
  if (
    !/^\d{4}-\d\d-\d\d$/.test(iso) ||
    +y < 1900 ||
    +y > 2200 ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso).toISOString().slice(0, 10) !== iso
  )
    throw Error("Invalid date");
  return iso;
}
function check(raw, id, logos) {
  const issues = [],
    r = {
      id,
      raw,
      issues,
      adds: [],
      subs: [],
    };
  for (const [key, label] of fields) {
    let val = clean(raw[key]) || defaults[key] || "";
    if (!val && required.includes(key)) issues.push("Missing " + label);
    if (
      ["#NO_RESULT", "#ERROR"].includes(val) ||
      val.length > (key === "address" ? 180 : 100) ||
      // eslint-disable-next-line no-control-regex -- reject forbidden XML controls in spreadsheet values
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(val)
    )
      issues.push("Check " + label);
    if (val && ["to", "from", "doj"].includes(key)) {
      try {
        val = day(val);
      } catch {
        issues.push("Invalid " + label);
      }
    }
    if (!/^[ed]\d/.test(key)) r[key] = val;
  }
  if (r.to < r.from) issues.push("Period ends before start");
  if (r.doj > r.to) issues.push("Joining date after period");
  if (
    !/^(?:[1-9]|[12]\d|3[01])(?:\.0+)?$/.test(r.days) ||
    !/^\d{1,2}(?:\.\d{1,2})?$/.test(r.paid) ||
    Number(r.paid) > Number(r.days)
  )
    issues.push("Check attendance");
  if (r.pan && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(r.pan)) issues.push("Invalid PAN");
  r.aadhaar = r.aadhaar.replace(/[ -]/g, "");
  if (r.aadhaar && !/^\d{12}$/.test(r.aadhaar)) issues.push("Invalid Aadhaar");
  if (!logos.includes(r.logo)) issues.push("Choose a registered company logo");
  const amt = (k) => {
    if (!clean(raw[k])) return null;
    try {
      return paise(raw[k]);
    } catch {
      issues.push("Invalid " + labels[k]);
      return null;
    }
  };
  for (let i = 1; i <= 6; i++) {
    const p = amt("e" + i + "p"),
      a = amt("e" + i + "a"),
      d = amt("d" + i + "a");
    if (p !== null || a !== null || clean(raw["e" + i + "n"])) {
      if (a === null)
        issues.push("Enter earned amount " + i + " (use 0 if unpaid)");
      r.adds.push([clean(raw["e" + i + "n"]) || earnings[i - 1], p, a]);
    }
    if (d !== null || clean(raw["d" + i + "n"])) {
      if (d === null) issues.push("Enter deduction amount " + i);
      r.subs.push([clean(raw["d" + i + "n"]) || deductions[i - 1], d]);
    }
  }
  if (!r.adds.length) issues.push("Missing earnings");
  for (const key of ["payable", "earned", "deductions", "net"]) {
    if (!clean(raw[key])) issues.push("Enter " + labels[key]);
    r[key] = amt(key);
  }
  r.status = issues.length ? "Invalid" : "Ready";
  return r;
}
function identity(r) {
  if (!r.code || !r.from || !r.to) return null;
  return JSON.stringify(
    [r.company, r.code, r.from, r.to].map((s) =>
      s.normalize("NFKC").toUpperCase(),
    ),
  );
}
function checkAndIndex(data, id, logos) {
  const r = check(data, id, logos);
  r.identity = identity(r);
  return r;
}
function classify(records) {
  const index = new Map();
  for (const r of records) {
    if (!r.identity) continue;
    const existing = index.get(r.identity);
    if (!existing) index.set(r.identity, r);
    else
      for (const m of [existing, r]) {
        if (m.status === "Duplicate") continue;
        m.status = "Duplicate";
        m.issues.push("Duplicate company, trainee code and period");
      }
  }
  return records;
}
function validate(input, logos = ["DMCFS"]) {
  return classify(input.map((x, i) => checkAndIndex(x, i, logos)));
}
// Only the old and new identity groups can be affected by changing a single record.
// Commit the delta after successful validation, then send only safe summaries to the UI.
function revise(records, id, data, logos = ["DMCFS"]) {
  if (!records[id]) throw Error("Choose a valid row.");
  const current = records[id],
    next = checkAndIndex(data, id, logos),
    changed = [next];
  for (const row of records) {
    if (row.id === id || !row.identity) continue;
    if (row.identity === current.identity || row.identity === next.identity)
      changed.push(checkAndIndex(row.raw, row.id, logos));
  }
  classify(changed);
  for (const r of changed) records[r.id] = r;
  return { changes: changed.map(brief), summary: summary(records) };
}
function summary(rows) {
  const result = {
    total: rows.length,
    Ready: 0,
    Invalid: 0,
    Duplicate: 0,
    earned: 0,
    deductions: 0,
    net: 0,
    payable: 0,
  };
  for (const r of rows) {
    result[r.status]++;
    if (r.status === "Ready")
      for (const k of ["earned", "deductions", "net", "payable"])
        result[k] += r[k];
  }
  return result;
}
function masked(k, s) {
  return (k === "pan" || k === "aadhaar") && s
    ? "•••• " + (s.length > 4 ? s.slice(-4) : "")
    : s;
}
function brief(r) {
  const {
    id,
    code,
    name,
    client,
    site,
    company,
    paid,
    net,
    earned,
    deductions,
    status,
    issues,
    from,
    to,
  } = r;
  return {
    id,
    code,
    name,
    client,
    site,
    company,
    paid,
    net,
    earned,
    deductions,
    status,
    issues,
    from,
    to,
  };
}
function sample(i) {
  const names = [
    "Aditi Joshi",
    "Rohan Patil",
    "Sneha Rao",
    "Aman Shah",
    "Mira Kale",
    "Arjun Nair",
    "Isha Verma",
    "Kunal Deshmukh",
    "Neha Kulkarni",
    "Vikram Patil",
  ];
  return {
    ...defaults,
    code: String(i + 1).padStart(6, "0"),
    name: names[i % 10] + (i >= 10 ? " " + (i + 1) : ""),
    site: ["Pune", "Chakan", "Talegaon", "Nashik"][i % 4],
    client: ["Example Motors", "Sample Engineering", "Demo Industries"][i % 3],
    from: "2026-09-26",
    to: "2026-10-25",
    doj: "2025-06-01",
    designation: "TRAINEE",
    days: "30",
    paid: String(28 - (i % 4)),
    e1n: "STIPEND",
    e1p: "19334",
    e1a: String(18045 + ((i * 43) % 3600)),
    e2n: "ARREARS",
    e2a: "1933",
    e3n: "EXTRA TRAINING CHARGES",
    e3a: "2271",
    e4n: "SUNDAY WORKING",
    e4a: "1289",
    d1n: "CANTEEN DEDUCTION",
    d1a: "100",
    d2n: "BUS DEDUCTION",
    d2a: "100",
    d3n: "EDUCATION FEE",
    d3a: "300",
    payable: "19334",
    earned: String(23538 + ((i * 43) % 3600)),
    deductions: "500",
    net: String(23038 + ((i * 43) % 3600)),
  };
}
const modes = [
  "template",
  "errors",
  "register",
  "individual",
  "combined",
  "company",
  "site",
  "zip",
  "print",
];
module.exports = {
  revise,
  modes,
  detect,
  fields,
  defaults,
  earnings,
  deductions,
  labels,
  required,
  paise,
  words,
  day,
  validate,
  summary,
  sample,
  brief,
  masked,
  months,
};
