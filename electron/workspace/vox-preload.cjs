"use strict";
// The bridge of the two small windows of Vox Studio: the hidden sound converter and the voice typing bar.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("voxio", { io: (m) => ipcRenderer.invoke("vox:io", m), on: (f) => { ipcRenderer.on("vox:do", (_e, m) => f(m)); } });
