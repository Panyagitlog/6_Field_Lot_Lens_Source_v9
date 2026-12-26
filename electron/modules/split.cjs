"use strict";
const fs = require("node:fs/promises"),
  path = require("node:path");
const { folder, unique } = require("./common.cjs");
const { PDFDocument } = require("pdf-lib");
function ranges(total, { mode, step, list }) {
  if (mode === "fixed") {
    const n = Number(step);
    if (!Number.isSafeInteger(n) || n < 1)
      throw Error("Enter a positive whole number of pages.");
    return Array.from({ length: Math.ceil(total / n) }, (_, i) => [
      i * n + 1,
      Math.min(total, (i + 1) * n),
    ]);
  }
  if (!["ranges", "pages"].includes(mode)) throw Error("Unknown split mode.");
  const pairs = String(list || "")
    .split(",")
    .map((part) => {
      const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m || +m[1] < 1 || +(m[2] || m[1]) < +m[1])
        throw Error("Use page numbers or ascending ranges, e.g. 1, 3-5, 7.");
      return [+m[1], Math.min(total, +(m[2] || m[1]))];
    })
    .filter(([a]) => a <= total);
  if (!pairs.length) throw Error("No selected pages exist in this PDF.");
  if (mode === "ranges") return pairs;
  const result = [];
  for (const pair of pairs.sort((a, b) => a[0] - b[0])) {
    const prev = result.at(-1);
    if (prev && pair[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], pair[1]);
    else result.push(pair);
  }
  return result;
}
async function part(pdf, start, end) {
  const dest = await PDFDocument.create();
  const pages = await dest.copyPages(
    pdf,
    Array.from({ length: end - start + 1 }, (_, i) => start + i - 1),
  );
  for (const p of pages) dest.addPage(p);
  return dest.save({ useObjectStreams: true });
}
async function split(job, ctx) {
  const { files, output, options: o } = job,
    notes = [],
    rows = [];
  let count = 0;
  const limit = Number(o.mb) * 1024 * 1024;
  if (o.mode === "size" && (!Number.isFinite(limit) || limit <= 0))
    throw Error("Enter a positive size in MB.");
  for (const [i, file] of files.entries()) {
    if (ctx.stopped()) break;
    const name = path.basename(file),
      base = path.parse(name).name;
    const first = count;
    try {
      const pdf = await PDFDocument.load(await fs.readFile(file), {
        updateMetadata: false,
      });
      const n = pdf.getPageCount(),
        pad = (x) => String(x).padStart(4, "0");
      if (!n) throw Error("Empty PDF.");
      const out = await folder(output, base);
      async function write(a, b, bytes) {
        if (ctx.stopped()) return;
        const suffix =
          a === b ? "_page_" + pad(a) : "_pages_" + pad(a) + "-" + pad(b);
        await unique(out, base.slice(0, 112) + suffix, "pdf", bytes);
        count++;
        ctx.progress({
          done: i + Math.min(b / n, 1),
          total: files.length,
          text: name + " · " + count + " PDFs saved",
        });
      }
      if (o.mode === "size") {
        for (let a = 1; a <= n && !ctx.stopped(); ) {
          let best = a,
            bytes = await part(pdf, a, a);
          if (bytes.length > limit)
            notes.push(name + " · page " + a + " alone exceeds the limit.");
          else {
            let high = Math.min(n, a + 1);
            while (high > best && !ctx.stopped()) {
              const test = await part(pdf, a, high);
              if (test.length > limit) {
                high--;
                break;
              }
              bytes = test;
              best = high;
              high = Math.min(n, a + 2 * (best - a + 1) - 1);
            }
            while (best < high && !ctx.stopped()) {
              const mid = Math.ceil((best + high) / 2),
                test = await part(pdf, a, mid);
              if (test.length <= limit) {
                best = mid;
                bytes = test;
              } else high = mid - 1;
            }
          }
          await write(a, best, bytes);
          a = best + 1;
        }
      } else {
        const plan = ranges(n, o);
        if (
          o.mode !== "fixed" &&
          String(o.list)
            .match(/\d+/g)
            .some((p) => Number(p) > n)
        )
          notes.push(
            name + " · some pages are outside 1–" + n + " and were omitted.",
          );
        for (const [a, b] of plan) {
          if (ctx.stopped()) break;
          await write(a, b, await part(pdf, a, b));
        }
      }
      rows.push([
        name,
        n,
        count - first,
        ctx.stopped() ? "Stopped" : "Completed",
      ]);
    } catch (e) {
      notes.push(name + " · " + e.message);
      rows.push([name, "—", count - first, "Failed"]);
    }
  }
  if (notes.length)
    await unique(output, "Split notes", "txt", Buffer.from(notes.join("\r\n")));
  return {
    summary: count + " PDFs saved",
    headers: ["Source", "Pages", "Files", "Status"],
    rows,
    notes,
  };
}
module.exports = { ranges, split };
