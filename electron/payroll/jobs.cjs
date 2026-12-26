const fs = require("node:fs"),
  fsp = fs.promises,
  path = require("node:path"),
  crypto = require("node:crypto");
const { pipeline, finished } = require("node:stream/promises");
const { document, svg } = require("./layout.cjs");
const { writeBook } = require("./excel.cjs");
const { months } = require("./rules.cjs");
const { clean } = require("../modules/common.cjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { modes } = require("./rules.cjs");
function history(file) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, mode TEXT, total INTEGER, done INTEGER, state TEXT, at INTEGER, fingerprint TEXT, remaining TEXT); UPDATE jobs SET state='interrupted' WHERE state='running';",
  );
  const write = db.prepare(
    "INSERT OR REPLACE INTO jobs VALUES(?,?,?,?,?,?,?,?)",
  );
  const list = db.prepare(
    "SELECT id,mode,total,done,state,at FROM jobs ORDER BY at DESC LIMIT 15",
  );
  const get = db.prepare(
    "SELECT mode,fingerprint,remaining FROM jobs WHERE id=? AND state IN ('cancelled','interrupted','failed')",
  );
  return {
    list: () => list.all(),
    get: (id) => get.get(id),
    close: () => db.close(),
    save: (...args) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        write.run(...args);
        db.exec(
          "DELETE FROM jobs WHERE id NOT IN (SELECT id FROM jobs ORDER BY at DESC LIMIT 50);COMMIT",
        );
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
function filename(r) {
  const [year, m] = r.to.split("-");
  return (
    clean(r.code, 35) +
    "_" +
    clean(r.name, 70) +
    "_Stipend_" +
    months[Number(m) - 1] +
    "_" +
    year +
    ".pdf"
  );
}
function uniqueName(name, used) {
  const { ext, name: base } = path.parse(name);
  let s = name;
  for (let n = 2; used.has(s.toLowerCase()); n++)
    s = base + " (" + n + ")" + ext;
  used.add(s.toLowerCase());
  return s;
}
async function atomic(dir, name, write) {
  const part = path.join(dir, "." + crypto.randomUUID() + ".part"),
    dest = path.join(dir, name);
  const stream = fs.createWriteStream(part, { flags: "wx", mode: 0o600 });
  const closed = finished(stream);
  closed.catch(() => {});
  try {
    await Promise.race([
      write(stream),
      closed.then(() => new Promise(() => {})),
    ]);
    await closed;
    // The job has a fresh private directory. Exclusive copy also supports non-linkable FAT volumes.
    try {
      await fsp.link(part, dest);
    } catch (e) {
      if (e.code === "EEXIST") throw e;
      await fsp.copyFile(part, dest, fs.constants.COPYFILE_EXCL);
    }
  } finally {
    stream.destroy();
    await closed.catch(() => {});
    await fsp.rm(part, { force: true }).catch(() => {});
  }
}
async function job({ mode, ids, dir, batch = 250 }, all, logos, ctx) {
  if (
    !modes.includes(mode) ||
    !Number.isInteger(batch) ||
    batch < 1 ||
    batch > 10000
  )
    throw Error("Invalid output request.");
  const data =
    mode === "template"
      ? []
      : mode === "register"
        ? all
        : mode === "errors"
          ? all.filter((r) => r.status !== "Ready")
          : ids.map((id) => all[id]);
  if (
    !["register", "errors", "template"].includes(mode) &&
    (!data.length || data.some((r) => !r || r.status !== "Ready"))
  )
    throw Error("Choose only validated records.");
  if (mode !== "template" && !data.length)
    throw Error("There are no matching records.");
  const id = crypto.randomUUID(),
    start = Date.now(),
    count = data.length;
  const fingerprint = hashRows(all, logos);
  const completed = new Set(),
    failed = new Set(),
    used = new Set();
  let done = 0,
    last = 0,
    checkpoint = 0,
    pausedMs = 0,
    outputs = 0;
  const uncommitted = () =>
    data.filter((r) => !completed.has(r.id)).map((r) => r.id);
  const save = (state) =>
    ctx.db.save(
      id,
      mode,
      count,
      completed.size,
      state,
      Date.now(),
      fingerprint,
      JSON.stringify(uncommitted()),
    );
  save("running");
  const update = async (force = false) => {
    if (ctx.paused()) {
      const from = Date.now();
      while (ctx.paused() && !ctx.cancelled()) await wait(70);
      pausedMs += Date.now() - from;
    }
    if (ctx.cancelled()) throw Error("Cancelled");
    const now = Date.now();
    if (force || now - last >= 140) {
      const speed = (done * 1000) / Math.max(1, now - start - pausedMs);
      ctx.progress({
        done,
        total: count,
        success: completed.size,
        errors: failed.size,
        speed,
        eta: speed ? Math.ceil((count - done) / speed) : null,
        mode,
      });
      last = now;
    }
    if (now - checkpoint > 1500) {
      save("running");
      checkpoint = now;
    }
  };
  const mark = (items) => {
    for (const r of items) completed.add(r.id);
    outputs++;
  };
  const pdf = async (stream, items) => {
    const { doc, page } = document();
    const end = pipeline(doc, stream);
    end.catch(() => {});
    try {
      for (const r of items) {
        await update();
        page(r, logos);
        done++;
        if (done % 8 === 0 || stream.writableNeedDrain)
          await new Promise((resolve) => setImmediate(resolve));
        while (stream.writableNeedDrain && !stream.destroyed) await wait(5);
        if (stream.destroyed) throw Error("Could not write PDF.");
      }
      doc.end();
      await end;
    } catch (e) {
      doc.destroy();
      await end.catch(() => {});
      throw e;
    }
  };
  let status = "completed",
    folder = null;
  try {
    await update(true);
    if (mode !== "print")
      folder = await fsp.mkdtemp(path.join(dir, "Stipend_" + mode + "_"));
    if (["template", "register", "errors"].includes(mode)) {
      await atomic(folder, "Stipend_" + mode + ".xlsx", (stream) =>
        writeBook(stream, data, mode, async (i) => {
          done = i;
          await update();
          await wait(0);
        }),
      );
      done = count;
      mark(data);
    } else if (mode === "print") {
      // Keep each logical print batch separate, including non-multiple custom sizes.
      const chunk = Math.min(batch, 50);
      for (let start = 0; start < data.length;) {
        await update();
        const slice = data.slice(
          start,
          start + Math.min(chunk, batch - (start % batch)),
        );
        start += slice.length;
        await ctx.print(slice.map((r) => svg(r, logos, false)));
        done += slice.length;
        mark(slice);
        save("running");
        await update(true);
      }
    } else if (mode === "zip") {
      await atomic(folder, "Stipend_Payslips.zip", async (stream) => {
        const archive = require("archiver")("zip", {
          store: true,
          forceZip64: true,
        });
        const end = pipeline(archive, stream);
        end.catch(() => {});
        try {
          for (const r of data) {
            await update();
            const { doc, page } = document();
            const written = new Promise((ok, bad) => {
              const pass = () => {
                  cleanup();
                  ok();
                },
                fail = (e) => {
                  cleanup();
                  bad(e);
                };
              function cleanup() {
                archive.off("entry", pass);
                archive.off("error", fail);
                archive.off("close", fail);
              }
              archive
                .once("entry", pass)
                .once("error", fail)
                .once("close", fail);
            });
            archive.append(doc, { name: uniqueName(filename(r), used) });
            page(r, logos);
            doc.end();
            await written;
            done++;
          }
          await archive.finalize();
          await end;
        } catch (e) {
          archive.abort();
          archive.destroy();
          throw e;
        }
      });
      mark(data);
    } else {
      const groups = new Map();
      for (const r of data) {
        const k =
          mode === "individual"
            ? r.id
            : mode === "combined"
              ? "All"
              : mode === "company"
                ? r.client
                : r.site;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
      for (const [k, items] of groups) {
        await update();
        const name =
          mode === "individual"
            ? filename(items[0])
            : clean(k) + "_Stipend.pdf";
        const before = done;
        try {
          await atomic(folder, uniqueName(name, used), (s) => pdf(s, items));
          mark(items);
        } catch (e) {
          if (ctx.cancelled()) throw e;
          done = before + items.length;
          items.forEach((r) => failed.add(r.id));
          if (["ENOSPC", "EACCES", "EROFS"].includes(e.code)) throw e;
        }
      }
    }
    if (failed.size) status = "failed";
    await update(true);
  } catch {
    status = ctx.cancelled() ? "cancelled" : "failed";
  }
  save(status);
  const retry = uncommitted();
  const result = {
    id,
    mode,
    status,
    done: completed.size,
    total: count,
    outputs,
    elapsed: Date.now() - start,
    retry,
    folder,
  };
  if (folder)
    await fsp
      .writeFile(
        path.join(folder, "Completion.json"),
        JSON.stringify(
          {
            ...result,
            folder: undefined,
            retry: undefined,
            remainingExcelRows: retry.map((n) => all[n].raw.row),
          },
          null,
          2,
        ),
        { flag: "wx", mode: 0o600 },
      )
      .catch(() => {});
  return result;
}
function hashRows(rows, logos) {
  const h = crypto.createHash("sha256");
  for (const r of rows) h.update(JSON.stringify(r.raw));
  for (const k of Object.keys(logos).sort()) h.update(k).update(logos[k]);
  return h.digest("hex");
}
module.exports = { job, history, hashRows, filename, modes };
