import { sheetStream, sheetCodec, compatible, FullReader } from "./sheet.js";
const utf8 = new TextDecoder("utf-8", { fatal: true });
const readText = (book, key) => utf8.decode(book.files[key].content);
function table(XLSX, book, source, opts, codec) {
  const sheet = opts.dense ? [] : {};
  if (
    new TextDecoder()
      .decode(source.subarray(0, 1024))
      .includes(
        '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"',
      )
  ) {
    source = new TextEncoder().encode(
      utf8.decode(source).replace(/<(\/?)x:/g, "<$1"),
    );
  }
  const preamble = new TextDecoder().decode(source.subarray(0, 65536));
  const original = preamble.match(
    /<dimension ref="([A-Z]+\d+(?::[A-Z]+\d+)?)"\s*\/>/,
  )?.[1];
  const range = { s: { r: Infinity, c: Infinity }, e: { r: -1, c: -1 } };
  const formatted = new Map();
  const stream = sheetStream(codec, (row, col, kind, style, value) => {
    if (!kind) return;
    const r = row - 1,
      c = col - 1;
    if (r >= 200000 || c > 512) throw new FullReader();
    const fmt =
      book.Styles?.CellXf?.[style]?.numFmtId ?? (style === 0 ? 0 : undefined);
    if (fmt == null) throw new FullReader();
    let z = formatted.get(fmt);
    if (z === undefined) {
      z = book.SSF?.[fmt] ?? XLSX.SSF.get_table()[fmt];
      if (!z) throw new FullReader();
      formatted.set(fmt, z);
    }
    let cell;
    if (kind === 2) {
      if (
        XLSX.SSF.is_date(z) &&
        (opts.cellDates || book.Workbook?.WBProps?.date1904)
      )
        throw new FullReader();
      cell = { t: "n", v: +value, w: XLSX.SSF.format(z, +value) };
    } else if (kind === 4) {
      cell = { t: "b", v: value === "1", w: value === "1" ? "TRUE" : "FALSE" };
    } else {
      const s = kind === 3 ? book.Strings?.[+value]?.t : value;
      if (
        typeof s !== "string" ||
        (z !== "General" && z !== "@" && XLSX.SSF.format(z, s) !== s)
      )
        throw new FullReader();
      cell = { t: "s", v: s, w: s };
    }
    if (opts.cellNF) cell.z = z;
    if (opts.dense) (sheet[r] ??= [])[c] = cell;
    else sheet[XLSX.utils.encode_cell({ r, c })] = cell;
    range.s.r = Math.min(r, range.s.r);
    range.s.c = Math.min(c, range.s.c);
    range.e.r = Math.max(r, range.e.r);
    range.e.c = Math.max(c, range.e.c);
  });
  for (let i = 0; i < source.length; i += 65536)
    stream.push(source.subarray(i, i + 65536));
  stream.finish();
  if (original) sheet["!ref"] = original;
  else if (range.e.r >= 0) sheet["!ref"] = XLSX.utils.encode_range(range);
  return sheet;
}

// SheetJS resolves workbook styles, shared strings and relationships. C++ handles
// the hot loop over flat row XML. Reject the entire fast read on complex input.
export function readTable(XLSX, bytes, filename, opts = {}, onPath) {
  if (
    !compatible() &&
    /\.xlsx$/i.test(filename) &&
    bytes.byteLength <= 40 * 1024 * 1024
  ) {
    try {
      const b = XLSX.read(bytes, {
        ...opts,
        sheets: [],
        bookFiles: true,
        cellNF: true,
      });
      const rels = readText(b, "xl/_rels/workbook.xml.rels");
      const targets = new Map();
      for (const [tag] of rels.matchAll(/<Relationship\s[^>]+\/>/g)) {
        const id = tag.match(/\bId="([^"]+)"/)?.[1];
        const t = tag.match(
          /\bTarget="(?:\/xl\/)?(worksheets\/sheet\d+\.xml)"/,
        )?.[1];
        if (t && id) {
          if (targets.has(id)) throw new FullReader();
          targets.set(id, "xl/" + t);
        }
      }
      const codec = sheetCodec();
      if (!b.SheetNames?.length || b.SheetNames.length !== targets.size)
        throw new FullReader();
      const sheets = Object.create(null);
      for (const s of b.Workbook.Sheets) {
        const source = b.files[targets.get(s.id)]?.content;
        if (!source || source.byteLength > 48 * 1024 * 1024)
          throw new FullReader();
        sheets[s.name] = table(XLSX, b, source, opts, codec);
      }
      if (b.SheetNames.some((n) => !sheets[n])) throw new FullReader();
      onPath?.("cpp");
      return { SheetNames: b.SheetNames, Sheets: sheets };
    } catch {
      /* Retry the whole workbook with the format-aware reader. */
    }
  }
  onPath?.("compat");
  return XLSX.read(bytes, opts);
}
