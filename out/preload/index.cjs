"use strict";
const require$$0 = require("electron");
var preload = {};
var hasRequiredPreload;
function requirePreload() {
  if (hasRequiredPreload) return preload;
  hasRequiredPreload = 1;
  const { contextBridge, ipcRenderer, webUtils } = require$$0;
  const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
  contextBridge.exposeInMainWorld("elv", {
    cloudAuthorize: (t) => call("cloud:authorize", t),
    cloudClear: () => call("cloud:clear"),
    secureGet: () => call("cloud:sessionGet"),
    secureSet: (v) => call("cloud:sessionSet", v),
    secureRemove: () => call("cloud:sessionRemove"),
    cloudWorkspace: (v) => call("cloud:workspace", v),
    cloudCheck: () => call("cloud:check"),
    cloudUpdate: () => call("cloud:update"),
    cloudInstall: (auto) => call("cloud:install", auto === true),
    cloudInspectExe: (file, metadata) => call(
      "cloud:inspectExe",
      file ? webUtils.getPathForFile(file) : null,
      metadata ? webUtils.getPathForFile(metadata) : null
    ),
    cloudPublish: (n) => call("cloud:publish", n),
    cloudAdmin: (b) => call("cloud:admin", b),
    cloudProgress: (cb) => {
      const fn = (_e, x) => cb(x);
      ipcRenderer.on("cloud:progress", fn);
      return () => ipcRenderer.removeListener("cloud:progress", fn);
    },
    appInfo: () => call("app:info"),
    getSettings: () => call("settings:get"),
    setSettings: (patch) => call("settings:set", patch),
    setDirty: (v) => call("app:setDirty", !!v),
    pickExcel: (requiredKeys) => call("dialog:pickExcel", requiredKeys),
    pickPdfs: () => call("dialog:pickPdfs"),
    pickPdfFolder: () => call("dialog:pickPdfFolder"),
    pickOutputDir: () => call("dialog:pickOutputDir"),
    getOutputDir: () => call("output:getDir"),
    readPdf: (id) => call("pdf:read", id),
    /** Drag & drop: dropped File objects -> paths (main re-validates them). */
    dropFiles: (files, requiredKeys) => {
      const paths = Array.from(files || []).map((f) => webUtils.getPathForFile(f)).filter(Boolean);
      const excel = paths.find((p) => /\.(xlsx|xls|xlsm|csv)$/i.test(p));
      const rest = paths.filter((p) => p !== excel);
      return Promise.all([
        rest.length ? call("files:dropPdfs", rest) : Promise.resolve({ ok: true, data: [] }),
        excel ? call("files:dropExcel", excel, requiredKeys) : Promise.resolve(null)
      ]).then(([pdfs, xl]) => ({ pdfs, excel: xl }));
    },
    saveOutputs: (req) => call("output:save", req),
    exportReport: (req) => call("export:report", req),
    exportExtraction: (rows, outputDir) => call("export:extraction", rows, outputDir),
    showItem: (p) => call("shell:show", p),
    openOutput: () => call("shell:openOutput")
  });
  function subscribe2(channel, fn) {
    const listener = (_, v) => fn(v);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
  contextBridge.exposeInMainWorld("ojt", {
    settings: () => ipcRenderer.invoke("ojt:settings"),
    diagnostics: () => ipcRenderer.invoke("ojt:diagnostics"),
    import: () => ipcRenderer.invoke("ojt:import"),
    sheet: (s) => ipcRenderer.invoke("ojt:sheet", s),
    folder: () => ipcRenderer.invoke("ojt:folder"),
    template: () => ipcRenderer.invoke("ojt:template"),
    preview: (r) => ipcRenderer.invoke("ojt:preview", r),
    start: () => ipcRenderer.invoke("ojt:start"),
    recheck: () => ipcRenderer.invoke("ojt:recheck"),
    control: (m) => ipcRenderer.invoke("ojt:control", m),
    open: (m) => ipcRenderer.invoke("ojt:open", m),
    onEvent: (fn) => subscribe2("ojt:event", fn),
    mergeDefaults: () => ipcRenderer.invoke("ojt:merge:defaults"),
    mergePick: (k) => ipcRenderer.invoke("ojt:merge:pick", k),
    mergeResetGenerated: () => ipcRenderer.invoke("ojt:merge:reset-generated"),
    mergeScan: () => ipcRenderer.invoke("ojt:merge:scan"),
    mergeStart: () => ipcRenderer.invoke("ojt:merge:start"),
    mergeStop: () => ipcRenderer.invoke("ojt:merge:stop"),
    mergeOpen: (w) => ipcRenderer.invoke("ojt:merge:open", w),
    onMergeEvent: (fn) => subscribe2("ojt:merge:event", fn)
  });
  contextBridge.exposeInMainWorld("certiScan", {
    appName: "CertiScan Desktop",
    version: "1.1.0",
    // Every method resolves to { ok:true, data } or { ok:false, error:{code,message} }.
    selectFolder: (purpose) => call("certi:folder:select", purpose),
    getFolders: () => call("certi:app:folders"),
    scanPdfs: () => call("certi:pdf:scan"),
    readPdf: (relativePath) => call("certi:pdf:read", relativePath),
    exportExcel: (records) => call("certi:report:export", records),
    exportCleanExcel: (records) => call("certi:report:exportClean", records),
    previewRename: (records) => call("certi:rename:preview", records),
    executeRename: (records) => call("certi:rename:execute", records)
  });
  contextBridge.exposeInMainWorld("lotTools", {
    pick: (key, kind) => call("suite:pick", key, kind),
    template: (key) => call("suite:template", key),
    preview: (index) => call("suite:preview", index),
    run: (key, options, preview) => call("suite:run", key, options, preview),
    stop: () => call("suite:stop"),
    open: (key) => call("suite:open", key),
    portal: (rect) => call("suite:portal", rect),
    position: (rect) => call("suite:position", rect),
    portalTab: (action, id) => call("suite:tab", action, id),
    portalTabs: (fn) => subscribe2("suite:tabs", fn),
    portalError: (fn) => subscribe2("suite:portalError", fn),
    portalKey: (fn) => subscribe2("suite:portalKey", fn),
    portalZoom: (factor) => call("suite:portalZoom", factor),
    portalVisible: (visible) => call("suite:portalVisible", visible),
    portalTools: () => call("suite:portalTools"),
    closePortal: () => call("suite:closePortal"),
    progress: (fn) => subscribe2("suite:progress", fn),
    extract: (fn) => subscribe2("suite:extract", fn),
    reply: (id, data) => call("suite:reply", id, data)
  });
  contextBridge.exposeInMainWorld("workspace", {
    call: (op, args) => call("ws:call", String(op), args || {}),
    onEvent: (fn) => subscribe2("ws:event", fn),
    drop: (files, kind) => call("ws:call", "drop", {
      kind,
      paths: Array.from(files || []).map((f) => webUtils.getPathForFile(f)).filter(Boolean)
    })
  });
  return preload;
}
var legacy;
var hasRequiredLegacy;
function requireLegacy() {
  if (hasRequiredLegacy) return legacy;
  hasRequiredLegacy = 1;
  legacy = requirePreload();
  return legacy;
}
requireLegacy();
const subscribe = (topic, cb) => {
  const handle = (_, payload) => cb(payload);
  require$$0.ipcRenderer.on(topic, handle);
  return () => {
    require$$0.ipcRenderer.removeListener(topic, handle);
  };
};
const payroll = {
  request: (command) => require$$0.ipcRenderer.invoke("pay:request", command),
  drop: (files) => require$$0.ipcRenderer.invoke(
    "pay:request",
    { type: "inspect" },
    Array.from(files, (f) => require$$0.webUtils.getPathForFile(f)).filter(Boolean)
  ),
  control: (action) => require$$0.ipcRenderer.invoke("pay:control", action),
  onProgress: (cb) => subscribe("pay:progress", cb),
  onPages: (cb) => subscribe("pay:pages", cb),
  mounted: (token, ok) => require$$0.ipcRenderer.invoke("pay:mounted", token, ok)
};
const desktop = {
  development: !process.isMainFrame ? false : process.argv.includes("--lotlens-dev"),
  platform: process.platform,
  action: (action) => require$$0.ipcRenderer.invoke("desktop:action", action)
};
require$$0.contextBridge.exposeInMainWorld("payroll", payroll);
require$$0.contextBridge.exposeInMainWorld("desktop", desktop);
