"use strict";
// Downloads one large file with a fixed size and checksum. A broken connection continues where it stopped.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const sizeOf = (f) => fs.statSync(f, { throwIfNoEntry: false })?.size || 0;
async function hash(f, signal) { const h = crypto.createHash("sha256"); for await (const b of fs.createReadStream(f, { highWaterMark: 1 << 20, signal })) h.update(b); return h.digest("hex"); }
/** `part` is the file to fill. It is deleted if its content is wrong and kept if the download is stopped. */
async function fetchFile({ part, size, sha256, spare = 0, get, request, signal, progress = () => {}, pause = 3000, fail }) {
  await fsp.mkdir(path.dirname(part), { recursive: true });
  if (sizeOf(part) > size) await fsp.rm(part);
  const disk = await fsp.statfs(path.dirname(part)).catch(() => null), need = size - sizeOf(part) + spare;
  if (disk && disk.bavail * disk.bsize < need) throw fail("The disk is full. " + (need / 1e9).toFixed(1) + " GB of free space is needed.", "ENOSPC");
  const stopped = () => { if (signal?.aborted) throw fail("Stopped.", "CANCELLED"); };
  for (let tries = 0; sizeOf(part) < size; ) {
    const from = sizeOf(part), idle = new AbortController();
    let clock;
    const beat = () => { clearTimeout(clock); clock = setTimeout(() => idle.abort(), 60000); };
    try {
      beat();
      const both = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal, { url, headers } = await request(both),
        r = await get(url, { signal: both, credentials: "omit", headers: { ...headers, ...(from ? { range: "bytes=" + from + "-" } : {}) } });
      if (r.status === 429) throw fail("The download service is busy. Try again in some hours.", "BUSY");
      if (r.status !== 200 && r.status !== 206) throw Error("HTTP " + r.status);
      const out = await fsp.open(part, r.status === 206 ? "a" : "w");
      let done = r.status === 206 ? from : 0;
      try { for await (const b of r.body) { beat(); done += b.length; if (done > size) throw fail("The download is not the expected file."); await out.write(b); progress({ stage: "Downloading, MB", done: Math.round(done / 1e6), total: Math.round(size / 1e6) }); } } finally { await out.close(); }
    } catch (e) {
      stopped();
      if (e.code === "BUSY" || e.code === "AI") { if (e.code === "AI") await fsp.rm(part, { force: true }); throw e; }
      if (e.code === "ENOSPC") throw fail("The disk is full. Free some space, then try again.", "ENOSPC");
      tries = sizeOf(part) > from ? 0 : tries + 1;
      if (tries > 3) throw fail("The download stopped. Check the internet connection, then try again. It continues where it stopped.");
      await new Promise((ok) => setTimeout(ok, pause));
      stopped();
    } finally { clearTimeout(clock); }
  }
  progress({ stage: "Checking the file", done: undefined, total: undefined });
  const sum = await hash(part, signal).catch((e) => { stopped(); throw e; });
  if (sum !== sha256) { await fsp.rm(part, { force: true }); throw fail("The downloaded file is damaged, so it was deleted. Try again."); }
}
module.exports = { fetchFile, sizeOf, hash };
