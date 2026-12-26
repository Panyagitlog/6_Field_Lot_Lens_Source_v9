"use strict";
// ExcelJS 4.4 adapter for the suite's table-only reports. Keep the library's
// metadata, styles, shared strings and relationships intact. It falls back for
// drawings, formulas and other unsupported records. No global prototype edits.
const {
  sheetCodec,
  compatible,
  FullReader,
} = require("../../src/features/accelerate/sheet.js");
function column(address) {
  let n = 0,
    i = 0;
  while (
    i < address.length &&
    address.charCodeAt(i) >= 65 &&
    address.charCodeAt(i) <= 90
  ) {
    n = n * 26 + address.charCodeAt(i++) - 64;
  }
  return n;
}
function rowsXml(xml, rows, codec) {
  xml.openNode("sheetData");
  const decoder = new TextDecoder();
  const flush = () => {
    if (codec.bytes) xml.writeXml(decoder.decode(codec.flush()));
  };
  for (const row of rows) {
    if (row.hidden || row.outlineLevel || row.collapsed) throw new FullReader();
    codec.row(row.number, row.height ?? 0, row.styleId ?? 0);
    for (const c of row.cells) {
      let type, value;
      switch (c.type) {
        case 0:
          if (!c.styleId) continue;
          type = 0;
          value = "";
          break;
        // Fold blank styled cells and merged placeholders into the same XML.
        case 1:
          type = 0;
          value = "";
          break;
        case 2:
          type = 2;
          value = c.value;
          break;
        case 3:
          type = c.ssId == null ? 1 : 3;
          value = c.ssId ?? c.value;
          break;
        case 4:
          type = 2;
          value =
            c.value.getTime() / 86400000 + 25569 - (c.date1904 ? 1462 : 0);
          break;
        case 9:
          type = 4;
          value = c.value ? 1 : 0;
          break;
        default:
          throw new FullReader();
      }
      if (type !== 0 && type !== 1 && !Number.isFinite(value))
        throw new FullReader();
      codec.cell(column(c.address), c.styleId ?? 0, type, value);
    }
    if (codec.bytes > 128 * 1024) flush();
  }
  flush();
  xml.closeNode();
}
async function reportBuffer(workbook, onPath) {
  const original = workbook.xlsx;
  if (!compatible() && typeof original.addWorksheets === "function") {
    try {
      const Worksheet = require("exceljs/lib/xlsx/xform/sheet/worksheet-xform");
      const codec = sheetCodec();
      const encoder = Object.create(original);
      let used = false;
      encoder.addWorksheets = async (zip, model) => {
        const xform = new Worksheet();
        xform.map.sheetData.render = (xml, rows) => rowsXml(xml, rows, codec);
        const entries = [];
        for (const ws of model.worksheets) {
          if (
            ws.rels?.length ||
            ws.comments?.length ||
            ws.media?.length ||
            ws.tables?.length
          )
            throw new FullReader();
          entries.push([
            xform.toXml(ws),
            { name: "xl/worksheets/sheet" + ws.id + ".xml" },
          ]);
        }
        for (const [xml, entry] of entries) zip.append(xml, entry);
        used = true;
      };
      const result = await encoder.writeBuffer();
      onPath?.(used ? "cpp" : "compat");
      return result;
    } catch {
      /* Rebuild from the workbook, never from partially written bytes. */
    }
  }
  onPath?.("compat");
  return original.writeBuffer();
}
module.exports = { reportBuffer };
