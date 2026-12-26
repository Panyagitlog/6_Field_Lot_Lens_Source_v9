import test from "node:test";
import assert from "node:assert/strict";
import { binarizeRgba, borderCrop, otsuThreshold } from "../shared/imageOps.mjs";

test("otsu separates a bimodal histogram", () => {
  const h = new Array(256).fill(0);
  h[30] = 500; h[230] = 5000;
  const t = otsuThreshold(h);
  assert.ok(t >= 30 && t < 230);
});

test("binarize: dark text becomes black, pale watermark/background becomes white", () => {
  // pixels: text(20), watermark(215 pale blue-ish), paper(246)
  const px = [[20, 20, 20], [200, 215, 235], [246, 246, 246]];
  const rgba = new Uint8ClampedArray(px.flatMap(([r, g, b]) => [r, g, b, 255]).concat(new Array(400).fill(246)));
  const hist = rgba.length / 4;
  assert.ok(hist > 3);
  binarizeRgba(rgba);
  assert.deepEqual([...rgba.slice(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...rgba.slice(4, 8)], [255, 255, 255, 255]);
  assert.deepEqual([...rgba.slice(8, 12)], [255, 255, 255, 255]);
});

test("borderCrop removes a decorative border on all sides", () => {
  assert.deepEqual(borderCrop(1000, 2000, 0.07), { x: 70, y: 140, width: 860, height: 1720 });
});

import {safeCrop} from '../shared/imageOps.mjs';
test('plain or narrow-margin scans retain the left edge of the student name',()=>{
  const full={x:0,y:0,width:1000,height:1400};
  const ink=(x,y)=>x>=56&&x<=82&&y>300&&y<345;
  const border=(x,y)=>x<32||x>968||y<32||y>1368;
  assert.deepEqual(safeCrop(1000,1400,(x,y)=>ink(x,y)?0:255),full);
  assert.deepEqual(safeCrop(1000,1400,(x,y)=>ink(x,y)||border(x,y)?0:255),full);
  assert.deepEqual(safeCrop(1000,1400,(x,y)=>border(x,y)?0:255),borderCrop(1000,1400));
});
