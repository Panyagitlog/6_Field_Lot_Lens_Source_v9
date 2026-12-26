"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  frameFor,
  portalProblem,
} = require("../../electron/modules/portal.cjs");
const rect = { x: 403, y: 352, width: 655, height: 204 };

test("SIDH view follows 125% host zoom and rounds both edges in native coordinates", () => {
  assert.deepEqual(frameFor(rect, [1366, 768], 1.25), {
    x: 504,
    y: 440,
    width: 819,
    height: 255,
  });
  assert.deepEqual(frameFor(rect, [1366, 768]), rect);
  assert.deepEqual(
    frameFor({ x: 22.49, y: 95.25, width: 86.44, height: 300.48 }, [1200, 800]),
    { x: 22, y: 95, width: 87, height: 301 },
  );
});
test("SIDH clips off-screen edges and keeps the title bar available", () => {
  assert.deepEqual(
    frameFor({ x: -60, y: 4, width: 1200, height: 900 }, [820, 600]),
    { x: 0, y: 39, width: 820, height: 561 },
  );
  assert.equal(frameFor({ ...rect, x: 1420 }, [1366, 768]), null);
  assert.equal(frameFor({ ...rect, y: -700 }, [1366, 768]), null);
});
test("SIDH hides empty and malformed view rectangles", () => {
  for (const b of [
    null,
    {},
    { ...rect, x: NaN },
    { ...rect, height: 0 },
    { ...rect, width: -15 },
    { ...rect, width: "100" },
    { ...rect, y: Infinity },
  ])
    assert.equal(frameFor(b, [960, 640]), null);
  for (const z of [0, -1, NaN, Infinity])
    assert.equal(frameFor(rect, [1000, 800], z), null);
});
test("SIDH problem messages distinguish offline, empty, timed-out and untrusted responses", () => {
  assert.match(portalProblem(-106), /offline/i);
  assert.match(portalProblem(-324), /empty response/i);
  assert.match(portalProblem(-118), /too long/i);
  assert.match(portalProblem(-200), /certificate/i);
  assert.match(portalProblem(-2), /retry/i);
});
