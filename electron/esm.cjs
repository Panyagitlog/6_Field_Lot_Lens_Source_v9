// src/features are ES modules shared with the renderer; the main process is CommonJS, so it loads them with import().
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const cache = new Map();
function loadFeature(relativePath) {
  if (
    [
      "reports/excelReport.js",
      "reports/extractionReport.js",
      "reports/pdfReport.js",
    ].includes(relativePath)
  ) {
    const compiled = path.join(
      __dirname,
      "..",
      "dist",
      "features",
      relativePath.replace(/\.js$/, ".cjs"),
    );
    if (require("node:fs").existsSync(compiled))
      return Promise.resolve(require(compiled));
  }
  if (!cache.has(relativePath))
    cache.set(
      relativePath,
      import(
        pathToFileURL(
          path.join(__dirname, "..", "src", "features", relativePath),
        ).href
      ),
    );
  return cache.get(relativePath);
}
module.exports = { loadFeature };
