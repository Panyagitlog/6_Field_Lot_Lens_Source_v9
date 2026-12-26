"use strict";
// Render only the data column. Two native Tesseract processes consume independent
// groups of cropped TIFF pages over stdin. No output file or trainee name is needed.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const edges = [
  184.94, 222.26, 276.29, 319.85, 399.17, 438.43, 550.51, 668.74, 712.29,
];
function rect(i, dpi) {
  const px = (n) => Math.round((n * dpi) / 72);
  return {
    x: px(214),
    y: px(edges[i] + 2),
    w: px(339),
    h: px(edges[i + 1] - edges[i] - 4),
  };
}
function args({ x, y, w, h }) {
  return ["-x", String(x), "-y", String(y), "-W", String(w), "-H", String(h)];
}
function unpack(raw, count) {
  const pages = raw.split("\f");
  if (pages.length !== count) throw Error("Incomplete OCR batch.");
  return pages.map((page) => page.trim());
}
function recognize(exe, image, options, dpi, psm, count) {
  return new Promise((resolve, reject) => {
    let inputError;
    const child = execFile(
      exe,
      [
        "stdin",
        "stdout",
        "-l",
        "eng",
        "--psm",
        String(psm),
        "--dpi",
        String(dpi),
        "-c",
        "classify_enable_learning=0",
      ],
      options,
      (error, output) => {
        if (error || inputError) return reject(Error("OCR batch failed."));
        try {
          resolve(unpack(output, count));
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin.on("error", () => {
      inputError = true;
    });
    child.stdin.end(image);
  });
}
async function readFields(
  file,
  indices,
  dpi,
  psm,
  env,
  { options, executable },
) {
  const rectangles = indices.map((i) => rect(i, dpi));
  const { x, y, w } = rectangles[0],
    last = rectangles.at(-1);
  const h = last.y + last.h - y;
  const { stdout } = await run(
    executable("pdftoppm", env),
    [
      "-f",
      "1",
      "-l",
      "1",
      "-r",
      String(dpi),
      ...args({ x, y, w, h }),
      "-singlefile",
      "-gray",
      file,
    ],
    { ...options(env), encoding: "buffer" },
  );
  const offset = stdout.length - w * h;
  if (
    offset < 1 ||
    offset > 80 ||
    stdout.toString("ascii", 0, offset).replaceAll("\r\n", "\n") !==
      "P5\n" + w + " " + h + "\n255\n"
  )
    throw Error("Unexpected raster format.");
  const { imageEngine } = require("../../src/features/accelerate/image.js");
  const cpp = imageEngine();
  const gray = stdout.subarray(offset);
  const groups = [[], []];
  rectangles.forEach((_, i) => groups[i % 2].push(i));
  const out = [];
  const pending = groups
    .filter((group) => group.length)
    .map(async (group) => {
      const ranges = group.map((i) => [rectangles[i].y - y, rectangles[i].h]);
      const tiff = cpp.tiff(gray, w, h, ranges, dpi);
      const pages = await recognize(
        executable("tesseract", env),
        tiff,
        options(env),
        dpi,
        psm,
        group.length,
      );
      group.forEach((index, i) => {
        out[indices[index]] = pages[i];
      });
    });
  const settled = await Promise.allSettled(pending);
  if (settled.some((r) => r.status === "rejected"))
    throw Error("Unsupported TIFF batch.");
  return out;
}
module.exports = { rect, args, readFields, unpack };
