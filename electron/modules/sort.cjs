"use strict";
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
const run = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { clean, folder, unique, sheet, workbook } = require("./common.cjs");
const id = (value) =>
  String(value ?? "")
    .replace(/\s/g, "")
    .toUpperCase();
function lookup(data, options) {
  const { code, company } = options;
  if (!data.headers[code] || !data.headers[company] || code === company)
    throw Error("Map the enrollment and company columns separately.");
  const map = new Map();
  for (const r of data.rows) {
    const k = id(r[code]),
      v = String(r[company] ?? "").trim();
    if (k && v) map.set(k, map.has(k) && map.get(k) !== v ? null : v);
  }
  return map;
}
function match(map, file) {
  const stem = id(path.parse(file).name),
    code = map.has(stem) ? stem : stem.split("_")[0];
  const company = map.get(code);
  return {
    code,
    company,
    reason:
      company === null
        ? "Conflicting companies in Excel"
        : company
          ? ""
          : "Enrollment code not found",
  };
}
async function ghostscript() {
  if (process.platform !== "win32") return "gs";
  const root = path.join(process.env.ProgramFiles || path.join(path.parse(process.execPath).root,"Program Files"), "gs");
  for (const v of (await fs.readdir(root).catch(() => [])).sort().reverse()) {
    const file = path.join(root, v, "bin", "gswin64c.exe");
    if (
      await fs.access(file).then(
        () => true,
        () => false,
      )
    )
      return file;
  }
  return "gswin64c.exe";
}
async function compress(file, bytes, quality) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "lotlens-gs-")),
    out = path.join(tmp, "compressed.pdf");
  try {
    const level = ["screen", "ebook", "printer", "prepress"].includes(quality)
      ? quality
      : "printer";
    await run(
      await ghostscript(),
      [
        "-dSAFER",
        "-dBATCH",
        "-dNOPAUSE",
        "-dQUIET",
        "-sDEVICE=pdfwrite",
        "-dPDFSETTINGS=/" + level,
        "-dDetectDuplicateImages=true",
        "-dCompressFonts=true",
        "-dDownsampleColorImages=true",
        "-dColorImageResolution=150",
        "-dDownsampleGrayImages=true",
        "-dGrayImageResolution=150",
        "-sOutputFile=" + out,
        "-f",
        file,
      ],
      { timeout: 90000, windowsHide: true },
    );
    const b = await fs.readFile(out);
    if (
      b.length >= bytes ||
      b.length < 8 ||
      b.toString("ascii", 0, 5) !== "%PDF-"
    )
      return null;
    return b;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
function csv(rows) {
  return (
    "\ufeff" +
    rows
      .map((row) =>
        row
          .map((v) => {
            let text = String(v ?? "");
            if (/^\s*[=+\-@]/.test(text)) text = "'" + text;
            return '"' + text.replace(/"/g, '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}
async function sort(job, ctx) {
  const { files, output, excel, options: o, preview } = job,
    map = lookup(sheet(excel), o),
    rows = [],
    notes = [],
    seen = new Set(),
    folders = new Map(),
    used = new Set(["_unmatched", "_review"]);
  const headers = [
    "Original file",
    "Enrollment",
    "Company",
    "Status",
    "Saved as",
    "Folder",
    "Name",
    "Original KB",
    "Final KB",
    "Compression",
    "Notes",
  ];
  if (!preview && o.compress) {
    try {
      await run(await ghostscript(), ["--version"], {
        windowsHide: true,
        timeout: 6000,
      });
    } catch {
      throw Error(
        "Install Ghostscript or switch off compression. No files were copied.",
      );
    }
  }
  let count = 0;
  for (const [i, file] of files.entries()) {
    if (ctx.stopped()) break;
    const base = path.basename(file),
      { code, company, reason } = match(map, file);
    let status = company ? "COMPLETED" : "UNMATCHED",
      stem = path.parse(file).name,
      original = 0,
      size = 0,
      name = "",
      comp = "Off",
      dest = "",
      target = "",
      note = reason;
    if (seen.has(code)) note += " Duplicate input code.";
    seen.add(code);
    let group = "_Unmatched";
    if (company && !folders.has(company)) {
      let v = clean(company, 85);
      for (let k = 2; used.has(v.toLowerCase()); k++)
        v = clean(company, 80) + " (" + k + ")";
      folders.set(company, v);
      used.add(v.toLowerCase());
    }
    if (company) group = folders.get(company);
    if (preview) {
      rows.push([
        base,
        code,
        company || "—",
        company ? "Matched" : "Review",
        note,
      ]);
      continue;
    }
    try {
      original = size = (await fs.stat(file)).size;
      ctx.progress({ done: i, total: files.length, text: base });
      if (company && o.rename) {
        try {
          const rec = await ctx.request(
            "extract",
            new Uint8Array(await fs.readFile(file)),
          );
          if (!rec?.name || !rec?.number || rec.uncertain) {
            status = "REVIEW";
            note += " Could not verify the extracted name and number.";
          } else if (id(rec.number) !== code) {
            status = "REVIEW";
            note += " Enrollment inside the PDF differs from the filename.";
            group = "_Review";
          } else {
            name = rec.name;
            stem = code + "_" + name.trim().replace(/\s+/g, "_");
          }
        } catch (e) {
          status = "REVIEW";
          note += " " + e.message;
        }
        if (status === "REVIEW") stem = code + "_OCR_REVIEW_REQUIRED";
      }
      if (ctx.stopped()) break;
      let bytes = file;
      if (company && o.compress) {
        try {
          const b = await compress(file, original, o.quality);
          if (b) {
            bytes = b;
            size = b.length;
            comp = "Compressed";
          } else comp = "Original smaller";
        } catch {
          comp = "Failed";
          note += " Original retained after compression failure.";
          status = "REVIEW";
        }
      }
      if (o.sort !== false) target = group;
      const dir = target ? await folder(output, target) : output;
      const result = await unique(
        dir,
        stem,
        "pdf",
        bytes,
        o.duplicates === "skip",
      );
      if (result) {
        dest = path.basename(result);
        count++;
      } else status = "SKIPPED";
    } catch (e) {
      note += " " + e.message;
      status = "FAILED";
    }
    rows.push([
      base,
      code,
      company || "",
      status,
      dest,
      target,
      name,
      Math.round(original / 1024),
      Math.round(size / 1024),
      comp,
      note.trim(),
    ]);
  }
  const issues = rows.filter(
    (r) => !["COMPLETED", "Matched"].includes(r[3]) || r.at(-1),
  );
  if (preview)
    return {
      summary:
        rows.length -
        rows.filter((r) => r[3] === "Review").length +
        " of " +
        rows.length +
        " filenames matched",
      headers: ["File", "Enrollment", "Company", "Match", "Notes"],
      rows,
      notes,
    };
  const summary = count + " PDFs saved · " + issues.length + " flagged";
  await unique(
    output,
    "Enrollment sorting report",
    "xlsx",
    await workbook(headers, rows, "Company sorting"),
  );
  await unique(
    output,
    "Sorting exceptions",
    "csv",
    Buffer.from(csv([headers, ...issues])),
  );
  await unique(
    output,
    "Sorting summary",
    "txt",
    Buffer.from(summary + "\r\n" + new Date().toISOString()),
  );
  return { summary, headers, rows, notes };
}
module.exports = { sort, match, lookup, compress };
