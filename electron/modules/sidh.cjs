"use strict";
const fs = require("node:fs/promises");
const { sheet, workbook, norm, unique } = require("./common.cjs");
// Same matching blocks as Python SequenceMatcher on short names.
function similarity(a, b) {
  a = String(a ?? "")
    .trim()
    .toUpperCase();
  b = String(b ?? "")
    .trim()
    .toUpperCase();
  if (!a || !b) return 0;
  function blocks(x, y) {
    let best = 0,
      ix = 0,
      iy = 0,
      prev = [];
    for (let i = 0; i < x.length; i++) {
      const next = [];
      for (let j = 0; j < y.length; j++)
        if (x[i] === y[j]) {
          const n = (next[j] = (prev[j - 1] || 0) + 1);
          if (n > best) {
            best = n;
            ix = i + 1 - n;
            iy = j + 1 - n;
          }
        }
      prev = next;
    }
    return best
      ? best +
          blocks(x.slice(0, ix), y.slice(0, iy)) +
          blocks(x.slice(ix + best), y.slice(iy + best))
      : 0;
  }
  return (2 * blocks(a, b)) / (a.length + b.length);
}
function parseResult(text) {
  const matches = [
    ...String(text)
      .replace(/\s+/g, " ")
      .matchAll(/\b(CAN_\d+)\b\s+(.+?)\s+(?:Male|Female|Other)\b/gi),
  ];
  if (matches.length === 1)
    return { can: matches[0][1], name: matches[0][2].trim() };
  if (
    !matches.length &&
    /\bno\s+(?:matching\s+)?(?:records|results|data|candidates)\b/i.test(text)
  )
    return null;
  throw Error("Ambiguous or unrecognized SIDH result. Check the portal.");
}
async function sidh({ excel, output, options: o }, ctx) {
  const { headers, rows } = sheet(excel);
  if (!headers[o.name] || !headers[o.mobile] || o.name === o.mobile)
    throw Error("Map the name and mobile columns separately.");
  const add = [
    "CAN ID",
    "SIDH Name",
    "Status",
    "Similarity",
    "Check notes",
  ].map((key) => {
    const idx = headers.findIndex((h) => norm(h) === norm(key));
    return idx >= 0 ? idx : headers.push(key) - 1;
  });
  const data = rows.map((row) => {
    const r = headers.map((_, i) => String(row[i] ?? ""));
    for (const i of add) r[i] = "";
    return r;
  });
  const log = await unique(
    output,
    "SIDH progress",
    "csv",
    Buffer.from("\ufeffExcel row,Status,CAN ID\r\n"),
  );
  const display = [],
    notes = [];
  let failures = 0;
  for (const [i, r] of data.entries()) {
    if (ctx.stopped()) break;
    const mobile = r[o.mobile].trim(),
      name = r[o.name].trim();
    let status = "",
      can = "",
      candidate = "",
      score = "",
      message = "";
    ctx.progress({
      text: "Checking row " + (i + 2),
      done: i,
      total: data.length,
    });
    if (!mobile) status = "MOBILE EMPTY";
    else if (!/^[\d \-()+]{7,20}$/.test(mobile)) status = "INVALID MOBILE";
    else {
      try {
        const found = parseResult(await ctx.request("lookup", mobile));
        failures = 0;
        if (found) {
          can = found.can;
          candidate = found.name;
          const ratio = similarity(name, candidate);
          score = (ratio * 100).toFixed(2) + "%";
          status = ratio >= 0.85 ? "MATCH" : "MISMATCH";
        } else status = "NOT REGISTERED";
      } catch (e) {
        status = "ERROR";
        message = e.message;
        failures++;
      }
    }
    [can, candidate, status, score, message].forEach((v, j) => (r[add[j]] = v));
    display.push([name, can, candidate, status, score, message]);
    await fs.appendFile(log, [i + 2, status, can].join(",") + "\r\n");
    if (failures >= 3) {
      notes.push(
        "Paused after three portal errors. Check your session and batch before retrying.",
      );
      break;
    }
  }
  for (const r of data.slice(display.length)) r[add[2]] = "NOT CHECKED";
  await unique(
    output,
    "SIDH results",
    "xlsx",
    await workbook(headers, data, "SIDH results"),
  );
  return {
    summary:
      display.length +
      " of " +
      data.length +
      " rows processed · " +
      display.filter((r) => r[3] === "MATCH").length +
      " matched",
    headers: ["Name", "CAN ID", "SIDH name", "Status", "Similarity", "Notes"],
    rows: display,
    notes,
  };
}
module.exports = { similarity, parseResult, sidh };
