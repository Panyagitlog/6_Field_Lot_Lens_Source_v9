"use strict";
// Preload of the hidden LectureFlow recorder window (a local page of this application, never a website).
// It can only hand recorded bytes and status messages to the main process.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("lfRec", {
  chunk: (seg, data) => ipcRenderer.send("lf:rec", { seg, data }),
  event: (e) => ipcRenderer.send("lf:rec-event", e),
});
