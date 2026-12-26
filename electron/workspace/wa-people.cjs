"use strict";
// Reads a list of people for a bulk message from the first sheet of an Excel or CSV file. The file is never changed.
const fs = require("node:fs");
const MAX_PEOPLE = 200;
const fail = (m) => Object.assign(Error(m), { code: "INPUT" });
/** International number without +, or "". A ten-digit Indian mobile number gets 91. */
function phone(v) {
  const s = String(v ?? "").trim();
  if (!/^\+?[\d\s().-]+$/.test(s)) return "";
  let d = s.replace(/\D/g, "");
  if (s.startsWith("+") || d.startsWith("00")) { d = d.replace(/^00/, ""); return /^[1-9]\d{7,14}$/.test(d) && (!d.startsWith("91") || /^91[6-9]\d{9}$/.test(d)) ? d : ""; }
  d = d.replace(/^0(?=[6-9]\d{9}$)/, "");
  return /^[6-9]\d{9}$/.test(d) ? "91" + d : /^91[6-9]\d{9}$/.test(d) ? d : "";
}
function readPeople(file) {
  if (fs.statSync(file).size > 10 * 1048576) throw fail("The list is larger than 10 MB.");
  const X = require("xlsx");
  let book;
  try { book = X.read(fs.readFileSync(file), { type: "buffer", cellHTML: false }); } catch { throw fail("This file could not be read as an Excel or CSV list."); }
  const sheet = book.Sheets[book.SheetNames[0]],
    o = { header: 1, defval: "", blankrows: true, range: 0 },
    raw = sheet ? X.utils.sheet_to_json(sheet, { ...o, raw: true }) : [],
    shown = sheet ? X.utils.sheet_to_json(sheet, { ...o, raw: false }) : [];
  const isPhone = (h) => /whats\s*app|mobile|phone|contact\s*(no|num)|cell/i.test(h);
  const top = raw.slice(0, 20).findIndex((r) => r.some((c) => typeof c === "string" && isPhone(c)));
  if (top < 0) throw fail("No column with mobile numbers was found. Name the column “Mobile”.");
  const heads = raw[top].map((h) => String(h).replace(/[{}]/g, "").replace(/\s+/g, " ").trim()),
    p = heads.findIndex((h) => /whats\s*app/i.test(h)) >= 0 ? heads.findIndex((h) => /whats\s*app/i.test(h)) : heads.findIndex(isPhone),
    named = [/^(full |student |employee |candidate )?name$/i, /student.*name|employee.*name|candidate.*name/i, /name/i].map((re) => heads.findIndex((h, i) => i !== p && re.test(h))).find((i) => i >= 0) ?? -1,
    cols = heads.map((h, i) => [h, i]).filter(([h, i]) => h && i !== p && heads.indexOf(h) === i).slice(0, 30);
  const people = [], skipped = [], seen = new Set();
  for (let i = top + 1; i < raw.length; i++) {
    if (!raw[i]?.some((c) => String(c).trim())) continue;
    const no = phone(raw[i][p]);
    if (!no) { skipped.push({ row: i + 1, why: String(raw[i][p]).trim() ? "The mobile number is not valid" : "No mobile number" }); continue; }
    if (seen.has(no)) { skipped.push({ row: i + 1, why: "The number is already in the list" }); continue; }
    seen.add(no);
    const fields = Object.fromEntries(cols.map(([h, c]) => [h, String(shown[i]?.[c] ?? "").trim().slice(0, 300)]));
    people.push({ name: (named >= 0 && String(shown[i][named]).trim().slice(0, 150)) || "+" + no, phone: no, fields });
    if (people.length > MAX_PEOPLE) throw fail("The list has more than " + MAX_PEOPLE + " people. Split it into smaller lists.");
  }
  if (!people.length) throw fail("No valid mobile number was found in this list.");
  return { people, skipped: skipped.slice(0, 500), columns: cols.map(([h]) => h) };
}
module.exports = { readPeople, phone, MAX_PEOPLE };
