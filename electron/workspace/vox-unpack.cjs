"use strict";
// Unpacks one checked archive in its own process, because this takes a minute or more for a large model.
const { unpack } = require("./vox-models.cjs");
process.on("message", async ({ archive, dir, names }) => { try { await unpack(archive, dir, names, undefined, (read) => process.send({ read })); process.send({ done: true }); } catch (e) { process.send({ error: e.message, code: e.code }); } });
process.on("disconnect", () => process.exit(0));
