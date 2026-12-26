const path = require("node:path");
const { unique, workbook, norm } = require("./common.cjs");
const { day } = require("../payroll/rules.cjs");
const { convert, fill } = require("./letter.cjs");
const headers = [
  "Title",
  "Student Name",
  "Company Name",
  "Start Date",
  "End Date",
  "Issue Date",
];
function readLetters(file) {
  const x = require("xlsx"),
    book = require("../../src/features/accelerate/table.js").readTable(x,require("node:fs").readFileSync(file),file, { type:"buffer", cellDates: true, dense: true }),
    ws = book.Sheets[book.SheetNames[0]];
  const [h, ...rows] = x.utils.sheet_to_json(ws, {
    header: 1,
    blankrows: true,
    defval: "",
  });
  const columns = headers.map((label) => {
    const at = h.map(norm);
    if (at.filter((a) => a === norm(label)).length !== 1)
      throw Error("Expected exactly one " + label + " column.");
    return at.indexOf(norm(label));
  });
  return rows
    .map((row, i) => ({ number: i + 2, values: columns.map((c) => row[c]) }))
    .filter((r) => r.values.some((v) => String(v ?? "").trim()));
}
async function bulkLetters(
  { excel, output },
  ctx,
  render = async (data) => convert(await fill(null, data)),
) {
  const data = readLetters(excel),
    rows = [],
    labels = ["Excel row", "Student", "Status", "File or issue"];
  for (const { number, values } of data) {
    if (ctx.stopped()) break;
    const [title, student, company] = values
      .slice(0, 3)
      .map((v) => String(v ?? "").trim());
    try {
      const [start, end, issued] = [3, 4, 5].map((i) => {
        try {
          return day(values[i]);
        } catch {
          throw Error("Check " + headers[i]);
        }
      });
      const file = await unique(
        output,
        student + " - Experience Letter",
        "pdf",
        await render({ title, student, company, start, end, issued }),
      );
      rows.push([number, student, "COMPLETED", path.basename(file)]);
    } catch (e) {
      rows.push([
        number,
        student,
        "FAILED",
        /^Check |^Provide |^The training/.test(e.message)
          ? e.message
          : "Check Word or LibreOffice and the output folder.",
      ]);
    }
    ctx.progress({
      done: rows.length,
      total: data.length,
      text: "Generating WILP letters",
    });
  }
  await unique(
    output,
    "Experience Letter Report",
    "xlsx",
    await workbook(labels, rows, "Letters"),
  );
  return {
    rows,
    headers: labels,
    notes: [],
    summary: rows.filter((x) => x[2] === "COMPLETED").length + " PDFs saved",
  };
}
module.exports = { headers, bulkLetters, readLetters };
