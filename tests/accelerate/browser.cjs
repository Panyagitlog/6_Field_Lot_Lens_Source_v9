// Run after the production build. This test uses the exact Vite worker URL
// emitted for the desktop renderer with synthetic text and no remote services.
const { chromium } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
(async () => {
  const root = path.resolve("dist");
  const file = fs
    .readdirSync(path.join(root, "assets"))
    .find((n) => /^runtime-.*\.js$/.test(n));
  const browser = await chromium.launch({
    executablePath: process.env.LL_TEST_CHROME || undefined,
    args: ["--disable-gpu"],
  });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.name));
    await p.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "renderer.test") return route.abort();
      const name = path.resolve(root, "." + url.pathname);
      if (!name.startsWith(root + path.sep) || !fs.existsSync(name))
        return route.abort();
      return route.fulfill({
        path: name,
        contentType:
          {
            ".html": "text/html",
            ".js": "text/javascript",
            ".mjs": "text/javascript",
            ".css": "text/css",
          }[path.extname(name)] || "application/octet-stream",
      });
    });
    await p.goto("https://renderer.test/index.html");
    const result = await p.evaluate(async (file) => {
      const { newOcrEngine, createCanvas } = await import("./assets/" + file);
      const ocr = newOcrEngine();
      const img = createCanvas(1320, 430),
        ctx = img.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, img.width, img.height);
      ctx.fillStyle = "#111";
      ctx.font = "bold 52px sans-serif";
      ctx.fillText("TRAINING RECORD", 48, 95);
      ctx.fillText("STUDENT NAME", 48, 220);
      try {
        const first = await ocr.prepare(img, { binarize: false });
        if (!first) throw Error("C++ worker unavailable");
        ctx.putImageData(first.image, 0, 0);
        const data = await ocr.recognize(img, { psm: 6 });
        const retry = await ocr.prepare(img, { binarize: true });
        const cert = await ocr.prepare(img, { certificate: true });
        return {
          recognized: /TRAINING/.test(data.text) && /STUDENT/.test(data.text),
          pixels: retry?.image?.data?.length,
          threshold: cert?.value,
        };
      } finally {
        await ocr.terminate();
      }
    }, file);
    console.log(result);
    assert.ok(result.recognized && result.pixels === 1320 * 430 * 4);
    assert.ok(result.threshold >= 105 && result.threshold <= 150);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
