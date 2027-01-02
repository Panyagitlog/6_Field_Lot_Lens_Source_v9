"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { sha256 } = require("./publish.cjs");
const copyBatch = require("./native-copy.cjs");
const { under } = require("./watch.cjs");
const io = fs.promises;
const destinationOf = p => p.documentFolder || path.join(path.dirname(p.destination), "Combined Documents");

async function collectDocuments(project, files, previous, progress, signal) {
  const target = destinationOf(project);
  if (project.sources.some(s => under(target, s.path)))
    throw Error("Choose a documents folder separate from the input folder.");
  const old = previous?.target === target ? previous.entries : [];
  if (!files.length && !old.length) return null;
  await io.mkdir(target, { recursive: true });
  const used = new Set((await io.readdir(target)).map(n => n.toLowerCase()));
  const owned = new Map(old.map(e => [e.source, e]));
  const entries = [], changes = [];
  for (const f of files) {
    signal?.throwIfAborted();
    const prior = owned.get(f.path);
    owned.delete(f.path);
    const key = JSON.stringify([f.print, f.size, f.mtime]);
    let name = prior?.name || path.basename(f.path);
    if (prior && used.has(name.toLowerCase())) {
      const dest = path.join(target, name);
      const stat = await io.lstat(dest);
      if (!stat.isFile()) throw Error("Not a regular file: " + name);
      if (prior.key === key && stat.size === prior.size && stat.mtimeMs === prior.time) {
        entries.push(prior);
        continue;
      }
      if (await sha256(dest) !== prior.hash) throw Error("Edited copy kept: " + name);
    } else {
      const parsed = path.parse(name);
      for (let n = 2; used.has(name.toLowerCase()); n++) name = parsed.name + " (" + n + ")" + parsed.ext;
    }
    used.add(name.toLowerCase());
    const entry = { source: f.path, name, key };
    entries.push(entry);
    changes.push({ entry, tmp: path.join(target, "." + crypto.randomUUID() + ".tmp") });
  }
  if (!changes.length && !owned.size) return previous;
  for (let i = 0; i < changes.length; i += 16) {
    const batch = changes.slice(i, i + 16);
    progress("Copying PDFs", { done: i, total: changes.length });
    try {
      await copyBatch(batch.map(({ entry, tmp }) => [entry.source, tmp]), signal);
      for (const { entry, tmp } of batch) {
        const dest = path.join(target, entry.name);
        entry.hash = await sha256(tmp);
        signal?.throwIfAborted();
        await io.rename(tmp, dest);
        const stat = await io.stat(dest);
        entry.size = stat.size;
        entry.time = stat.mtimeMs;
      }
    } finally {
      await Promise.all(batch.map(({ tmp }) => io.rm(tmp, { force: true }).catch(() => {})));
    }
  }
  for (const e of owned.values()) {
    const dest = path.join(target, e.name);
    if (fs.existsSync(dest) && await sha256(dest) === e.hash) {
      signal?.throwIfAborted();
      await io.unlink(dest);
    }
  }
  return { target, entries };
}
module.exports = { destinationOf, collectDocuments };
