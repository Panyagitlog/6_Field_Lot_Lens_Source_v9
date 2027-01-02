"use strict";
const fs = require("node:fs"), path = require("node:path"), { spawn } = require("node:child_process");
const binary = path.join(__dirname, "sync-copy.exe").replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
module.exports = async function copyBatch(jobs, signal) {
  if (!jobs.length) return;
  signal?.throwIfAborted();
  if (process.platform !== "win32" || !fs.existsSync(binary)) {
    for (const [from, to] of jobs) {
      signal?.throwIfAborted();
      await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    }
    return;
  }
  await new Promise((resolve, reject) => {
    const child = spawn(binary, [], { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    const stop = () => child.kill();
    signal?.addEventListener("abort", stop, { once: true });
    let error = "";
    child.stderr.on("data", chunk => { error += chunk; });
    child.on("error", e => { error = e.message; });
    child.stdin.on("error", e => { error = e.message; });
    child.on("close", code => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) reject(signal.reason);
      else if (code || error) reject(Error(error || "Native copy failed"));
      else resolve();
    });
    child.stdin.end(jobs.flat().join("\0") + "\0");
  });
};
