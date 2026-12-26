"use strict";
const { parentPort: port, workerData: job } = require("node:worker_threads");
const path = require("node:path"),
  fs = require("node:fs/promises");
const { sheet, columns } = require("./common.cjs");
let cancelled = false,
  reply;
port.on("message", (m) => {
  if (m.stop) {
    cancelled = true;
    reply?.({ error: "Stopped" });
  } else reply?.(m);
});
const ctx = {
  progress: (state) => port.postMessage({ progress: state }),
  stopped: () => cancelled,
  request: (kind, value) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reply?.({ error: "Timed out waiting for " + kind }),
        kind === "lookup" ? 30000 : 180000,
      );
      reply = (result) => {
        clearTimeout(timer);
        reply = null;
        result.error ? reject(Error(result.error)) : resolve(result.value);
      };
      port.postMessage({ kind, value });
    }),
};
async function run() {
  if (job.inspect === "excel") {
    const data = sheet(job.excel);
    return {
      headers: data.headers,
      columns: columns(data.headers),
      rows: data.rows.length,
    };
  }
  if (job.inspect === "files") {
    const { PDFDocument } = require("pdf-lib"),
      rows = [];
    for (const [index, file] of job.files.entries()) {
      let pages = 0;
      try {
        pages = (
          await PDFDocument.load(await fs.readFile(file), {
            updateMetadata: false,
          })
        ).getPageCount();
      } catch {
        /* Keep unreadable files visible in the queue. */
      }
      rows.push({ name: path.basename(file), pages, index });
    }
    return { items: rows };
  }
  const handlers = {
    split: () => require("./split.cjs").split(job, ctx),
    sort: () => require("./sort.cjs").sort(job, ctx),
    sidh: () => require("./sidh.cjs").sidh(job, ctx),
    letter: () =>
      job.options.bulk
        ? require("./bulk-letter.cjs").bulkLetters(job, ctx)
        : require("./letter.cjs").letter(job, ctx),
  };
  const result = await handlers[job.module]();
  return {
    ...result,
    stopped: cancelled,
    totalRows: result.rows.length,
    rows: result.rows.slice(0, 500),
    notes: result.notes.slice(0, 20),
  };
}
run()
  .then(
    (result) => port.postMessage({ result }),
    (e) => port.postMessage({ error: e.message }),
  )
  .finally(() => port.close());
