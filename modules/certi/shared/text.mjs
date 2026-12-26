// Text normalisation and PDF.js text-item -> line grouping. Pure functions.

const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
// eslint-disable-next-line no-control-regex -- Reject control characters in user data.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** Normalise one line: unicode, quotes, dashes, whitespace. */
export function normalizeLine(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(ZERO_WIDTH, "")
    .replace(CONTROL, " ")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\r\f\v]+/g, " ")
    .trim();
}

/**
 * Turn any supported input into an array of `{ text, confidence }` lines with
 * empty lines removed. Accepts a string, string[] or {text, confidence}[].
 * Newlines inside a string are treated as line breaks; a flat string with no
 * newlines becomes a single line (the field parsers also search a flattened
 * view, so this is safe).
 */
export function prepareLines(input) {
  const out = [];
  const push = (text, confidence) => {
    const clean = normalizeLine(text);
    if (clean) out.push({ text: clean, confidence: Number.isFinite(confidence) ? confidence : null });
  };

  if (Array.isArray(input)) {
    for (const item of input) {
      if (item && typeof item === "object") push(item.text, item.confidence);
      else for (const part of String(item ?? "").split(/\r?\n/)) push(part, null);
    }
  } else if (input && typeof input === "object" && Array.isArray(input.lines)) {
    return prepareLines(input.lines);
  } else {
    for (const part of String(input ?? "").split(/\r?\n/)) push(part, null);
  }
  return out;
}

/** Normalise a whole text block: one clean line per row, blank lines dropped. */
export function normalizeCertificateText(input) {
  return prepareLines(input)
    .map((line) => line.text)
    .join("\n");
}

/** Flatten lines into one string and remember which line each offset is in. */
export function flatten(lines) {
  let flat = "";
  const starts = [];
  lines.forEach((line, index) => {
    if (index > 0) flat += " ";
    starts.push(flat.length);
    flat += line.text;
  });
  return {
    flat,
    lineAt(offset) {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return Math.max(0, lo);
    },
  };
}

/**
 * Group PDF.js text items into visual lines using their coordinates.
 *
 * PDF.js returns items in content-stream order, which is not guaranteed to be
 * reading order, and joining them with a space (the old behaviour) loses line
 * structure entirely. Here items are clustered by baseline (y), ordered
 * left-to-right, and joined with a space only where there is a real gap, so
 * split fragments such as "24JC" + "SV124770" are rejoined correctly.
 *
 * @param {Array<{str:string, transform:number[], width?:number, height?:number}>} items
 * @returns {Array<{text:string, y:number, x:number, size:number}>}
 */
export function buildLinesFromItems(items) {
  const cells = [];
  let pendingSpace = false;

  for (const item of items ?? []) {
    if (!item || typeof item.str !== "string" || !Array.isArray(item.transform)) continue;
    if (item.str.trim() === "") {
      pendingSpace = true;
      continue;
    }
    const size = Math.abs(item.height) || Math.abs(item.transform[3]) || 10;
    cells.push({
      str: item.str,
      x: item.transform[4],
      y: item.transform[5],
      width: Number.isFinite(item.width) ? item.width : item.str.length * size * 0.5,
      size,
      spaceBefore: pendingSpace || /^\s/.test(item.str),
    });
    pendingSpace = /\s$/.test(item.str);
  }

  cells.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const cell of cells) {
    const tolerance = Math.max(2, cell.size * 0.4);
    const line = lines.find((candidate) => Math.abs(candidate.y - cell.y) <= tolerance);
    if (line) {
      line.cells.push(cell);
      line.y = (line.y * (line.cells.length - 1) + cell.y) / line.cells.length;
    } else {
      lines.push({ y: cell.y, cells: [cell] });
    }
  }

  lines.sort((a, b) => b.y - a.y);

  return lines
    .map((line) => {
      line.cells.sort((a, b) => a.x - b.x);
      let text = "";
      let prev = null;
      for (const cell of line.cells) {
        if (prev) {
          const gap = cell.x - (prev.x + prev.width);
          const needsSpace = cell.spaceBefore || gap > Math.max(1.2, cell.size * 0.18);
          if (needsSpace && !/\s$/.test(text)) text += " ";
        }
        text += cell.str.trim() === cell.str ? cell.str : cell.str.replace(/\s+/g, " ");
        prev = cell;
      }
      const size = Math.max(...line.cells.map((c) => c.size));
      return { text: normalizeLine(text), y: line.y, x: line.cells[0].x, size };
    })
    .filter((line) => line.text.length > 0);
}
