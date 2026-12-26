"use strict";
// Synthetic inputs only. Names and numbers are fictional.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const sharp = require("sharp");
const temp = (n = "ws") => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-" + n + "-")));
const AADHAAR = "2345 6789 0124";
async function photo(w = 1200, h = 900, seed = 3) {
  const b = Buffer.alloc(w * h * 3);
  let s = seed;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const i = (y * w + x) * 3, n = (s >> 16) % 14;
    b[i] = (x * 255) / w + n; b[i + 1] = (y * 200) / h + n; b[i + 2] = 128 + 60 * Math.sin((x + y) / 40) + n;
  }
  return sharp(b, { raw: { width: w, height: h, channels: 3 } });
}
async function letter({ pages = 1, id = "DMCFSJU90001", name = "ARJUN TEST SAMPLE", photos = 0, extra = [], useObjectStreams = false } = {}) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const jpg = photos ? await (await photo()).jpeg({ quality: 95 }).toBuffer() : null;
  for (let i = 0; i < pages; i++) {
    const p = d.addPage([595.28, 841.89]);
    ["ENROLMENT LETTER", "Enrolment Number: " + id, "Student Name: " + name, "Aadhaar Number: " + AADHAAR, "Program Name: Diploma in Electronics", "Commencement: 05/03/2026", "Expected Completion: 04/03/2028", "Company Name: Test Motors", "Page marker " + (i + 1), ...extra].forEach((t, k) => p.drawText(t, { x: 60, y: 760 - k * 26, size: 13, font: f, color: rgb(0.05, 0.05, 0.1) }));
    if (photos) p.drawImage(await d.embedJpg(jpg), { x: 60, y: 60, width: 400, height: 300 });
  }
  return Buffer.from(await d.save({ useObjectStreams }));
}
async function job(data, { onMessage } = {}) {
  const stage = temp("stage"), events = [];
  let run;
  try {
    run = require("../../electron/workspace/child.cjs").runJob({ stage, keep: stage, ...data }, (m, p) => { events.push(m); onMessage?.(m, { postMessage: (x) => p.send(x, () => {}) }); });
    return { ...(await run.promise), events };
  } catch (e) { e.events = events; throw e; } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
const tool = (id, files, params, output) => job({ type: "tool", tool: id, files, params: require("../../electron/workspace/tools.cjs").params(id, params), output });
module.exports = { temp, photo, letter, job, tool, AADHAAR };
