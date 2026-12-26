"use strict";
const {
  sheetCodec,
  compatible,
} = require("../../src/features/accelerate/sheet.js");
// ExcelJS still owns the workbook, styles, headings, filter, merged cells, Guide
// and ZIP stream. The body is the last content written before sheet.commit().
function payrollBody(book, ws, headers, fieldCount, font, fill) {
  if (
    compatible() ||
    !ws.startedData ||
    typeof book.styles?.addStyleModel !== "function" ||
    !ws.stream?.write ||
    typeof WebAssembly === "undefined"
  )
    return null;
  let codec;
  try {
    codec = sheetCodec();
  } catch {
    return null;
  }
  const blank = headers.map((_, i) =>
    book.styles.addStyleModel(ws.getColumn(i + 1).style, 0),
  );
  const style = [0, 1].map((parity) =>
    headers.map((_, i) => {
      const s = {
        ...ws.getColumn(i + 1).style,
        font: font(i >= fieldCount ? "0F172A" : "164D88"),
      };
      if (parity) s.fill = fill("F0F5F9");
      if (i === 43) s.alignment = { wrapText: true, vertical: "middle" };
      return book.styles.addStyleModel(s, 3);
    }),
  );
  const flush = () => {
    if (codec.bytes) ws.stream.write(Buffer.from(codec.flush().buffer));
  };
  function add(i, cells) {
    codec.row(i + 3, 28);
    const rowStyle = style[i % 2];
    for (let j = 0; j < cells.length; j++) {
      const v = cells[j];
      if (v == null) {
        if (blank[j]) codec.cell(j + 1, blank[j], 0, "");
        continue;
      }
      if (typeof v === "number" && !Number.isFinite(v))
        throw Error("Invalid register value.");
      codec.cell(j + 1, rowStyle[j], typeof v === "number" ? 2 : 1, v);
    }
    if (codec.bytes >= 128 * 1024) flush();
  }
  return { add, flush };
}
module.exports = { payrollBody };
