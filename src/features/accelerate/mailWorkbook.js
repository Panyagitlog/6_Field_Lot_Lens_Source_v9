// Bulk Mail creates only rectangular value tables. Use the same row encoder as
// desktop exports. SheetJS builds the package and supplies the fallback writer.
import { sheetCodec, FullReader, compatible } from "./sheet.js";
export function mailBytes(X, book) {
  const shell = X.utils.book_new();
  for (const name of book.SheetNames)
    X.utils.book_append_sheet(shell, X.utils.aoa_to_sheet([["header"]]), name);
  const zip = X.CFB.read(
    new Uint8Array(X.write(shell, { bookType: "xlsx", type: "array" })),
    { type: "array" },
  );
  const codec = sheetCodec(),
    decode = new TextDecoder(),
    encode = new TextEncoder();
  book.SheetNames.forEach((name, index) => {
    const sheet = book.Sheets[name],
      ref = sheet["!ref"] ?? "A1";
    if (
      !/^A1(?::[A-Z]{1,3}\d{1,7})?$/.test(ref) ||
      Object.keys(sheet).some((k) => k[0] === "!" && k !== "!ref")
    )
      throw new FullReader();
    const { r, c } = X.utils.decode_range(ref).e;
    if (r > 200000 || c > 255) throw new FullReader();
    const entry = X.CFB.find(
      zip,
      "/xl/worksheets/sheet" + (index + 1) + ".xml",
    );
    const xml = decode.decode(entry.content);
    if (!xml.includes('<dimension ref="A1"/>') || !xml.includes("<sheetData>"))
      throw new FullReader();
    const columns = Array.from({ length: c + 1 }, (_, j) =>
      X.utils.encode_col(j),
    );
    const blocks = [];
    for (let i = 1; i <= r + 1; i++) {
      codec.row(i);
      for (let j = 0; j <= c; j++) {
        const cell = sheet[columns[j] + i];
        if (cell?.f || cell?.l || cell?.z || cell?.s) throw new FullReader();
        if (!cell || cell.v == null) continue;
        if (cell.t === "s") codec.cell(j + 1, 0, 1, cell.v);
        else if (cell.t === "n" && Number.isFinite(cell.v))
          codec.cell(j + 1, 0, 2, cell.v);
        else if (cell.t === "b") codec.cell(j + 1, 0, 4, cell.v ? 1 : 0);
        else throw new FullReader();
      }
      if (codec.bytes > 128 * 1024) blocks.push(decode.decode(codec.flush()));
    }
    blocks.push(decode.decode(codec.flush()));
    const body = xml
      .replaceAll('ref="A1"', 'ref="' + ref + '"')
      .replace(
        /<sheetData>[\s\S]*?<\/sheetData>/,
        () => "<sheetData>" + blocks.join("") + "</sheetData>",
      );
    entry.content = encode.encode(body);
    entry.size = entry.content.length;
  });
  return new Uint8Array(X.CFB.write(zip, { type: "array", fileType: "zip" }));
}
export function saveMailBook(X, book, filename) {
  let data;
  if (!compatible())
    try {
      data = mailBytes(X, book);
    } catch {
      /* Unsupported sheet feature. */
    }
  if (!data) return X.writeFile(book, filename);
  const url = URL.createObjectURL(
    new Blob([data], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
