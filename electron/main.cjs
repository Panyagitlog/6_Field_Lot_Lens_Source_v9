// Electron main process: secure window, local-only app:// protocol, validated IPC.
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  net,
  session,
  shell,
  Menu,
  safeStorage,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { loadFeature } = require("./esm.cjs");
const V = require("./validators.cjs");
const { createStore } = require("./services/store.cjs");
const sheetJobs = require("./services/sheet-job.cjs");
const { createRegistry } = require("./services/fileRegistry.cjs");
const {
  saveOutputs,
  withOutputNames,
  buildReports,
  stamp,
} = require("./services/output.cjs");

const DEV_URL =
  !app.isPackaged && process.env.ELV_DEV ? "http://127.0.0.1:5173" : "";
// Retain an existing per-user settings/session directory on upgrade.
if (app.isPackaged)
  for (const former of ["6 Field Lot Lens", "DMCFS Desktop", "Enrolment Letter Verifier"]) {
    const old = path.join(app.getPath("appData"), former);
    if (
      (former === "6 Field Lot Lens" && fs.existsSync(old)) ||
      fs.existsSync(path.join(old, "lotlens-cloud")) ||
      fs.existsSync(path.join(old, "settings.json"))
    ) {
      app.setPath("userData", old);
      break;
    }
  }
const E2E = !app.isPackaged && process.env.ELV_E2E === "1"; // test hook: native dialogs answered from environment variables
const DIST = path.join(__dirname, "..", "dist");
function getSupabaseOrigin() {
  if (DEV_URL && process.env.VITE_SUPABASE_URL) {
    try {
      const url = new URL(process.env.VITE_SUPABASE_URL);
      if (url.protocol === "https:" && url.hostname) return url.origin;
    } catch {
      return "";
    }
  }
  if (!DEV_URL) {
    try {
      const config = JSON.parse(
        fs.readFileSync(path.join(DIST, "supabase-origin.json"), "utf8"),
      );
      const url = new URL(config.origin);
      if (url.protocol === "https:" && url.hostname) return url.origin;
    } catch {
      return "";
    }
  }
  try {
    const envText = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
    const match = envText.match(
      /^\s*VITE_SUPABASE_URL\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\r\n]*))\s*$/m,
    );
    const url = new URL((match?.[1] || match?.[2] || match?.[3] || "").trim());
    if (url.protocol === "https:" && url.hostname) return url.origin;
  } catch {
    return "";
  }
  return "";
}
const SUPABASE_ORIGIN = getSupabaseOrigin();
const { createCloud } = require("./services/cloud.cjs");
let payroll,
  cloud,
  extensions,
  workspace,
  nativeJobs = 0;
function cloudConfig() {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(DIST, "supabase-origin.json"), "utf8"),
    );
  } catch {
    return {};
  }
}
const APP_NAME = "DMCFS - iGrow";
const DEVELOPER = "Pranav Phalke";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
  // LectureFlow presentation, recorder and player pages, and the lecture videos the operator chose (lf-media.cjs).
  { scheme: "lfmedia", privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
  // Exam Tracker screenshots, served only in the Exam Tracker window's own session. Same as SCHEME in
  // modules/exam-tracker/electron/main.cjs, written here so that module loads only when Exam Tracker opens.
  { scheme: "shot", privileges: { standard: true, secure: true } },
]);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".gz": "application/gzip",
  ".map": "application/json",
  ".pfb": "application/octet-stream",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".bcmap": "application/octet-stream",
};
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "media-src 'self' blob:",
  `connect-src 'self' blob: data: ${SUPABASE_ORIGIN}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'self' blob:",
  "frame-ancestors 'self'",
].join("; ");

let win = null,
  store,
  registry,
  dirty = false,
  sessionOutputDir = "";
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
else
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

let tray = null,
  quitting = false;
const showWindow = () => {
  tray?.destroy();
  tray = null;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
};
function hideToTray(reason = "WhatsApp messages are scheduled") {
  const { Tray, Menu, nativeImage } = require("electron");
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "..", "build", "icon.png")).resize({ width: 16, height: 16 }));
    tray.on("click", showWindow);
  }
  // The menu shows the running LectureFlow lecture; it is rebuilt every minute while the icon is there.
  const menu = () => {
    if (!tray) return;
    const live = workspace?.lecture?.live();
    const left = live ? Math.max(0, Math.round((live.end - Date.now()) / 60000)) : 0;
    tray.setToolTip(APP_NAME + ": " + (live ? "lecture “" + live.name + "” – " + left + " min left" : reason));
    tray.setContextMenu(Menu.buildFromTemplate([
      ...(live ? [{ label: "Lecture: " + live.name, enabled: false }, { label: "State: " + live.state.replace(/_/g, " ").toLowerCase() + ", " + left + " min left", enabled: false }, { label: "Open Live Studio", click: () => { showWindow(); workspace.lecture.open(); } }, { label: "Stop lecture", click: () => { showWindow(); workspace.lecture.open(); workspace.lecture.stop(); } }, { type: "separator" }] : []),
      { label: "Open", click: showWindow },
      { label: "Exit", click: () => { showWindow(); quitting = true; win?.close(); quitting = false; } },
    ]));
  };
  menu();
  const again = setInterval(() => (tray ? menu() : clearInterval(again)), 60000);
  win.hide();
}
function createWindow() {
  const isLight = store.getSettings().appearance === "light";
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 820,
    minHeight: 600,
    backgroundColor: isLight ? "#F8FAFC" : "#0D1117",
    frame: process.platform === "win32",
    titleBarStyle: "hidden",
    titleBarOverlay:
      process.platform === "win32"
        ? {
            height: 39,
            color: isLight ? "#FFFFFF" : "#161E27",
            symbolColor: isLight ? "#17212B" : "#F1F5F9",
          }
        : false,
    title: APP_NAME,
    show: false,
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      additionalArguments: !app.isPackaged && DEV_URL ? ["--lotlens-dev"] : [],
      preload: path.join(__dirname, "..", "out", "preload", "index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.webContents.on("render-process-gone", () => {
    payroll?.reset();
    extensions?.reset();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, url) => {
    if (
      url !== "app://local/index.html" &&
      !(DEV_URL && new URL(url).origin === DEV_URL)
    )
      e.preventDefault();
  });
  win.on("close", (e) => {
    const leaving = quitting;
    quitting = false; // A cancelled exit must ask again.
    // A running LectureFlow lecture: presenting and recording need the application. Never end it without asking.
    const lecture = workspace?.lecture?.live();
    if (lecture && (!E2E || process.env.ELV_E2E_TRAY)) {
      e.preventDefault();
      const pick = dialog.showMessageBoxSync(win, {
        type: "warning",
        buttons: ["Cancel", "Keep running", "Stop lecture"],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
        title: APP_NAME,
        message: "The lecture “" + lecture.name + "” is running.",
        detail: "Presenting, recording and screenshots continue only while this application runs.\n\nKeep running: the application stays in the notification area next to the clock.\nStop lecture: the lecture ends now, the evidence is kept and the reports are generated. Close the application again afterwards.",
      });
      if (pick === 1) hideToTray("LectureFlow lecture is running");
      if (pick === 2) workspace.lecture.stop();
      return;
    }
    if (extensions?.busy() || payroll?.busy() || workspace?.busy()) {
      e.preventDefault();
      dialog.showMessageBox(win, {
        message: "Stop the active batch or let it finish before closing.",
      });
      return;
    }
    // Scheduled messages need the running application, so offer to keep it in the notification area.
    if (!leaving && workspace?.planned() && (!E2E || process.env.ELV_E2E_TRAY)) {
      const pick = dialog.showMessageBoxSync(win, {
        type: "question",
        buttons: ["Cancel", "Keep running", "Exit"],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
        title: APP_NAME,
        message: "WhatsApp messages or LectureFlow lectures are scheduled.",
        detail: "They run only while this application is running and you are signed in. A computer that is turned off cannot start a lecture. Keep it running in the notification area next to the clock?",
      });
      if (pick !== 2) e.preventDefault();
      if (pick === 1) hideToTray();
      if (pick !== 2) return;
    }
    // Voice typing stays available if the employee chose so in Vox Studio.
    if (!leaving && !dirty && workspace?.voice()) {
      e.preventDefault();
      return hideToTray("voice typing is on");
    }
    if (!dirty || E2E) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Cancel", "Close without saving"],
      defaultId: 0,
      cancelId: 0,
      title: APP_NAME,
      message: "There is work in this session.",
      detail: "Close only after saving the files you need.",
    });
    if (choice === 0) e.preventDefault();
  });
  win.on("show", () => { tray?.destroy(); tray = null; });
  win.on("closed", () => {
    sheetJobs.stop();
    {
      extensions?.reset();
      payroll?.reset();
      workspace?.reset();
    }
    win = null;
  });
  win.loadURL(DEV_URL || "app://local/index.html");
}

function setupSecurity() {
  // The microphone is the only permission, only for the main window and the voice typing bar, and only while an employee records.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) =>
    cb(perm === "media" && !!win && (wc === win.webContents || !!workspace?.mic(wc)) && details.isMainFrame && details.mediaTypes?.length === 1 && details.mediaTypes[0] === "audio"),
  );
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    const headers = { ...details.responseHeaders };
    if (details.url.startsWith("app://"))
      headers["Content-Security-Policy"] = [CSP];
    cb({ responseHeaders: headers });
  });
  // Only the local app, dev server, and configured Supabase Auth origin may connect.
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url;
    let isSupabase = false;
    try {
      isSupabase = !!SUPABASE_ORIGIN && new URL(u).origin === SUPABASE_ORIGIN;
    } catch {
      /* Non-URL schemes are checked below. */
    }
    const ok =
      u.startsWith("app://") ||
      u.startsWith("devtools://") ||
      u.startsWith("blob:") ||
      u.startsWith("data:") ||
      isSupabase ||
      (DEV_URL && (u.startsWith(DEV_URL) || u.startsWith("ws://127.0.0.1")));
    cb({ cancel: !ok });
  });
  protocol.handle("app", async (req) => {
    try {
      if (new URL(req.url).hostname !== "local")
        return new Response("Forbidden", { status: 403 });
      let p = decodeURIComponent(new URL(req.url).pathname);
      if (p === "/" || p === "") p = "/index.html";
      const full = path.normalize(path.join(DIST, p));
      if (!full.startsWith(DIST + path.sep))
        return new Response("Forbidden", { status: 403 });
      return new Response(await fsp.readFile(full), {
        headers: {
          "Content-Type":
            MIME[path.extname(full).toLowerCase()] ||
            "application/octet-stream",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

// Handlers return { ok, data } / { ok:false, error } so validation errors never surface as raw exceptions.
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (
      !win ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame
    )
      return { ok: false, error: "Untrusted sender." };
    try {
      const localJob = /^(dialog:|files:|pdf:|output:|export:|shell:)/.test(
        channel,
      );
      if (localJob) {
        await cloud.requireAuth();
        if (cloud.isBusy()) throw new Error("A release operation is running.");
        nativeJobs++;
      }
      try {
        return { ok: true, data: await fn(...args) };
      } finally {
        if (localJob) nativeJobs--;
      }
    } catch (e) {
      return {
        ok: false,
        error: e.message || String(e),
        code: e.code || e.name,
      };
    }
  });
}
const splitList = (v) => (v ? v.split("|").filter(Boolean) : []);

async function importExcel(p, requiredKeys) {
  const info = await registry.register(p, "excel");
  if (!info)
    throw new Error(
      "That file is not a supported Excel or CSV file. Use .xlsx, .xls, .xlsm or .csv.",
    );
  const buf = await registry.readBytes(info.id, "excel");
  const keys =
    Array.isArray(requiredKeys) &&
    requiredKeys.every((k) => typeof k === "string")
      ? requiredKeys
      : undefined;
  try {
    const master = await sheetJobs.run("master", { bytes:buf,name:info.name,keys });
    if (!master || !master.columns || !Array.isArray(master.records)) {
      throw new Error(
        "The Excel file could not be read properly. Save it as a clean .xlsx or .csv file and try again.",
      );
    }
    return { file: info, master };
  } catch (e) {
    const err = new Error(
      e && e.message
        ? e.message
        : "The Excel file could not be opened. Save it as a clean .xlsx or .csv file and try again.",
    );
    err.code = e && e.code ? e.code : "EXCEL_INVALID";
    throw err;
  }
}

function registerIpc() {
  ipcMain.handle("desktop:action", (e, action) => {
    if (
      !win ||
      e.sender !== win.webContents ||
      e.senderFrame !== win.webContents.mainFrame
    )
      throw Error("Untrusted sender.");
    switch (action) {
      case "minimize":
        win.minimize();
        break;
      case "maximize":
        win.isMaximized() ? win.unmaximize() : win.maximize();
        break;
      case "close":
        win.close();
        break;
      case "light":
      case "dark": {
        const light = action === "light";
        if (store.getSettings().appearance !== action)
          store.setSettings({ appearance: action });
        if (process.platform === "win32")
          win.setTitleBarOverlay({
            height: 39,
            color: light ? "#FFFFFF" : "#161E27",
            symbolColor: light ? "#17212B" : "#F1F5F9",
          });
        win.setBackgroundColor(light ? "#F8FAFC" : "#0D1117");
        break;
      }
      default:
        throw Error("Unsupported window command.");
    }
  });
  payroll = require("./payroll/register.cjs").register({
    getWindow: () => win,
    cloud,
  });

  handle("cloud:authorize", (t) => cloud.authorize(t, true));
  handle("cloud:announcement", () => cloud.announcement());
  handle("cloud:clear", () => {
    sheetJobs.stop();
    {
      extensions?.reset();
      payroll?.reset();
      workspace?.reset();
    }
    cloud.clear();
    dirty = false;
  });
  handle("cloud:sessionGet", () => cloud.sessionGet());
  handle("cloud:sessionSet", (v) => cloud.sessionSet(v));
  handle("cloud:sessionRemove", () => cloud.sessionRemove());
  handle("cloud:workspace", (v, id) => {
    if (!v && (extensions?.busy() || payroll?.busy() || sheetJobs.busy()))
      throw Error("Stop the active batch first.");
    cloud.setWorkspace(V.bool(v, "workspace"), id);
    if (!v) {
      extensions?.reset();
      payroll?.reset();
    }
  });
  handle("cloud:check", () =>
    process.platform === "win32"
      ? cloud.check()
      : {
          status: "unavailable",
          message: "Linux updates are installed through your administrator.",
        },
  );
  handle("cloud:update", () => {
    if (process.platform !== "win32")
      throw Error("Install the Linux package manually.");
    return cloud.update();
  });
  handle("cloud:install", (automatic) => cloud.install(automatic === true));
  handle("cloud:inspectExe", (p, m) => cloud.inspectExe(p, m));
  handle("cloud:publish", (n) => cloud.publish(n));
  handle("cloud:admin", (b) => cloud.admin(b));
  handle("app:info", () => ({
    name: APP_NAME,
    version: app.getVersion(),
    packaged: app.isPackaged,
    developer: DEVELOPER,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
  }));
  handle("settings:get", () => store.getSettings());
  handle("settings:set", async (patch) => {
    await cloud.requireAuth();
    if (
      patch?.outputDir &&
      ![sessionOutputDir, store.getSettings().outputDir].includes(
        patch.outputDir,
      )
    )
      throw Error("Choose a directory using the folder picker.");
    return store.setSettings(patch);
  });
  handle("app:setDirty", (v) => {
    dirty = V.bool(v, "dirty");
  });

  handle("dialog:pickExcel", async (requiredKeys) => {
    if (E2E && process.env.ELV_E2E_EXCEL)
      return importExcel(process.env.ELV_E2E_EXCEL, requiredKeys);
    const r = await dialog.showOpenDialog(win, {
      title: "Choose the Excel / CSV master file",
      properties: ["openFile"],
      filters: [
        { name: "Excel / CSV", extensions: ["xlsx", "xls", "xlsm", "csv"] },
      ],
    });
    return r.canceled || !r.filePaths[0]
      ? null
      : importExcel(r.filePaths[0], requiredKeys);
  });
  handle("files:dropExcel", (p, requiredKeys) =>
    importExcel(V.absPath(p, "path"), requiredKeys),
  );
  handle("dialog:pickPdfs", async () => {
    const paths =
      E2E && process.env.ELV_E2E_PDFS
        ? splitList(process.env.ELV_E2E_PDFS)
        : (
            await dialog.showOpenDialog(win, {
              title: "Choose enrolment letter PDFs",
              properties: ["openFile", "multiSelections"],
              filters: [{ name: "PDF documents", extensions: ["pdf"] }],
            })
          ).filePaths;
    return (
      await Promise.all(paths.map((p) => registry.register(p, "pdf")))
    ).filter(Boolean);
  });
  handle("dialog:pickPdfFolder", async () => {
    const dir =
      E2E && process.env.ELV_E2E_FOLDER
        ? process.env.ELV_E2E_FOLDER
        : (
            await dialog.showOpenDialog(win, {
              title: "Choose a folder containing PDFs",
              properties: ["openDirectory"],
            })
          ).filePaths[0];
    if (!dir) return [];
    const files = await registry.listPdfsInFolder(
      dir,
      store.getSettings().includeSubfolders,
    );
    return (
      await Promise.all(files.map((p) => registry.register(p, "pdf")))
    ).filter(Boolean);
  });
  handle("files:dropPdfs", async (paths) => {
    V.arr(paths, "paths", 5000).forEach((p) => V.absPath(p, "path"));
    const out = [];
    for (const p of paths) {
      const st = await fsp.stat(p).catch(() => null);
      if (st?.isDirectory())
        for (const f of await registry.listPdfsInFolder(
          p,
          store.getSettings().includeSubfolders,
        ))
          out.push(await registry.register(f, "pdf"));
      else out.push(await registry.register(p, "pdf"));
    }
    return out.filter(Boolean);
  });
  handle("pdf:read", async (id) => {
    const buf = await registry.readBytes(
      V.str(id, "id", { max: 100, allowEmpty: false }),
      "pdf",
    );
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });
  handle("dialog:pickOutputDir", async () => {
    if (E2E && process.env.ELV_E2E_OUT) {
      sessionOutputDir = process.env.ELV_E2E_OUT;
      return sessionOutputDir;
    }
    const r = await dialog.showOpenDialog(win, {
      title: "Choose the output folder",
      properties: ["openDirectory", "createDirectory"],
      defaultPath:
        sessionOutputDir || store.getSettings().outputDir || undefined,
    });
    if (r.canceled || !r.filePaths[0]) return null;
    sessionOutputDir = r.filePaths[0];
    return sessionOutputDir;
  });
  handle(
    "output:getDir",
    () => sessionOutputDir || store.getSettings().outputDir || "",
  );
  handle("output:save", async (req) => {
    if (!V.isPlainObject(req)) throw new Error("Invalid request.");
    const outputDir = V.absPath(req.outputDir, "outputDir");
    if (![sessionOutputDir, store.getSettings().outputDir].includes(outputDir))
      throw Error("Select the output directory in the desktop dialog.");
    sessionOutputDir = outputDir;
    const entries = V.arr(req.entries, "entries").map((e) => {
      if (!V.isPlainObject(e) || !V.isPlainObject(e.result))
        throw new Error("Invalid entry.");
      return {
        id: V.str(e.id, "id", { max: 100, allowEmpty: false }),
        result: e.result,
        manualName: e.manualName
          ? V.str(e.manualName, "manualName", { max: 200 })
          : "",
      };
    });
    return saveOutputs({
      registry,
      entries,
      outputDir,
      organise: V.bool(req.organise, "organise"),
      conflictMode: V.oneOf(req.conflictMode, "conflictMode", [
        "ask",
        "overwrite",
        "keepBoth",
        "skip",
      ]),
      saveDocuments: V.bool(req.saveDocuments, "saveDocuments"),
      individualReports: !!req.individualReports,
      batchFormats: {
        pdf: !!req.batchFormats?.pdf,
        xlsx: !!req.batchFormats?.xlsx,
      },
      excelName: V.str(req.excelName ?? "", "excelName", { max: 300 }),
      includeFullAadhaar: !store.getSettings().maskAadhaarInExports,
    });
  });
  handle("export:report", async (req) => {
    if (!V.isPlainObject(req) || !Array.isArray(req.results))
      throw new Error("Invalid request.");
    const format = V.oneOf(req.format, "format", [
      "pdf",
      "xlsx",
      "exceptions",
      "document",
    ]);
    const s = store.getSettings();
    const excelName = V.str(req.excelName ?? "", "excelName", { max: 300 });
    const named = await withOutputNames(
      req.results.map((r) => ({ result: r })),
      s.organiseOutput,
    );
    let buf, name, filters;
    if (format === "document") {
      const { buildDocumentPdf } = await loadFeature("reports/pdfReport.js");
      const { baseNameFor } = await loadFeature("output/fileNaming.js");
      buf = Buffer.from(buildDocumentPdf({ result: named[0], excelName }));
      name = `${baseNameFor(named[0]).base}.pdf`;
      filters = [{ name: "PDF report", extensions: ["pdf"] }];
    } else if (format === "pdf") {
      buf = await buildReports("pdf", { results: named, excelName });
      name = `Enrolment_Verification_Summary_${stamp()}.pdf`;
      filters = [{ name: "PDF report", extensions: ["pdf"] }];
    } else {
      buf = await buildReports("xlsx", {
        results: named,
        excelName,
        includeFullAadhaar: !s.maskAadhaarInExports,
        onlyExceptions: format === "exceptions",
      });
      name = `${format === "exceptions" ? "Enrolment_Verification_Exceptions" : "Enrolment_Verification_Details"}_${stamp()}.xlsx`;
      filters = [{ name: "Excel workbook", extensions: ["xlsx"] }];
    }
    const dir = sessionOutputDir || s.outputDir || app.getPath("documents");
    let filePath;
    if (E2E && process.env.ELV_E2E_OUT)
      filePath = path.join(process.env.ELV_E2E_OUT, name);
    else {
      const r = await dialog.showSaveDialog(win, {
        title: "Save report",
        defaultPath: path.join(dir, name),
        filters,
      });
      if (r.canceled || !r.filePath) return { canceled: true };
      filePath = r.filePath;
    }
    await fsp.writeFile(filePath, buf);
    registry.markWritten(filePath);
    return { canceled: false, path: filePath };
  });
  handle("export:extraction", async (rows, outputDir) => {
    V.arr(rows, "rows", 5000);
    const dir = outputDir
      ? V.absPath(outputDir, "outputDir")
      : sessionOutputDir ||
        store.getSettings().outputDir ||
        app.getPath("documents");
    const dirStat = await fsp.stat(dir).catch(() => null);
    if (!dirStat?.isDirectory())
      throw new Error(
        "The selected output folder is not available. Choose another folder.",
      );
    const buf = await sheetJobs.run("extraction", rows);
    const name = `Enrolment_Data_Extraction_${stamp()}.xlsx`;
    const r = await dialog.showSaveDialog(win, {
      title: "Save extracted data",
      defaultPath: path.join(dir, name),
      filters: [{ name: "Excel workbook", extensions: ["xlsx"] }],
    });
    if (r.canceled || !r.filePath) return { canceled: true };
    await fsp.writeFile(r.filePath, Buffer.from(buf));
    registry.markWritten(r.filePath);
    return { canceled: false, path: r.filePath };
  });
  handle("shell:show", (p) => {
    const full = V.absPath(p, "path");
    if (registry.wasWritten(full)) shell.showItemInFolder(full);
  });
  handle("shell:openOutput", async () => {
    const d = sessionOutputDir || store.getSettings().outputDir;
    if (d) await shell.openPath(d);
  });
}

if (primary)
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    store = createStore(app.getPath("userData"));
    registry = createRegistry();
    for (const id of ["checker", "extraction"]) require("./results.cjs").provide(id, () => registry.listWritten());
    setupSecurity();
    cloud = createCloud({
      app,
      safeStorage,
      dialog,
      getWindow: () => win,
      systemFetch: (url, options) => net.fetch(url, { ...options, bypassCustomProtocolHandlers: true }),
      origin: SUPABASE_ORIGIN,
      config: cloudConfig(),
      blocked: () =>
        dirty || nativeJobs > 0 || sheetJobs.busy() || extensions?.busy() || payroll?.busy() || workspace?.busy(),
      emit: (x) => {
        if (win && !win.isDestroyed())
          win.webContents.send("cloud:progress", x);
      },
    });
    registerIpc();
    extensions = require("./modules/register.cjs").register({
      getWindow: () => win,
      cloud,
    });
    const asPdfs = async (files) => (await Promise.all(files.map((p) => registry.register(p, "pdf")))).filter(Boolean);
    workspace = require("./workspace/register.cjs").register({
      getWindow: () => win,
      cloud,
      e2e: E2E,
      dev: DEV_URL,
      handoff: { checker: asPdfs, extraction: asPdfs, split: (files) => extensions.handoff(files) },
    });
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
app.on("before-quit", () => {
  quitting = true;
  if (!payroll?.busy()) payroll?.reset();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
