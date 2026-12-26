"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const { rect, args, readFields } = require("./batch-ocr.cjs");
function normalize(s) {
  return String(s ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/gu, "")
    .replace(/[\u2010-\u2015]/gu, "-")
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}
function compare(expected, ocr, embedded) {
  // Source PDF text is decisive about what was actually generated.
  // OCR disagreement is a recognition uncertainty, not a reason to reprint a correct PDF.
  if (normalize(expected) !== normalize(embedded)) return "PDF_MISMATCH";
  if (normalize(expected) !== normalize(ocr)) return "OCR_REVIEW";
  return "MATCH";
}
function executable(name, env = process.env) {
  return env["OJT_" + name.toUpperCase()] || name;
}
function options(env = process.env) {
  return {
    windowsHide: true,
    timeout: 90000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...env, OMP_THREAD_LIMIT: "1" },
  };
}
const checks = [
  ["tesseract", "--version"],
  ["pdftoppm", "-v"],
  ["pdftotext", "-v"],
];
async function diagnose(env = process.env) {
  const tools = [];
  for (const [name, arg] of checks) {
    try {
      const res = await run(executable(name, env), [arg], {
        ...options(env),
        timeout: 15000,
      });
      tools.push({
        name,
        ok: true,
        version: (res.stdout || res.stderr || "").split(/\r?\n/)[0].trim(),
      });
    } catch (err) {
      tools.push({
        name,
        ok: false,
        error:
          err.code === "ENOENT"
            ? "Executable not found"
            : String(err.message).slice(0, 240),
      });
    }
  }
  return { ready: tools.every((t) => t.ok), tools };
}
async function preflight(env = process.env) {
  const d = await diagnose(env);
  if (!d.ready) {
    const missing = d.tools
      .filter((t) => !t.ok)
      .map((t) => t.name)
      .join(", ");
    const err = new Error(
      `OCR tools unavailable: ${missing}. Install Tesseract and Poppler and restart Lot Lens.`,
    );
    err.code = "OCR_NOT_READY";
    err.details = d;
    throw err;
  }
  return d;
}
async function oneField(file, i, tmp, dpi, psm, env = process.env) {
  const crop = args(rect(i, dpi));
  const prefix = path.join(tmp, `field-${i}-${dpi}-${psm}`);
  await run(
    executable("pdftoppm", env),
    [
      "-f",
      "1",
      "-l",
      "1",
      "-r",
      String(dpi),
      ...crop,
      "-singlefile",
      "-gray",
      "-png",
      file,
      prefix,
    ],
    options(env),
  );
  const result = await run(
    executable("tesseract", env),
    [prefix + ".png", "stdout", "-l", "eng", "--psm", String(psm)],
    options(env),
  );
  return String(result.stdout || "").trim();
}
async function singlePass(file, indices, dpi, psm, env) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "ojt-field-"));
  const out = [];
  try {
    for (let n = 0; n < indices.length; n += 2) {
      const pair = await Promise.allSettled(
        indices.slice(n, n + 2).map(async (i) => {
          out[i] = await oneField(file, i, tmp, dpi, psm, env);
        }),
      );
      for (const r of pair) if (r.status === "rejected") throw r.reason;
    }
    return out;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
async function verify(file, values, attempt = 0, env = process.env) {
  const dpi = attempt ? 400 : 300;
  const indices = Array.from({ length: 8 }, (_, i) => i);
  const embedded = [];
  const readText = async () => {
    for (const i of indices) {
      const text = await run(
        executable("pdftotext", env),
        [
          "-f",
          "1",
          "-l",
          "1",
          "-r",
          String(dpi),
          ...args(rect(i, dpi)),
          "-layout",
          file,
          "-",
        ],
        options(env),
      );
      embedded[i] = String(text.stdout || "")
        .replace(/\f/g, "")
        .trim();
    }
  };
  async function read(indices, res, mode) {
    if (env.LOTLENS_COMPAT !== "1") {
      try {
        return await readFields(file, indices, res, mode, env, {
          options,
          executable,
        });
      } catch {
        /* Some Poppler/Tesseract installations lack TIFF/stdin support. */
      }
    }
    return singlePass(file, indices, res, mode, env);
  }
  const tasks = await Promise.allSettled([readText(), read(indices, dpi, 6)]);
  for (const r of tasks) if (r.status === "rejected") throw r.reason;
  const first = tasks[1].value;
  const results = indices.map((i) => {
    const expected = String(values[i] ?? "");
    return {
      index: i,
      expected,
      ocr: first[i],
      embedded: embedded[i],
      status: compare(expected, first[i], embedded[i]),
      ocrPass: dpi + "dpi / PSM 6",
    };
  });
  const redo = results.filter((f) => f.status === "OCR_REVIEW");
  if (redo.length) {
    const retry = await read(
      redo.map((f) => f.index),
      400,
      11,
    );
    for (const f of redo) {
      f.ocr = retry[f.index];
      f.status = compare(f.expected, f.ocr, f.embedded);
      f.ocrPass =
        f.status === "MATCH"
          ? "400dpi / PSM 11"
          : dpi + "dpi + 400dpi, unresolved";
    }
  }
  return results;
}
module.exports = {
  normalize,
  compare,
  verify,
  preflight,
  diagnose,
  executable,
  options,
};
