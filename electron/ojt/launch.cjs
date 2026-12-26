"use strict";
const { app, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const { Worker } = require("node:worker_threads");
const engine = () => require("./engine.cjs");
const assembly = () => require("./assemble.cjs");
const tools = require("../tools.cjs");
let win = null,
  sourceFile = null,
  selectedData = null,
  outputRoot = null,
  generatedOverride = null,
  handwrittenFolder = null;
let generationWorker = null,
  recheckWorker = null,
  mergeWorker = null,
  latestReport = null,
  latestMergeReport = null,
  settingsLoaded = false;
const defaults = () =>
  path.join(app.getPath("documents"), "OJT LOT Lens", "Output");
const settingsPath = () =>
  path.join(app.getPath("userData"), "ojt-lot-lens-settings.json");
async function ensureSettings() {
  if (settingsLoaded) return;
  outputRoot = defaults();
  try {
    const p = JSON.parse(await fs.readFile(settingsPath(), "utf8"));
    if (typeof p.outputRoot === "string" && p.outputRoot.trim())
      outputRoot = p.outputRoot;
    if (typeof p.generatedOverride === "string" && p.generatedOverride.trim())
      generatedOverride = p.generatedOverride;
    if (typeof p.handwrittenFolder === "string" && p.handwrittenFolder.trim())
      handwrittenFolder = p.handwrittenFolder;
  } catch { /* New installations start with defaults. */ }
  try {
    await fs.mkdir(outputRoot, { recursive: true });
  } catch {
    outputRoot = defaults();
    await fs.mkdir(outputRoot, { recursive: true });
  }
  settingsLoaded = true;
}
async function saveSettings() {
  await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
  await fs.writeFile(
    settingsPath(),
    JSON.stringify(
      { outputRoot, generatedOverride, handwrittenFolder },
      null,
      2,
    ),
    "utf8",
  );
}
function isBusy() {
  return !!(generationWorker || recheckWorker || mergeWorker);
}
function register({ getWindow, secure }) {
  function guard(name, callback) {
    secure(name, async (...args) => {
      win = getWindow();
      await ensureSettings();
      return callback(...args);
    });
  }
  guard("ojt:settings", async () => ({
    outputRoot,
    generatedDir: generatedOverride || outputRoot,
    handwrittenFolder,
  }));
  guard("ojt:diagnostics", () =>
    require("./verify.cjs").diagnose(tools.discover()),
  );
  guard("ojt:import", async () => {
    if (isBusy()) throw Error("A PDF batch is running.");
    const selected = await dialog.showOpenDialog(win, {
      title: "Select student master Excel",
      properties: ["openFile"],
      filters: [
        { name: "Excel or CSV", extensions: ["xlsx", "xls", "xlsm", "csv"] },
      ],
    });
    if (selected.canceled) return null;
    const next = selected.filePaths[0],
      data = await require("../services/sheet-job.cjs").run("ojt",{file: next});
    sourceFile = next;
    selectedData = data;
    return { ...data, file: sourceFile, dir: outputRoot };
  });
  guard("ojt:sheet", async (sheet) => {
    if (isBusy() || !sourceFile || !selectedData?.sheets.includes(sheet))
      throw Error("Invalid worksheet");
    selectedData = await require("../services/sheet-job.cjs").run("ojt",{file:sourceFile,sheet});
    return { ...selectedData, file: sourceFile, dir: outputRoot };
  });
  guard("ojt:folder", async () => {
    if (isBusy()) throw Error("Stop the active batch first.");
    const selected = await dialog.showOpenDialog(win, {
      title: "Choose the ONE output root for all PDF stages",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: outputRoot,
    });
    if (!selected.canceled) {
      outputRoot = selected.filePaths[0];
      generatedOverride = null;
      await saveSettings();
    }
    return outputRoot;
  });
  guard("ojt:template", async () => {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: "OJT_Excel_Template.xlsx",
    });
    if (!r.canceled) await engine().excelTemplate(r.filePath);
  });
  guard("ojt:preview", async (row) => {
    const r = selectedData?.rows.find((s) => s.row === row);
    if (!r) throw Error("Student not found");
    return (await engine().render(r.values)).toString("base64");
  });
  guard("ojt:start", async () => {
    if (isBusy() || !selectedData || !outputRoot)
      throw Error("Select an Excel workbook before starting.");
    latestReport = null;
    generationWorker = new Worker(path.join(__dirname, "worker.cjs"), {
      workerData: { data: selectedData, dir: outputRoot },
      env: tools.discover(),
    });
    generationWorker.on("message", (m) => {
      if (m.type === "complete") latestReport = m.report;
      win?.webContents.send("ojt:event", m);
    });
    generationWorker.on("error", (err) =>
      win?.webContents.send("ojt:event", {
        type: "error",
        message: err.message,
      }),
    );
    generationWorker.on("exit", (code) => {
      generationWorker = null;
      if (code)
        win?.webContents.send("ojt:event", {
          type: "error",
          message: "Generation worker stopped with code " + code,
        });
    });
    return { started: true };
  });
  guard("ojt:recheck", async () => {
    if (isBusy() || !selectedData)
      throw Error(
        "Import the original Excel workbook before verifying existing PDFs.",
      );
    latestReport = null;
    recheckWorker = new Worker(path.join(__dirname, "recheck-worker.cjs"), {
      workerData: { data: selectedData, dir: outputRoot },
      env: tools.discover(),
    });
    recheckWorker.on("message", (m) => {
      if (m.type === "complete") latestReport = m.report;
      win?.webContents.send("ojt:event", m);
    });
    recheckWorker.on("error", (err) =>
      win?.webContents.send("ojt:event", {
        type: "error",
        message: err.message,
      }),
    );
    recheckWorker.on("exit", (code) => {
      recheckWorker = null;
      if (code)
        win?.webContents.send("ojt:event", {
          type: "error",
          message: "Recheck worker stopped with code " + code,
        });
    });
    return { started: true };
  });
  guard("ojt:control", async (control) => {
    if (!["pause", "resume", "stop"].includes(control))
      throw Error("Invalid control");
    generationWorker?.postMessage(control);
    recheckWorker?.postMessage(control);
  });
  guard("ojt:open", async (which) => {
    const target = which === "report" ? latestReport : outputRoot;
    if (target) return shell.openPath(target);
  });
  guard("ojt:merge:defaults", async () => ({
    generatedDir: generatedOverride || outputRoot,
    handwrittenDir: handwrittenFolder || "",
    outputRoot,
  }));
  guard("ojt:merge:pick", async (kind) => {
    if (isBusy()) throw Error("Stop the active batch first.");
    if (!["generated", "handwritten"].includes(kind))
      throw Error("Invalid source type");
    const start =
      kind === "generated"
        ? generatedOverride || outputRoot
        : handwrittenFolder || app.getPath("documents");
    const selected = await dialog.showOpenDialog(win, {
      title:
        kind === "generated"
          ? "Choose an alternate generated OJT folder"
          : "Choose scanned 7-page handwritten PDFs",
      properties: ["openDirectory"],
      defaultPath: start,
    });
    if (selected.canceled) return null;
    if (kind === "generated") generatedOverride = selected.filePaths[0];
    else handwrittenFolder = selected.filePaths[0];
    await saveSettings();
    return selected.filePaths[0];
  });
  guard("ojt:merge:reset-generated", async () => {
    generatedOverride = null;
    await saveSettings();
    return outputRoot;
  });
  guard("ojt:merge:scan", async () => {
    if (!handwrittenFolder) throw Error("Select the handwritten PDF folder.");
    const scan = await assembly().scanFolders(
      generatedOverride || outputRoot,
      handwrittenFolder,
    );
    return {
      summary: scan.summary,
      rows: scan.rows.slice(0, 250),
      totalRows: scan.rows.length,
    };
  });
  guard("ojt:merge:start", async () => {
    if (isBusy()) throw Error("A PDF batch is already running.");
    if (!handwrittenFolder) throw Error("Select the handwritten PDF folder.");
    latestMergeReport = null;
    mergeWorker = new Worker(path.join(__dirname, "assembly-worker.cjs"), {
      workerData: {
        generatedDir: generatedOverride || outputRoot,
        handwrittenDir: handwrittenFolder,
        outputRoot,
      },
      env: tools.discover(),
    });
    mergeWorker.on("message", (m) => {
      if (m.type === "complete") latestMergeReport = m.report;
      win?.webContents.send("ojt:merge:event", m);
    });
    mergeWorker.on("error", (err) =>
      win?.webContents.send("ojt:merge:event", {
        type: "error",
        message: err.message,
      }),
    );
    mergeWorker.on("exit", (code) => {
      mergeWorker = null;
      if (code)
        win?.webContents.send("ojt:merge:event", {
          type: "error",
          message: "Merge worker stopped with code " + code,
        });
    });
    return { started: true };
  });
  guard("ojt:merge:stop", async () => {
    mergeWorker?.postMessage("stop");
    return !!mergeWorker;
  });
  guard("ojt:merge:open", async (what) => {
    const target = what === "report" ? latestMergeReport : outputRoot;
    if (target) return shell.openPath(target);
  });
}
function reset() {
  for (const worker of [generationWorker, recheckWorker, mergeWorker])
    worker?.postMessage("stop");
  sourceFile = selectedData = latestReport = latestMergeReport = null;
}
require("../results.cjs").provide("ojt", () => [latestReport, latestMergeReport, outputRoot]);
module.exports = { register, isBusy, reset };
