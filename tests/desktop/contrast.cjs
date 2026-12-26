// Verify text tokens on opaque surfaces. Glass and composited state colours also need visual review.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(
  path.join(__dirname, "../../src/studio/tokens.css"),
  "utf8",
);
function lum(hex) {
  const full = hex.length === 3 ? Array.from(hex, (c) => c + c).join("") : hex;
  const [r, g, b] = full
    .match(/../g)
    .map((c) => parseInt(c, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
for (const theme of ["night", "day"]) {
  const block = css
    .split(".ll-frame." + theme + " {")
    .at(-1)
    .split("}")[0];
  const colors = Object.fromEntries(
    [...block.matchAll(/--([a-z]+):\s*#([0-9a-f]+);/gi)].map((m) => [
      m[1],
      lum(m[2]),
    ]),
  );
  // A colour may point at another one, for example --indigo: var(--accent).
  for (const [, name, other] of block.matchAll(/--([a-z]+):\s*var\(--([a-z]+)\);/gi)) colors[name] ??= colors[other];
  const pairs = [];
  for (const bg of ["panel", "rail", "canvas", "raise"])
    for (const fg of [
      "ink",
      "muted",
      "quiet",
      "accent",
      "success",
      "warning",
      "danger",
      "info",
      "indigo",
      "sky",
      "pink",
    ])
      pairs.push([fg, bg]);
  pairs.push(["on", "cta"], ["on", "hover"]);
  let min = Infinity;
  for (const [ink, paper] of pairs) {
    const x = colors[ink],
      y = colors[paper];
    const score = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    min = Math.min(min, score);
    assert.ok(score >= 4.5, theme + " " + ink + " / " + paper + " " + score);
  }
  console.log(theme, pairs.length, "text pairs, minimum", min.toFixed(2));
}
