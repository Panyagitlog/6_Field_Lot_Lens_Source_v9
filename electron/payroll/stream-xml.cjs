"use strict";
// Worksheet cells stay in bounded blocks. Only shared strings and format IDs
// are retained. The caller reruns complex files through the full ExcelJS path.
const {
  sheetStream,
  sheetCodec,
  FullReader,
} = require("../../src/features/accelerate/sheet.js");
const { SaxesParser } = require("saxes");
const { openPromise } = require("yauzl");

async function streamRows(file, start) {
  const zip = await openPromise(file, { autoClose: false });
  try {
    const files = new Map(),
      order = [],
      targets = new Map(),
      formats = new Map(),
      styles = [],
      strings = [];
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      total += entry.uncompressedSize;
      if (
        total > 160 * 1024 * 1024 ||
        files.size >= 3000 ||
        /vbaProject\.bin$/i.test(entry.fileName)
      )
        throw Error("Workbook too large or contains macros.");
      if (files.has(entry.fileName)) throw Error("Duplicate workbook parts.");
      files.set(entry.fileName, entry);
    }
    async function metadata(name, open, close, text) {
      if (!files.has(name)) throw new FullReader();
      const stream = await zip.openReadStreamPromise(files.get(name));
      const sax = new SaxesParser(),
        decoder = new TextDecoder("utf-8", { fatal: true });
      sax.on("doctype", () => {
        throw Error("Unsupported workbook metadata.");
      });
      sax.on("opentag", (tag) => open(tag.name, tag.attributes));
      if (close) sax.on("closetag", (tag) => close(tag.name));
      if (text) sax.on("text", text);
      sax.on("cdata", () => {
        throw new FullReader();
      });
      for await (const chunk of stream)
        sax.write(decoder.decode(chunk, { stream: true }));
      sax.write(decoder.decode()).close();
    }
    let date1904 = false;
    await metadata("xl/workbook.xml", (n, a) => {
      if (n === "workbookPr") date1904 = ["1", "true"].includes(a.date1904);
      if (n === "sheet") order.push({ name: a.name, id: a["r:id"] });
    });
    await metadata("xl/_rels/workbook.xml.rels", (n, a) => {
      if (n === "Relationship" && /\/worksheet$/.test(a.Type)) {
        if (
          !/^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(a.Target) ||
          a.TargetMode === "External"
        )
          throw new FullReader();
        targets.set(a.Id, "xl/" + a.Target.replace(/^\/xl\//, ""));
      }
    });
    if (!order.length || order.length !== targets.size || order.length > 100)
      throw new FullReader();
    if (files.has("xl/styles.xml")) {
      let active = false;
      await metadata(
        "xl/styles.xml",
        (n, a) => {
          if (n === "numFmt") formats.set(+a.numFmtId, a.formatCode);
          if (n === "cellXfs") active = true;
          if (n === "xf" && active) styles.push(+(a.numFmtId || 0));
          if (styles.length > 65536 || formats.size > 65536)
            throw new FullReader();
        },
        (n) => {
          if (n === "cellXfs") active = false;
        },
      );
    }
    if (files.has("xl/sharedStrings.xml")) {
      let value = "",
        inText = false,
        chars = 0;
      await metadata(
        "xl/sharedStrings.xml",
        (n) => {
          if (n === "si") value = "";
          if (n === "t") inText = true;
          if (n === "rPh" || n === "r") throw new FullReader();
        },
        (n) => {
          if (n === "t") inText = false;
          if (n === "si") {
            if (/_x[0-9a-f]{4}_/i.test(value)) throw new FullReader();
            if ((chars += value.length) > 20000000 || strings.length >= 1000000)
              throw Error("Too much shared text.");
            strings.push(value);
          }
        },
        (t) => {
          if (inText) value += t;
        },
      );
    }
    const codec = sheetCodec();
    const numFmt = styles.map((id) => {
      const fmt = formats.get(id);
      if ([0, 1, 2, 3, 4, 37, 38, 39, 40, 49].includes(id)) return 0;
      if (/^0{2,64}$/.test(fmt)) return fmt.length;
      if (fmt === "#,##0.00;[Red](#,##0.00);0.00") return 0;
      if (
        (id >= 14 && id <= 22) ||
        /^(?:dd?[-/]mm?[-/]yyyy|yyyy-mm-dd|mm?[-/]dd?[-/]yyyy)$/i.test(fmt)
      )
        return -2;
      // Other accounting and locale-specific masks use ExcelJS.
      return -1;
    });
    for (const { name, id } of order) {
      const entry = files.get(targets.get(id));
      if (!entry || !name) throw new FullReader();
      const add = start(name);
      let n = 0,
        values;
      const parser = sheetStream(codec, (row, col, kind, style, v) => {
        if (!col) {
          if (n) add(values, n);
          values = [];
          n = row;
          return;
        }
        if (col > 256) throw Error("Limit sheets to 256 columns.");
        if (!kind) return;
        if (kind === 3) {
          v = strings[+v];
          if (v == null) throw new FullReader();
        } else if (kind === 2) {
          const pad = numFmt[style] ?? (style === 0 ? 0 : -1);
          if (pad === -2) {
            const ms = Math.round(
              (+v - 25569 + (date1904 ? 1462 : 0)) * 24 * 3600 * 1000,
            );
            if (!Number.isFinite(ms) || Math.abs(ms) > 8640000000000000)
              throw new FullReader();
            v = new Date(ms).toISOString().slice(0, 10);
          } else {
            if (pad < 0) throw new FullReader();
            v = String(+v).padStart(pad, "0");
          }
        } else if (kind === 4) v = v === "1" ? "true" : "false";
        values[col - 1] = v;
      });
      for await (const chunk of await zip.openReadStreamPromise(entry))
        parser.push(chunk);
      parser.finish();
      if (n) add(values, n);
    }
  } finally {
    zip.close();
  }
}
module.exports = { streamRows, FullReader };
