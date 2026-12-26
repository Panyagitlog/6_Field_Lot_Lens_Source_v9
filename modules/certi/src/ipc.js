// Thin client over window.certiScan (preload bridge). Unwraps the structured
// { ok, data | error } envelope and throws a typed error.

export class IpcError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "IpcError";
    this.code = code;
  }
}

async function call(method, ...args) {
  const api = window.parent.certiScan;
  if (!api || typeof api[method] !== "function") {
    throw new IpcError("NO_BRIDGE", "The desktop bridge is unavailable. Run CertiScan inside the Electron app (npm run dev), not in a plain browser.");
  }
  let response;
  try {
    response = await api[method](...args);
  } catch (error) {
    throw new IpcError("IPC_FAILED", error?.message || String(error));
  }
  if (!response?.ok) {
    throw new IpcError(response?.error?.code ?? "UNKNOWN", response?.error?.message ?? "Unknown error from the main process.");
  }
  return response.data;
}

export const ipc = {
  selectFolder: (purpose) => call("selectFolder", purpose),
  getFolders: () => call("getFolders"),
  scanPdfs: () => call("scanPdfs"),
  readPdf: (relativePath) => call("readPdf", relativePath),
  exportExcel: (records) => call("exportExcel", records),
  exportCleanExcel: (records) => call("exportCleanExcel", records),
  previewRename: (records) => call("previewRename", records),
  executeRename: (records) => call("executeRename", records),
};
