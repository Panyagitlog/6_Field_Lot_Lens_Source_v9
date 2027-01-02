"use strict";
const { Worker } = require("node:worker_threads");
const path = require("node:path"),
  crypto = require("node:crypto");
const { app, ipcMain, dialog, shell } = require("electron");
const V = require("../validators.cjs");
const { modes } = require("./rules.cjs");
const { labels } = require("./rules.cjs");
function validate(a, activeLabels = labels) {
  if (!V.isPlainObject(a)) throw Error("Invalid payroll request.");
  const type = V.oneOf(a.type, "operation", [
    "info",
    "history",
    "inspect",
    "logo",
    "import",
    "detail",
    "edit",
    "preview",
    "reset",
    "run",
    "recover",
    "open",
    "printers",
  ]);
  if (type === "import") {
    const plans = V.arr(a.plans, "sheets", 24).map((p) => {
      if (!V.isPlainObject(p) || !V.isPlainObject(p.map))
        throw Error("Check column mapping.");
      const map = {};
      for (const [k, col] of Object.entries(p.map)) {
        if (!Object.hasOwn(activeLabels, k))
          throw Error("Unsupported payroll field. Reopen Payroll and select the workbook again.");
        map[k] = V.intRange(col, "column", 0, 255);
      }
      return { index: V.intRange(p.index, "sheet", 0, 99), map };
    });
    return { type, plans };
  }
  if (["detail", "edit", "preview"].includes(type)) {
    const id = V.intRange(a.id, "record", 0, 9999);
    const patch = {};
    if (type === "edit") {
      if (!V.isPlainObject(a.patch)) throw Error("Invalid corrections.");
      for (const [key, v] of Object.entries(a.patch)) {
        if (!Object.hasOwn(activeLabels, key)) throw Error("Unrecognized field.");
        patch[key] = V.str(v, "field", { max: 250 });
      }
    }
    return { type, id, patch };
  }
  if (type === "run") {
    const ids = V.arr(a.ids, "selection", 10000).map((n) =>
      V.intRange(n, "record", 0, 9999),
    );
    const mode = V.oneOf(a.mode, "output", modes);
    if (
      new Set(ids).size !== ids.length ||
      (!ids.length && !["template", "register", "errors"].includes(mode))
    )
      throw Error("Check the selected rows.");
    return { type, mode, ids, batch: V.intRange(a.batch, "batch", 1, 10000) };
  }
  if (type === "recover")
    return { type, job: V.str(a.job, "job", { max: 40 }) };
  return { type };
}
function register({ getWindow, cloud }) {
  let activeLabels = labels;
  let worker,
    working = false,
    seq = 0,
    owner,
    folder,
    print,
    ack,
    epoch = 0;
  const pending = new Map();
  require("../results.cjs").provide("payslip", () => [folder]);
  function reset() {
    activeLabels = labels;
    epoch++;
    working = false;
    owner = folder = print = null;
    if (ack) clearTimeout(ack.timer);
    ack = null;
    for (const p of pending.values())
      p.reject(Error("The payroll session closed."));
    pending.clear();
    worker?.terminate();
    worker = null;
  }
  function trusted(e) {
    const w = getWindow();
    if (
      !w ||
      w.isDestroyed() ||
      e.sender !== w.webContents ||
      e.senderFrame !== w.webContents.mainFrame
    )
      throw Error("Untrusted request.");
    return w;
  }
  function getWorker(user) {
    if (worker && owner !== user) reset();
    if (worker) return worker;
    owner = user;
    const database = path.join(
      app.getPath("userData"),
      "payroll-" +
        crypto.createHash("sha256").update(user).digest("hex").slice(0, 20) +
        ".sqlite",
    );
    const w = (worker = new Worker(path.join(__dirname, "worker.cjs"), {
      workerData: { database },
      resourceLimits: { maxOldGenerationSizeMb: 720 },
    }));
    w.on("message", (m) => {
      if (worker !== w) return;
      const wc = getWindow()?.webContents;
      if (m.progress) return wc?.send("pay:progress", m.progress);
      if (m.pages) {
        if (!print || !wc || ack || m.pages.length > 50)
          return w.postMessage({ type: "printed", ok: false });
        const token = crypto.randomUUID();
        ack = {
          token,
          timer: setTimeout(() => {
            ack = null;
            w.postMessage({ type: "printed", ok: false });
          }, 30000),
        };
        wc.send("pay:pages", { token, pages: m.pages });
        return;
      }
      const p = pending.get(m.rid);
      pending.delete(m.rid);
      if (p) m.error ? p.reject(Error(m.error)) : p.resolve(m.result);
    });
    w.on("error", () => {
      if (w === worker) reset();
    });
    w.on("exit", () => {
      if (w === worker) reset();
    });
    return w;
  }
  ipcMain.handle("pay:mounted", async (e, token, ok) => {
    const w = trusted(e);
    if (!ack || ack.token !== token || !print || !worker)
      throw Error("Print request expired.");
    clearTimeout(ack.timer);
    ack = null;
    let success = false;
    const current = worker;
    try {
      if (ok === true)
        success = await new Promise((resolve) =>
          w.webContents.print(
            {
              ...print,
              landscape: false,
              silent: true,
              printBackground: true,
              margins: { marginType: "none" },
            },
            resolve,
          ),
        );
    } finally {
      if (worker === current)
        current.postMessage({ type: "printed", ok: success === true });
    }
  });
  ipcMain.handle("pay:control", async (e, action) => {
    trusted(e);
    V.oneOf(action, "action", ["pause", "resume", "cancel"]);
    if (action !== "cancel") await cloud.requireAuth();
    worker?.postMessage({ type: "control", action });
  });
  ipcMain.handle("pay:request", async (e, a, drop) => {
    const win = trusted(e),
      v = validate(a, activeLabels),
      gen = epoch,
      auth = await cloud.requireAuth();
    if (gen !== epoch || cloud.isBusy())
      throw Error("The workspace changed. Try again.");
    if (working) throw Error("Wait for the current batch.");
    const wc = win.webContents;
    const w = getWorker(auth.id);
    if (v.type === "open")
      return folder ? await shell.openPath(folder) : "No export to open.";
    if (v.type === "printers")
      return (await wc.getPrintersAsync()).map((p) => ({
        name: p.name,
        label: p.displayName || p.name,
        default: p.isDefault,
      }));
    const busy = ["inspect", "import", "run", "edit", "logo", "reset"].includes(
      v.type,
    );
    if (busy) working = true;
    try {
      if (v.type === "inspect" || v.type === "logo") {
        const image = v.type === "logo";
        const extensions = image
          ? ["png", "jpg", "jpeg"]
          : ["xlsx", "xls", "csv"];
        const picks =
          drop?.length && !image
            ? drop
            : (
                await dialog.showOpenDialog(win, {
                  title: image
                    ? "Choose a company logo"
                    : "Choose stipend files",
                  properties: image
                    ? ["openFile"]
                    : ["openFile", "multiSelections"],
                  filters: [
                    { name: image ? "Logo" : "Excel or CSV", extensions },
                  ],
                })
              ).filePaths;
        if (!picks.length) return null;
        const files = V.arr(picks, "input", 24).map((f) =>
          V.absPath(f, "file"),
        );
        if (
          files.some(
            (f) => !extensions.includes(path.extname(f).slice(1).toLowerCase()),
          )
        )
          throw Error("Unsupported file format.");
        if (image) v.file = files[0];
        else v.files = files;
      }
      if (v.type === "run") {
        if (v.mode === "print") {
          const deviceName = V.str(a.printer, "printer", {
            max: 500,
            allowEmpty: false,
          });
          if (!(await wc.getPrintersAsync()).some((p) => p.name === deviceName))
            throw Error("Select an available printer.");
          const copies = V.intRange(a.copies, "copies", 1, 99);
          const pageSize = V.oneOf(a.paper, "paper", ["A4", "Letter", "Legal"]);
          const answer = await dialog.showMessageBox(win, {
            type: "question",
            title: "Confirm printing",
            buttons: ["Cancel", "Print"],
            defaultId: 0,
            cancelId: 0,
            message:
              "Send " + v.ids.length + " payslips to " + deviceName + "?",
            detail:
              copies +
              " copies • " +
              pageSize +
              " portrait. Printing cannot be recalled after submission.",
          });
          if (answer.response !== 1) return null;
          print = { deviceName, copies, pageSize };
        } else {
          const result = await dialog.showOpenDialog(win, {
            title: "Choose a private destination folder",
            properties: ["openDirectory", "createDirectory"],
          });
          if (result.canceled || !result.filePaths[0]) return null;
          v.dir = result.filePaths[0];
        }
      }
      if (w !== worker) throw Error("Payroll session expired.");
      const rid = ++seq;
      const result = await new Promise((resolve, reject) => {
        pending.set(rid, { resolve, reject });
        w.postMessage({ ...v, rid });
      });
      // Validate against the same schema the active worker gave the editor.
      if (v.type === "info" && worker === w)
        activeLabels = Object.fromEntries(result.fields);
      if (result?.folder) folder = result.folder;
      return result;
    } finally {
      if (busy && worker === w) {
        working = false;
        print = null;
      }
    }
  });
  return { reset, busy: () => working };
}
module.exports = { register, validate };
