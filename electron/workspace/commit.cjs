"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { sha256 } = require("./vault.cjs");
const { clean } = require("../modules/common.cjs");
/** Save without overwriting: copy to a temporary name, verify the hash, then publish. */
async function commit(dir, name, ext, source) {
  await fsp.mkdir(dir, { recursive: true });
  const part = path.join(dir, ".lotlens-" + crypto.randomUUID() + ".part");
  try {
    let want;
    if (Buffer.isBuffer(source)) {
      await fsp.writeFile(part, source, { flag: "wx" });
      want = crypto.createHash("sha256").update(source).digest("hex");
    } else {
      await fsp.copyFile(source, part, fs.constants.COPYFILE_EXCL);
      want = await sha256(source);
    }
    if ((await sha256(part)) !== want) throw Object.assign(Error("The saved file failed its integrity check."), { code: "INTEGRITY_FAILED" });
    const base = clean(name, 150);
    for (let i = 1; i < 10000; i++) {
      const dest = path.join(dir, base + (i > 1 ? " (" + i + ")" : "") + ext);
      try {
        await fsp.link(part, dest);
      } catch (e) {
        if (e.code === "EEXIST") continue;
        try {
          await fsp.copyFile(part, dest, fs.constants.COPYFILE_EXCL); // Shares without hard links.
        } catch (x) {
          if (x.code === "EEXIST") continue;
          throw x;
        }
      }
      return dest;
    }
    throw Error("Too many files share this name.");
  } finally {
    await fsp.rm(part, { force: true }).catch(() => {});
  }
}
module.exports = { commit };
