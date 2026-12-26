const sheets = require("../../../electron/services/sheet-job.cjs");
const { app, dialog, BrowserWindow } = require("electron");
const path = require("node:path"),
  fs = require("node:fs/promises"),
  { pathToFileURL } = require("node:url");
const E2E = false,
  state = { input: null, output: null };
let loaded, cached;
async function loadLib() {
  const url = (p) => pathToFileURL(path.join(__dirname, p)).href;
  const [services, guard, rename, shared] = await Promise.all([
    import(url("lib/services.mjs")),
    import(url("lib/pathGuard.mjs")),
    import(url("lib/renamePlanner.mjs")),
    import(url("../shared/validation.mjs")),
  ]);
  return (cached = { services, guard, rename, shared });
}

function register(secure) {
  require("../../../electron/results.cjs").provide("certi", () => [state.output]);
  function handle(channel, fn) {
    secure(
      "certi:" + channel,
      async (event, ...args) => {
        const lib = await (loaded ??= loadLib());
        return lib.services.toEnvelope(fn)(event, ...args);
      },
      true,
    );
  }
  const api = (key) => new Proxy({}, { get: (_, prop) => cached[key][prop] });
  const services = api("services"),
    guard = api("guard"),
    rename = api("rename");

  handle("folder:select", async (event, purpose) => {
    if (purpose !== "input" && purpose !== "output")
      throw new guard.AppError("INVALID_ARGUMENT", "Invalid folder selection.");
    const result = await dialog.showOpenDialog(
      BrowserWindow.fromWebContents(event.sender),
      {
        title:
          purpose === "input"
            ? "Select Certificate Input Folder"
            : "Select Certificate Output Folder",
        properties: [
          "openDirectory",
          ...(purpose === "output" ? ["createDirectory"] : []),
        ],
      },
    );
    if (result.canceled || !result.filePaths[0]) return null;
    return services.approveFolder(state, purpose, result.filePaths[0]);
  });

  handle("app:folders", async () => services.getState(state));
  handle("pdf:scan", async () => services.scanPdfs(state));
  handle("pdf:read", async (_event, relativePath) =>
    services.readPdf(state, relativePath),
  );

  // Save a workbook through the native dialog (or the test-only override), with validation.
  async function saveWorkbook(event, bytes, defaultName, e2ePath) {
    let destination = E2E ? e2ePath : null;
    if (!destination) {
      const picked = await dialog.showSaveDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          title: "Export Report",
          defaultPath: path.join(
            state.output || app.getPath("documents"),
            defaultName,
          ),
          filters: [{ name: "Excel Workbook", extensions: ["xlsx"] }],
        },
      );
      if (picked.canceled || !picked.filePath) return { canceled: true };
      destination = picked.filePath;
    }
    const target = services.assertReportDestination(state, destination);
    try {
      await fs.writeFile(
        target,
        Buffer.from(bytes),
      );
    } catch (error) {
      const busy = ["EBUSY", "EPERM", "EACCES"].includes(error.code);
      throw new guard.AppError(
        "WRITE_FAILED",
        busy
          ? `The report could not be written to ${target}. If it is open in Excel, close it and try again.`
          : `The report could not be written to ${target}: ${error.message}`,
      );
    }
    return { canceled: false, filePath: target };
  }

  handle("report:export", async (event, records) => {
    const clean = services.sanitizeRecords(records);
    if (clean.length === 0)
      throw new guard.AppError(
        "INVALID_ARGUMENT",
        "There are no records to export.",
      );
    const {bytes} = await sheets.run("certi",{records:clean,meta:{inputPath:state.input??""}});
    return saveWorkbook(
      event,
      bytes,
      "certiscan_report.xlsx",
      process.env.CERTISCAN_E2E_EXPORT_PATH,
    );
  });

  handle("report:exportClean", async (event, records) => {
    const clean = services.sanitizeRecords(records);
    const inputName = state.input ? path.basename(state.input) : "";
    const {bytes,included,excluded}=await sheets.run("certi-clean",{records:clean,meta:{inputName}});
    if (included === 0)
      throw new guard.AppError(
        "NOTHING_VERIFIED",
        "There are no verified records to include yet. Review or confirm records first.",
      );
    const saved = await saveWorkbook(
      event,
      bytes,
      `${inputName || "Certificates"}_Combined_Clean_Report.xlsx`,
      process.env.CERTISCAN_E2E_CLEAN_EXPORT_PATH,
    );
    return { ...saved, included, excluded };
  });

  handle("rename:preview", async (_event, records) => {
    if (!state.input || !state.output)
      throw new guard.AppError(
        "NO_OUTPUT",
        "Select both the input and output folders first.",
      );
    const plan = await rename.planRenames({
      records: services.sanitizeRecords(records),
      inputRoot: state.input,
      outputRoot: state.output,
    });
    return { ...plan, outputPath: state.output };
  });

  handle("rename:execute", async (_event, records) => {
    if (!state.input || !state.output)
      throw new guard.AppError(
        "NO_OUTPUT",
        "Select both the input and output folders first.",
      );
    return rename.executeRenames({
      records: services.sanitizeRecords(records),
      inputRoot: state.input,
      outputRoot: state.output,
    });
  });
}

// ---------------------------------------------------------------------------

module.exports = {
  register,
  reset: () => {
    state.input = state.output = null;
  },
};
