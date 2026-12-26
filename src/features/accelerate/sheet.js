import wasm from "./sheet.wasm.js";
import { instantiate } from "./runtime.js";

const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export const compatible = () => globalThis.process?.env?.LOTLENS_COMPAT === "1";
export class FullReader extends Error {
  constructor() {
    super("Use full workbook reader.");
  }
}
function entity(source) {
  if (/_x[0-9a-f]{4}_/i.test(source)) throw new FullReader();
  return source.includes("&")
    ? source.replace(/&(?:amp;|apos;|lt;|gt;|quot;|#13;|#10;|#9;)?/g, (s) => {
        switch (s) {
          case "&amp;":
            return "&";
          case "&apos;":
            return "'";
          case "&lt;":
            return "<";
          case "&gt;":
            return ">";
          case "&quot;":
            return '"';
          case "&#13;":
            return "\r";
          case "&#10;":
            return "\n";
          case "&#9;":
            return "\t";
          default:
            throw new FullReader();
        }
      })
    : source;
}
export function sheetCodec() {
  const { api, base, buffer } = instantiate(wasm);
  let io,
    words,
    cursor = 0,
    anchor = 0,
    count = 0;
  function grow(n) {
    if (n > 16777216) throw RangeError("Oversized Excel block");
    if (!io || io.length < n) {
      const mem = buffer(Math.max(65536, n));
      io = new Uint8Array(mem, base);
      words = new Uint32Array(mem, base);
    }
  }
  function descriptor(a, b, c, d) {
    let i = cursor >> 2;
    words[i] = a;
    words[i + 1] = b;
    words[i + 2] = c;
    words[i + 3] = d;
    cursor += 16;
  }
  return {
    scan(bytes, visit) {
      if (!bytes.length) return;
      if (bytes.length > 4194304) throw new FullReader();
      const offset = (bytes.length + 3) & ~3;
      const max = Math.min(200000, Math.ceil(bytes.length / 7) + 2);
      const mem = buffer(offset + 24 * max);
      new Uint8Array(mem, base, bytes.length).set(bytes);
      const n = api.scan(base, bytes.length, base + offset, max);
      if (n < 0) throw new FullReader();
      const cells = new Uint32Array(mem, base + offset, 6 * n);
      for (let i = 0; i < cells.length; i += 6) {
        const kind = cells[i + 2],
          start = cells[i + 4],
          len = cells[i + 5];
        let v = len ? decode.decode(bytes.subarray(start, start + len)) : "";
        if (kind === 1) v = entity(v);
        if (
          kind === 2 &&
          (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v) ||
            !Number.isFinite(+v))
        )
          throw new FullReader();
        if (kind === 3 && !/^\d+$/.test(v)) throw new FullReader();
        if (kind === 4 && v !== "0" && v !== "1") throw new FullReader();
        visit(cells[i], cells[i + 1], kind, cells[i + 3], v);
      }
    },
    row(row, height = 0, style = 0) {
      if (!Number.isInteger(height) || height < 0 || height > 409)
        throw new FullReader();
      grow(cursor + 16);
      anchor = (cursor >> 2) + 3;
      descriptor(row, height, style, 0);
    },
    cell(column, style, kind, value) {
      const s = kind === 0 ? "" : String(value);
      grow(cursor + 20 + s.length * 3);
      const len = encode.encodeInto(s, io.subarray(cursor + 16)).written;
      descriptor(column, style, kind, len);
      cursor += (len + 3) & ~3;
      words[anchor]++;
      count++;
    },
    get bytes() {
      return cursor;
    },
    flush() {
      if (!cursor) return new Uint8Array();
      const capacity = Math.min(
        67108864,
        Math.max(1024, 6 * cursor + 48 * count),
      );
      const mem = buffer(cursor + capacity);
      const n = api.writeRows(base, cursor, base + cursor, capacity);
      if (n < 0) throw Error("Unable to encode the Excel rows.");
      const result = new Uint8Array(
        mem.slice(base + cursor, base + cursor + n),
      );
      new Uint8Array(mem, base, cursor + n).fill(0);
      cursor = count = 0;
      return result;
    },
  };
}

// Parse complete row blocks, including when a UTF-8 sequence, row or tag crosses
// a ZIP stream boundary. Do not silently return a partially decoded worksheet.
const startTag = encode.encode("<sheetData>"),
  endTag = encode.encode("</sheetData>");
const closeRow = encode.encode("</row>");
function indexOf(data, tag, from = 0) {
  let pos = data.indexOf(tag[0], from);
  while (pos !== -1 && pos <= data.length - tag.length) {
    let j = 1;
    while (j < tag.length && data[pos + j] === tag[j]) j++;
    if (j === tag.length) return pos;
    pos = data.indexOf(tag[0], pos + 1);
  }
  return -1;
}
export function sheetStream(codec, visit) {
  let rest = new Uint8Array(),
    started = false,
    ended = false,
    last = 0;
  const take = (row, col, kind, style, value) => {
    if (!col) {
      if (row <= last) throw new FullReader();
      last = row;
    }
    visit(row, col, kind, style, value);
  };
  return {
    push(chunk) {
      if (ended) return;
      let data = chunk;
      if (rest.length) {
        data = new Uint8Array(rest.length + chunk.length);
        data.set(rest);
        data.set(chunk, rest.length);
      }
      if (!started) {
        const i = indexOf(data, startTag);
        if (i < 0) {
          if (data.length > 1048576) throw new FullReader();
          rest = data;
          return;
        }
        const preamble = decode.decode(data.subarray(0, i));
        if (
          !preamble.includes("<worksheet ") ||
          /<!(?:DOCTYPE|ENTITY|--|\[CDATA)|<sheetData[\s/]/i.test(preamble)
        )
          throw new FullReader();
        started = true;
        data = data.subarray(i + startTag.length);
      }
      const end = indexOf(data, endTag);
      if (end !== -1) {
        codec.scan(data.subarray(0, end), take);
        rest = null;
        ended = true;
        return;
      }
      let k = data.length;
      while (k > 0) {
        k = data.lastIndexOf(60, k - 1);
        if (k < 0) break;
        if (
          k + 6 <= data.length &&
          data[k + 1] === 47 &&
          data[k + 2] === 114 &&
          data[k + 3] === 111 &&
          data[k + 4] === 119 &&
          data[k + 5] === 62
        ) {
          k += closeRow.length;
          codec.scan(data.subarray(0, k), take);
          rest = data.subarray(k);
          return;
        }
      }
      if (data.length > 1048576) throw new FullReader();
      rest = data;
    },
    finish() {
      if (!ended) throw new FullReader();
    },
  };
}
