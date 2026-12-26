import assert from "node:assert/strict";
import { test } from "node:test";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import batch from "../../electron/ojt/batch-ocr.cjs";
import engine from "../../electron/ojt/engine.cjs";
import v from "../../electron/ojt/verify.cjs";
import { jsPDF } from "jspdf";
import { makeDeps, makeOcrEngine } from "../helpers/env.mjs";
import { rasterisePdf } from "../helpers/scan.mjs";
import { extractFromPdf } from "../../src/features/pdf-processing/pipeline.js";
import { imageEngine } from "../../src/features/accelerate/image.js";

test("Field boundaries never shift when the output lacks separators", () => {
  assert.deepEqual(batch.unpack("a\f\fb\f", 4), ["a", "", "b", ""]);
  assert.throws(() => batch.unpack("a\fb", 3));
  assert.throws(() => batch.unpack("a\fb\fc\f", 3));
});
test(
  "C++ TIFF crops keep blank regions, compare every field and detect a wrong PDF",
  { timeout: 120000 },
  async (t) => {
    if (!(await v.diagnose()).ready) {
      t.skip("Tesseract and Poppler are required.");
      return;
    }
    const root = await mkdtemp(path.join(os.tmpdir(), "lotlens-ojt-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = path.join(root, "demo.pdf");
    const values = [
      "Aarav Patil",
      "",
      "DMCFSJU90001",
      "Production - Trainee",
      "01/06/2026 to 30/11/2026",
      "",
      "Demo Manufacturing Pvt. Ltd.",
      "Demo Supervisor",
    ];
    await writeFile(file, await engine.render(values));
    const first = await batch.readFields(
      file,
      [0, 1, 2, 3, 4, 5, 6, 7],
      300,
      6,
      process.env,
      v,
    );
    assert.equal(first[1], "");
    assert.equal(first[5], "");
    assert.equal(first[0], values[0]);
    assert.equal(first[2], values[2]);
    const expected = values.slice();
    expected[2] = "DMCFSJU90002";
    const a = await v.verify(file, expected);
    assert.equal(a[2].status, "PDF_MISMATCH");
    const b = await v.verify(file, expected, 0, {
      ...process.env,
      LOTLENS_COMPAT: "1",
    });
    assert.deepEqual(a, b);
  },
);
test(
  "Enrollment uses C++ preparation on scanned documents and skips image work on a complete digital letter",
  { timeout: 120000 },
  async (t) => {
    const source = new jsPDF({ unit: "pt", format: [500, 350] });
    source.setFont("helvetica", "normal");
    source.setFontSize(16);
    source.text(
      [
        "Enrolment Number: DMCFSJU27345",
        "Student Name: AARAV PATIL",
        "Program Name: Manufacturing Technology",
      ],
      32,
      68,
      { lineHeightFactor: 2 },
    );
    const raw = new Uint8Array(source.output("arraybuffer"));
    const cpp = imageEngine(),
      ocr = makeOcrEngine();
    t.after(() => ocr.terminate());
    let calls = 0;
    ocr.prepare = (canvas, options) => {
      calls++;
      const img = canvas
        .getContext("2d")
        .getImageData(0, 0, canvas.width, canvas.height);
      return {
        image: img,
        value: cpp.process(img.data, img.width, img.height, options),
      };
    };
    const deps = makeDeps({ ocr }),
      settings = {
        requiredKeys: ["enrolmentNumber", "studentName"],
        quality: "fast",
      };
    const text = await extractFromPdf(raw, deps, settings);
    assert.equal(text.meta.usedOcr, false);
    assert.equal(calls, 0);
    const scan = await rasterisePdf(raw, { dpi: 200, quality: 0.94 });
    const fromImage = await extractFromPdf(scan, deps, settings);
    assert.equal(calls, 1);
    assert.equal(fromImage.meta.usedOcr, true);
    assert.equal(fromImage.fields.enrolmentNumber.value, "DMCFSJU27345");
    assert.equal(fromImage.fields.studentName.value, "AARAV PATIL");
  },
);
