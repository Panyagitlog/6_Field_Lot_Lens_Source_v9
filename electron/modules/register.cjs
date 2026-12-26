"use strict";
const { dialog, shell } = require("electron");
const { Worker } = require("node:worker_threads");
const fs = require("node:fs/promises"),
  path = require("node:path");
const ojt = require("../ojt/launch.cjs"),
  certi = require("../../modules/certi/electron/register.cjs");
const modules = {
  split: ["files", "output"],
  sort: ["folder", "excel", "output"],
  sidh: ["excel", "output"],
  letter: ["template", "excel", "output"],
};
const types = {
  excel: ["xlsx", "xls", "xlsm", "csv"],
  files: ["pdf"],
  template: ["docx"],
};
const pdfs = async (dir) =>
  (await fs.readdir(dir, { withFileTypes: true }))
    .filter((f) => f.isFile() && /\.pdf$/i.test(f.name))
    .map((f) => path.join(dir, f.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
function register({ getWindow, cloud }) {
  let selected = {},
    worker = null,
    requestID = 0,
    activeID = null,
    epoch = 0;
  const busy = () => !!worker || ojt.isBusy();
  const portal = require("./portal.cjs").portal(getWindow);
  for (const id of Object.keys(modules)) require("../results.cjs").provide(id, () => [selected[id]?.output]);
  let portalRevision = 0;
  function reset() {
    epoch++;
    activeID = null;
    worker?.postMessage({ stop: true });
    portal.close();
    selected = {};
    ojt.reset();
    certi.reset();
  }
  function secure(channel, callback, passEvent = false) {
    require("electron").ipcMain.handle(channel, async (event, ...args) => {
      const win = getWindow(),
        generation = epoch;
      if (
        !win ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      )
        throw Error("Untrusted sender.");
      if (channel === "suite:closePortal") portalRevision++;
      const revision = portalRevision;
      // Stop and cleanup remain available if a session expires mid-batch.
      if (
        ![
          "suite:stop",
          "suite:reply",
          "suite:closePortal",
          "suite:position",
          "ojt:control",
          "ojt:merge:stop",
        ].includes(channel)
      ) {
        await cloud.requireAuth();
        if (generation !== epoch) throw Error("Workspace changed.");
        if (
          revision !== portalRevision &&
          (channel === "suite:portal" || channel === "suite:tab")
        ) throw Error("Portal closed.");
        if (cloud.isBusy() && !busy())
          throw Error("Wait for the update to finish.");
      }
      return passEvent ? callback(event, ...args) : callback(...args);
    });
  }
  ojt.register({ getWindow, secure });
  certi.register(secure);
  function send(channel, data) {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  }
  function run(job) {
    if (busy()) throw Error("A batch is already running.");
    const generation = epoch;
    return new Promise((resolve, reject) => {
      const current = (worker = new Worker(path.join(__dirname, "worker.cjs"), {
        workerData: job,
      }));
      let done = false;
      function finish(error, result) {
        done = true;
        if (worker === current) {
          worker = null;
          activeID = null;
        }
        if (error) reject(Error(error));
        else resolve(result);
      }
      current.on("message", async (m) => {
        if (m.result || m.error) return finish(m.error, m.result);
        if (generation !== epoch) return;
        if (m.progress) return send("suite:progress", m.progress);
        if (m.kind === "lookup") {
          try {
            await cloud.requireAuth();
            if (epoch !== generation) return;
            current.postMessage({ value: await portal.lookup(m.value) });
          } catch (e) {
            current.postMessage({ error: e.message });
          }
        }
        if (m.kind === "extract") {
          activeID = ++requestID;
          send("suite:extract", { id: activeID, bytes: m.value });
        }
      });
      current.on("error", (e) => finish(e.message));
      current.on("exit", () => {
        if (!done) finish("The document worker stopped unexpectedly.");
      });
    });
  }
  secure("suite:pick", async (key, kind) => {
    const generation = epoch;
    if (!Object.hasOwn(modules, key) || !modules[key].includes(kind) || busy())
      throw Error("Invalid or busy workspace.");
    const options = types[kind]
      ? {
          properties:
            kind === "files" ? ["openFile", "multiSelections"] : ["openFile"],
          filters: [
            {
              name:
                kind === "files"
                  ? "PDFs"
                  : kind === "excel"
                    ? "Student workbook"
                    : "WILP template",
              extensions: types[kind],
            },
          ],
        }
      : {
          properties:
            kind === "output"
              ? ["openDirectory", "createDirectory"]
              : ["openDirectory"],
        };
    const picked = await dialog.showOpenDialog(getWindow(), {
      title: "Choose " + kind,
      ...options,
    });
    if (picked.canceled || !picked.filePaths.length || generation !== epoch)
      return null;
    const file = picked.filePaths[0],
      data = (selected[key] ??= {});
    const result = { name: path.basename(file), path: file };
    if (kind === "excel")
      Object.assign(result, await run({ inspect: "excel", excel: file }));
    if (kind === "files" || kind === "folder") {
      const files = kind === "folder" ? await pdfs(file) : picked.filePaths;
      if (!files.length) throw Error("No PDFs in that folder.");
      if (kind === "files")
        Object.assign(result, await run({ inspect: "files", files }));
      data.files = files;
      result.count = files.length;
    }
    data[kind] = kind === "files" ? picked.filePaths : file;
    return result;
  });
  secure("suite:preview", async (index) => {
    const file = selected.split?.files?.[index];
    if (!Number.isInteger(index) || typeof file !== "string")
      throw Error("Select a PDF first.");
    return new Uint8Array(await fs.readFile(file));
  });
  secure("suite:template", async (key) => {
    if (key === "letter") {
      const d = await dialog.showSaveDialog(getWindow(), {
        defaultPath: "WILP Experience Letters.xlsx",
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
      });
      if (!d.canceled)
        await fs.copyFile(
          path.join(__dirname, "resources", "WILP Experience Letters.xlsx"),
          d.filePath,
        );
      return;
    }
    if (!["sidh", "sort"].includes(key)) throw Error("Invalid template.");
    const dest = await dialog.showSaveDialog(getWindow(), {
      defaultPath: key + "_input.xlsx",
      filters: [{ name: "Excel", extensions: ["xlsx"] }],
    });
    if (!dest.canceled)
      await fs.writeFile(
        dest.filePath,
        await require("./common.cjs").workbook(
          key === "sort"
            ? ["Enrollment Number", "Company Name"]
            : ["Name", "Mobile No"],
          [],
          "Students",
        ),
      );
  });
  secure("suite:run", async (key, options, preview = false) => {
    if (!Object.hasOwn(modules, key) || !selected[key] || !options || busy())
      throw Error("Select the input files first.");
    const job = {
      ...selected[key],
      options,
      module: key,
      preview: key === "sort" && preview === true,
    };
    if (!job.preview && !job.output) throw Error("Choose the output folder.");
    if (["sort", "sidh"].includes(key) && !job.excel)
      throw Error("Choose an Excel workbook.");
    if (key === "sort") {
      if (!job.folder) throw Error("Choose the source folder.");
      if (
        job.output &&
        (await fs.realpath(job.folder)) === (await fs.realpath(job.output))
      )
        throw Error("Select separate input and output folders.");
    }
    if (key === "letter" && !options.custom) delete job.template;
    if (key === "sidh") portal.ready();
    if (key === "split") {
      if (!job.files || !Array.isArray(options.indices))
        throw Error("Select PDFs first.");
      job.files = [...new Set(options.indices)]
        .filter(Number.isInteger)
        .map((i) => job.files[i])
        .filter(Boolean);
      if (!job.files.length) throw Error("Select at least one PDF.");
    }
    return run(job);
  });
  secure("suite:open", async (key) => {
    if (selected[key]?.output) await shell.openPath(selected[key].output);
  });
  secure("suite:stop", () => worker?.postMessage({ stop: true }));
  secure("suite:reply", (id, data) => {
    if (activeID !== null && id === activeID) {
      activeID = null;
      worker?.postMessage(data);
    }
  });
  secure("suite:portal", (rect) => portal.open(rect));
  secure("suite:position", (rect) => portal.position(rect));
  secure("suite:tab", (action, id) => {
    if (busy()) throw Error("Wait for the active job.");
    return portal.tab(action, id);
  });
  secure("suite:portalZoom", (value) => portal.zoom(value));
  secure("suite:portalVisible", (visible) => {
    if (typeof visible === "boolean") portal.hide(!visible);
  });
  secure("suite:portalTools", () => portal.tools());
  secure("suite:closePortal", () => portal.close());
  // DataHub handoff: the workspace service has already authorised these paths.
  async function handoff(files) {
    if (busy()) throw Error("Finish the active batch first.");
    const info = await run({ inspect: "files", files });
    selected.split = { files };
    return { ...info, name: path.basename(files[0]), path: files[0], count: files.length };
  }
  return { busy, reset, handoff };
}
module.exports = { register };
