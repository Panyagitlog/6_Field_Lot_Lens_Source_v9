"use strict";
// Electron adapter: one IPC channel, trusted sender only, native dialogs, protected policy storage.
const { app, BrowserWindow, dialog, ipcMain, Notification, powerSaveBlocker, safeStorage, session, shell } = require("electron");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { createService } = require("./service.cjs");
const { allowed } = require("./legal-local.cjs");
const { allowed: voiceAllowed } = require("./vox-models.cjs");
const { createVoice } = require("./vox-windows.cjs");
let loads, lfShared, examTracker;
const { inside } = require("./access.cjs");
const PAPER = { A4: "A4", Letter: "Letter", Legal: "Legal" };
/** Print a local page with scripts off. Only files beside the page may load; every other request is refused. */
async function htmlPdf(file, p) {
  const part = "lotlens-print-" + Date.now(),
    ses = session.fromPartition(part, { cache: false }),
    base = path.dirname(fs.realpathSync(file));
  ses.webRequest.onBeforeRequest((d, cb) => {
    let ok = d.url.startsWith("data:");
    if (d.url.startsWith("file:"))
      try {
        ok = inside(base, fs.realpathSync(fileURLToPath(d.url)));
      } catch {
        ok = false;
      }
    cb({ cancel: !ok });
  });
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  const w = new BrowserWindow({ show: false, width: 1000, height: 1400, webPreferences: { session: ses, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: false } });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  let timer;
  try {
    return await Promise.race([
      (async () => {
        await w.loadURL(pathToFileURL(file).href);
        return Buffer.from(await w.webContents.printToPDF({ pageSize: PAPER[p.paper] || "A4", landscape: p.landscape, printBackground: p.background, preferCSSPageSize: false }));
      })(),
      new Promise((_, no) => (timer = setTimeout(() => no(Error("The page took too long to print.")), 60000))),
    ]);
  } finally {
    clearTimeout(timer);
    w.destroy();
  }
}
function register({ getWindow, cloud, handoff, e2e, dev }) {
  const dir = path.join(app.getPath("userData"), "workspace"),
    can = safeStorage.isEncryptionAvailable();
  const alive = () => getWindow() && !getWindow().isDestroyed() && getWindow();
  let device = "";
  const deviceId = async () => (device ||= await fsp.readFile(path.join(app.getPath("userData"), "lotlens-cloud", "device-id"), "utf8").then((s) => os.hostname() + " (" + s.trim().slice(0, 8) + ")", () => os.hostname()));
  const awakeFor = new Set();
  let awake = null;
  const service = createService({
    dir,
    handoff,
    protect: can ? { seal: (t) => safeStorage.encryptString(t), open: (b) => safeStorage.decryptString(b) } : null,
    identity: async () => {
      const u = await cloud.requireAuth();
      return { id: u.id, allowedApps:u.allowedApps, surpriseApps:u.surpriseApps, role: u.role, name: u.profile?.name || u.email || "", code: u.profile?.employee_code || "", version: app.getVersion(), device: await deviceId() };
    },
    emit: (type, data) => alive() && alive().webContents.send("ws:event", { type, data }),
    ui: {
      test: e2e,
      local: process.platform === "win32" && !e2e && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "6 Field Lot Lens") : "",
      /** Downloads the built-in AI with the proxy settings of Windows. The main session blocks the internet, so this has its own session for the addresses of the models only. */
      fetch(u, o) {
        if (!loads) {
          loads = session.fromPartition("lotlens-ai", { cache: false });
          loads.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(d.method === "GET" && (allowed(d.url) || voiceAllowed(d.url) || (e2e && d.url.startsWith("http://127.0.0.1:")))) }));
          loads.setPermissionRequestHandler((_w, _p, cb) => cb(false));
        }
        return loads.fetch(u, o);
      },
      documents: app.getPath("documents"),
      async pick({ title, folder, multiple, create, name, extensions, kind, defaultPath }) {
        const preset = e2e && process.env["ELV_E2E_WS_" + kind.toUpperCase() + (folder && kind !== "output" ? "_FOLDER" : "")];
        if (preset) return preset.split("|");
        const r = await dialog.showOpenDialog(alive(), { title, defaultPath, properties: folder ? ["openDirectory", ...(create ? ["createDirectory"] : [])] : ["openFile", ...(multiple ? ["multiSelections"] : [])], filters: extensions && !folder ? [{ name: name || "Files", extensions }] : undefined });
        return r.canceled ? [] : r.filePaths;
      },
      async confirm({ message, detail, action }) {
        if (e2e && process.env.ELV_E2E_CONFIRM) return process.env.ELV_E2E_CONFIRM === "yes";
        return (await dialog.showMessageBox(alive(), { type: "warning", buttons: ["Cancel", action], defaultId: 0, cancelId: 0, noLink: true, title: "6 Field Lot Lens", message, detail })).response === 1;
      },
      open: (p) => shell.openPath(p),
      link: (u) => shell.openExternal(u),
      /** Windows notification, only while the employee is looking at something else. */
      notify({ title, body, silent, open }) {
        const w = alive();
        if (!w || w.isFocused() || !Notification.isSupported()) return;
        const n = new Notification({ title, body, silent });
        n.on("click", () => { if (!alive()) return; if (w.isMinimized()) w.restore(); w.show(); w.focus(); open(); });
        n.show();
      },
      /** DMCFS Exam Tracker: its own window, sessions and data folder. Loaded at the first opening. */
      exam: (() => {
        const make = () => (examTracker ||= require("../../modules/exam-tracker/electron/main.cjs").createExamTracker({
          dataDir: path.join(app.getPath("userData"), "exam-tracker"),
          page: path.join(__dirname, "..", "..", "out", "exam-tracker", "index.html"),
          workerPath: path.join(__dirname, "ocr-worker.cjs").replace(/app\.asar(?=[\\/])/, "app.asar.unpacked"),
          whatsappPage: require("./wa-page.cjs"),
          host: alive,
          // New screenshots read while tracking appear among the Lot Lens notices, whichever application is open.
          onNotice: (n) => alive() && alive().webContents.send("ws:event", { type: "exam-notice", data: n }),
        }));
        return {
          open: () => make().open(),
          place: (rect, light) => { if (!examTracker) return; examTracker.place(rect); if (light != null) examTracker.theme(light ? "light" : "dark"); },
          close: () => examTracker?.close(),
          isOpen: () => !!examTracker?.isOpen(),
          tracking: () => !!examTracker?.tracking(),
        };
      })(),
      whatsapp: (partition, changed) => require("./wa-page.cjs").createDriver({ WebContentsView: require("electron").WebContentsView, session, partition, changed, host: alive, url: (e2e && process.env.LOTLENS_TEST_WA) || undefined }),
      /** LectureFlow: Google Meet view, presentation window, recorder and media checks. Built once per signed-in employee. */
      lectureflow({ changed, log, devices }) {
        const E = require("electron"), M = require("./lf-media.cjs"), { createMeet, PARTITION } = require("./lf-meet.cjs");
        lfShared ||= { recorder: M.createRecorder({ BrowserWindow, session, ipcMain, app }) };
        const presentation = M.createPresentation({ BrowserWindow, session, app });
        const meet = createMeet({ WebContentsView: E.WebContentsView, session, screen: E.screen, host: alive, changed, log, devices, presentTarget: () => presentation.frame() });
        return {
          meet, presentation, recorder: lfShared.recorder,
          probe: M.createProbe({ BrowserWindow, session }),
          player: (file) => M.openPlayer({ BrowserWindow, session, file }),
          tools: (folder) => M.findTools(folder),
          /** A Google sign-in cookie in the meeting session means the browser is signed in (Google Meet only). */
          signedIn: async () => (await session.fromPartition(PARTITION).cookies.get({ domain: "google.com" })).some((c) => ["SID", "__Secure-1PSID", "__Secure-3PSID"].includes(c.name)),
          thumb: async (p, width) => { const img = E.nativeImage.createFromPath(p); if (img.isEmpty()) return ""; return (width ? img.resize({ width, quality: "good" }) : img).toDataURL(); },
        };
      },
      /** The computer may not fall asleep while messages are planned. The screen may still turn off. */
      keepAwake(on, reason = "whatsapp") {
        on ? awakeFor.add(reason) : awakeFor.delete(reason);
        on = awakeFor.size > 0;
        if (on && awake === null) awake = powerSaveBlocker.start("prevent-app-suspension");
        else if (!on && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
      },
      /** Start with Windows: read or change. Null where it is not available. */
      startup(on) {
        if (process.platform !== "win32" || !app.isPackaged) return null;
        if (on !== undefined) app.setLoginItemSettings({ openAtLogin: on });
        return app.getLoginItemSettings().openAtLogin;
      },
      voice: createVoice({ dev }),
      ...(e2e && process.env.LOTLENS_TEST_VOX ? { voxModels: JSON.parse(process.env.LOTLENS_TEST_VOX) } : {}),
      front() { const w = alive(); if (!w) return; if (w.isMinimized()) w.restore(); w.show(); w.focus(); },
      reveal: (p) => shell.showItemInFolder(p),
      htmlPdf,
      copied: () => require("electron").clipboard.readText(),
    },
  });
  // After sleep the scheduler checks at once: a lecture due meanwhile starts late or is reported as missed.
  require("electron").powerMonitor.on("resume", () => service.lecture.resume());
  ipcMain.handle("ws:call", async (event, op, args) => {
    const win = alive();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) return { ok: false, error: "Untrusted sender." };
    try {
      return { ok: true, data: await service.call(op, args) };
    } catch (e) {
      return { ok: false, error: e.message || "The operation failed.", code: e.code || "ERROR" };
    }
  });
  return service;
}
module.exports = { register };
