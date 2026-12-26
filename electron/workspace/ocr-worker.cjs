"use strict";
// Tesseract.js treats Electron as a web page and tries to download language files. This thread runs plain Node code and
// reads the bundled files instead, so it must not be recognised as Electron.
const versions = { ...process.versions };
delete versions.electron;
Object.defineProperty(process, "versions", { value: Object.freeze(versions), configurable: true });
require("tesseract.js/src/worker-script/node/index.js");
