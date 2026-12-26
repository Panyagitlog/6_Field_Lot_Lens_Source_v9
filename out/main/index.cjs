"use strict";
const node_module = require("node:module");
const node_path = require("node:path");
const desktopRequire = node_module.createRequire(__filename);
desktopRequire(node_path.join(__dirname, "..", "..", "electron", "main.cjs"));
