import test from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { imageEngine } from "../../src/features/accelerate/image.js";
import { binarizeRgba } from "../../modules/certi/shared/imageOps.mjs";
import {
  toGray,
  stretchContrast,
  adaptiveThreshold,
  estimateSkewAngle,
} from "../../src/features/ocr/preprocess.js";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const cpp = imageEngine();
for (const name of ["image", "sheet"])
  test("compiled " + name + " module matches its source revision", () => {
    const hash = createHash("sha256")
      .update(readFileSync("native/" + name + ".cpp"))
      .digest("hex");
    assert.ok(
      readFileSync("src/features/accelerate/" + name + ".wasm.js", "utf8")
        .split("\n")[0]
        .endsWith(hash),
    );
  });
const cases = [
  [1, 1],
  [4, 7],
  [39, 169],
  [352, 97],
  [255, 257],
  [513, 220],
  [2003, 811],
];
for (const [width, height] of cases)
  test("full pixel parity, thresholds and skew " + width + "x" + height, () => {
    const p = new Uint8ClampedArray(width * height * 4);
    let seed = 250;
    for (let i = 0; i < p.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      p[i] = seed >>> 24;
    }
    const g = stretchContrast(toGray(p, width, height)),
      angle = estimateSkewAngle(g, width, height);
    for (const binarize of [false, true]) {
      const wanted = binarize ? adaptiveThreshold(g, width, height) : g;
      const actual = p.slice(),
        result = cpp.process(actual, width, height, { binarize });
      assert.equal(result, angle);
      for (let j = 0; j < wanted.length; j++) {
        const i = j * 4;
        if (
          actual[i] !== wanted[j] ||
          actual[i + 1] !== wanted[j] ||
          actual[i + 2] !== wanted[j] ||
          actual[i + 3] !== 255
        )
          assert.fail("Pixel mismatch at " + j);
      }
    }
    const cert = p.slice();
    const threshold = cpp.process(cert, width, height, { certificate: true });
    assert.equal(threshold, binarizeRgba(p));
    assert.equal(
      Buffer.compare(Buffer.from(p.buffer), Buffer.from(cert.buffer)),
      0,
    );
  });
test("a rotated letter has identical deskew and clipped tails", () => {
  const canvas = createCanvas(853, 846),
    c = canvas.getContext("2d");
  c.fillStyle = "#f3f3f3";
  c.fillRect(0, 0, 853, 846);
  c.rotate((2 * Math.PI) / 180);
  c.fillStyle = "#2c3034";
  c.font = "24px sans-serif";
  for (let i = 0; i < 18; i++)
    c.fillText("Training programme, batch " + i, 50, 60 + 40 * i);
  const pixels = c.getImageData(0, 0, 853, 846).data;
  const target = estimateSkewAngle(
    stretchContrast(toGray(pixels, 853, 846)),
    853,
    846,
  );
  assert.ok(Math.abs(target) >= 1);
  assert.equal(cpp.process(pixels, 853, 846), target);
});
test("invalid crops and invalid arrays never enter the pixel kernel", () => {
  assert.throws(() => cpp.process(new Uint8ClampedArray(12), 2, 2));
  assert.throws(() => cpp.tiff(new Uint8Array(16), 4, 4, [[3, 2]], 300));
  assert.throws(() => cpp.tiff(new Uint8Array(16), 4, 4, [[1, 2]], 50));
});
