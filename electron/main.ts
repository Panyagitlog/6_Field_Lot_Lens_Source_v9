// Keep the existing CommonJS service tree and its worker/resource paths intact.
import { createRequire } from "node:module";
import { join } from "node:path";
const desktopRequire = createRequire(__filename);
desktopRequire(join(__dirname, "..", "..", "electron", "main.cjs"));
