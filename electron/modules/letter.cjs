"use strict";
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
const { pathToFileURL } = require("node:url");
const run = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { unique } = require("./common.cjs");
const JSZip = require("jszip");
const { DOMParser, XMLSerializer } = require("@xmldom/xmldom");
const template = path.join(__dirname, "resources", "template.docx");
function validDate(s) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    throw Error("Check all three dates.");
  return s.split("-").reverse().join("/");
}
async function fill(file, o) {
  const { student, title, company, start, end, issued } = o;
  if (
    !["Mr.", "Ms."].includes(title) ||
    ![student, company].every(
      (x) =>
        typeof x === "string" &&
        x.trim() &&
        x.length <= 300 &&
        // eslint-disable-next-line no-control-regex -- Reject control characters in user data.
        !/[\x00-\x1f]/.test(x),
    )
  )
    throw Error("Provide a title, student name and company.");
  [start, end, issued].forEach(validDate);
  if (end < start)
    throw Error("The training end date precedes the start date.");
  const zip = await JSZip.loadAsync(await fs.readFile(file || template));
  if (
    Object.keys(zip.files).some((key) =>
      /vbaProject|\.bin$|embeddings\//i.test(key),
    )
  )
    throw Error("Use the standard macro-free WILP template.");
  for (const item of zip.file(/\.rels$/i)) {
    const rel = await item.async("string");
    if (
      /TargetMode=["']External["']/i.test(rel) &&
      /<Relationship\b(?=[^>]*TargetMode=["']External["'])(?![^>]*\/hyperlink["'])/i.test(
        rel,
      )
    )
      throw Error("Linked files are unsupported.");
  }
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml || /<!DOCTYPE|DDEAUTO|INCLUDETEXT|INCLUDEPICTURE/i.test(xml))
    throw Error("Use a standard WILP DOCX template.");
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const ps = Array.from(doc.getElementsByTagName("w:p"));
  function runs(re, min) {
    const p = ps.find((p) => re.test(p.textContent));
    const r = Array.from(p?.getElementsByTagName("w:r") || []);
    if (r.length < min)
      throw Error(
        "Template structure changed. Select the original WILP DOCX template.",
      );
    return (n, value) => {
      const t = r[n].getElementsByTagName("w:t")[0];
      if (!t) throw Error("The selected template is missing a text field.");
      t.setAttribute("xml:space", "preserve");
      t.textContent = value;
    };
  }
  const body = runs(/This is to certify that.*on-the-job training/is, 21);
  body(2, title + " ");
  body(3, student.trim());
  body(7, company.trim());
  body(8, "");
  body(9, ", ");
  body(16, validDate(start));
  body(19, validDate(end));
  const date = runs(/Date of Issued:/i, 5),
    d = new Date(issued),
    day = d.getUTCDate();
  date(1, String(day));
  date(
    2,
    day > 10 && day < 14
      ? "th"
      : { 1: "st", 2: "nd", 3: "rd" }[day % 10] || "th",
  );
  date(3, " ");
  date(
    4,
    d.toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
  );
  zip.file("word/document.xml", new XMLSerializer().serializeToString(doc));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
async function convert(bytes) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "lotlens-letter-"));
  const input = path.join(tmp, "letter.docx"),
    pdf = path.join(tmp, "letter.pdf");
  const opts = { timeout: 120000, windowsHide: true };
  try {
    await fs.writeFile(input, bytes);
    if (process.platform === "win32") {
      const script =
        "$ErrorActionPreference='Stop';$w=New-Object -ComObject Word.Application;$w.Visible=$false;$w.DisplayAlerts=0;$w.AutomationSecurity=3;try{$d=$w.Documents.Open($env:LOT_DOC,$false,$true,$false);$d.ExportAsFixedFormat($env:LOT_PDF,17)}finally{if($d){$d.Close(0)};$w.Quit()}";
      try {
        await run(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", script],
          { ...opts, env: { ...process.env, LOT_DOC: input, LOT_PDF: pdf } },
        );
        return await fs.readFile(pdf);
      } catch {
        /* LibreOffice is the alternative converter. */
      }
    }
    const binary =
      process.platform === "win32"
        ? path.join(
            process.env.ProgramFiles || path.join(path.parse(process.execPath).root,"Program Files"),
            "LibreOffice",
            "program",
            "soffice.exe",
          )
        : "soffice";
    const cmd = await fs.access(binary).then(
      () => binary,
      () => "soffice",
    );
    await run(
      cmd,
      [
        "-env:UserInstallation=" +
          pathToFileURL(path.join(tmp, "profile")).href,
        "--headless",
        "--convert-to",
        "pdf",
        "--outdir",
        tmp,
        input,
      ],
      opts,
    );
    return await fs.readFile(pdf);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
async function letter({ options: o, template: custom, output }, ctx) {
  ctx.progress({ done: 0, total: 2, text: "Filling the WILP template" });
  const bytes = await fill(custom, o);
  const doc = await unique(
    output,
    o.student.trim() + " - Experience Letter",
    "docx",
    bytes,
  );
  const rows = [[path.basename(doc), "DOCX", "Saved"]],
    notes = [];
  ctx.progress({ done: 1, total: 2, text: "Converting the letter to PDF" });
  if (o.pdf !== false && !ctx.stopped()) {
    try {
      const file = await unique(
        output,
        path.parse(doc).name,
        "pdf",
        await convert(bytes),
      );
      rows.push([path.basename(file), "PDF", "Saved"]);
    } catch {
      notes.push(
        "DOCX saved. PDF conversion failed. Check Microsoft Word or LibreOffice and available disk space.",
      );
    }
  }
  return {
    summary: rows.length === 2 ? "DOCX and PDF saved" : "DOCX saved",
    headers: ["File", "Format", "Status"],
    rows,
    notes,
  };
}
module.exports = { letter, fill, convert, template };
