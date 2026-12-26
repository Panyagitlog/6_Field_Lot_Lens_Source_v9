"use strict";
// Expensive spreadsheet work outside the Electron main thread. Only internal
// callers can select these jobs. Never pass an arbitrary method or source path
// from an IPC request. Dispose of the worker and workbook after each operation.
const {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} = require("node:worker_threads");
let current;
function run(kind, payload) {
  if (current)
    return Promise.reject(
      Error("Wait for the current workbook operation to finish."),
    );
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { kind, payload } });
    current = worker;
    let settled = false;
    const deadline = setTimeout(
      () => finish(Error("Workbook operation timed out.")),
      300000,
    );
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (current === worker) current = null;
      worker.terminate().catch(() => {});
      if (error) reject(error);
      else resolve(value);
    }
    worker.once("error", () => finish(Error("Spreadsheet worker failed.")));
    worker.once("exit", () =>
      finish(Error("Spreadsheet operation interrupted.")),
    );
    worker.once("message", (message) => {
      if (message.error)
        finish(Object.assign(Error(message.error), { code: message.code }));
      else finish(null, message.value);
    });
  });
}
module.exports = {
  run,
  busy: () => !!current,
  stop: () => current?.terminate().catch(() => {}),
};

async function compute(kind, input) {
  const { loadFeature } = require("../esm.cjs");
  switch (kind) {
    case "master": {
      const { parseExcelBuffer } = await loadFeature(
        "excel-import/excelParser.js",
      );
      return parseExcelBuffer(
        Buffer.from(
          input.bytes.buffer,
          input.bytes.byteOffset,
          input.bytes.byteLength,
        ),
        input.name,
        input.keys ? { requiredKeys: input.keys } : undefined,
      );
    }
    case "ojt":
      return require("../ojt/engine.cjs").read(input.file, input.sheet);
    case "details":
      return (await loadFeature("reports/excelReport.js")).buildExcelReport(
        input,
      );
    case "extraction":
      return (
        await loadFeature("reports/extractionReport.js")
      ).buildExtractionReport(input);
    case "certi":
    case "certi-clean": {
      const excel =
        await import("../../modules/certi/electron/lib/excelReport.mjs");
      const result =
        kind === "certi-clean"
          ? excel.buildCleanWorkbook(input.records, input.meta)
          : { workbook: excel.buildWorkbook(input.records, input.meta) };
      return {
        included: result.included,
        excluded: result.excluded,
        bytes:
          result.included === 0
            ? null
            : await require("./excel-output.cjs").reportBuffer(result.workbook),
      };
    }
    default:
      throw Error("Unknown workbook operation.");
  }
}
if (!isMainThread && require.main === module) {
  compute(workerData.kind, workerData.payload).then(
    (value) => parentPort.postMessage({ value }),
    (error) =>
      parentPort.postMessage({
        error: error.message || "Could not process spreadsheet.",
        code: error.code,
      }),
  );
}
