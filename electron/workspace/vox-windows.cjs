"use strict";
// Electron side of Vox Studio: a hidden window that reads and writes sound formats, the voice typing bar, and the global shortcut.
const { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen, shell } = require("electron");
const fsp = require("node:fs/promises"), path = require("node:path");
const { start } = require("./child.cjs");
const fail = (message, code = "MEDIA") => Object.assign(Error(message), { code });
function createVoice({ dev }) {
  let codec = null, bar = null, rest, seq = 0, onBar = () => {}, moved = null;
  const work = new Map();
  const page = (o) => {
    const w = new BrowserWindow({ show: false, frame: false, skipTaskbar: true, title: "Vox Studio", ...o, webPreferences: { preload: path.join(__dirname, "vox-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false, devTools: !app.isPackaged } });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    return w;
  };
  const url = (role) => (dev || "app://local") + "/vox.html#" + role;
  function sleep() { clearTimeout(rest); rest = setTimeout(() => { if (!work.size && codec) { codec.w.destroy(); codec = null; } }, 60000); rest.unref?.(); }
  function open() {
    if (codec && !codec.w.isDestroyed()) return codec.ready;
    const w = page({ width: 300, height: 200 });
    codec = { w };
    const dead = () => { if (codec?.w === w) codec = null; for (const [id, j] of work) if (j.w === w) { work.delete(id); j.no(fail("The sound converter stopped. The file may be damaged.")); } };
    w.webContents.on("render-process-gone", () => w.destroy()); w.on("closed", dead);
    codec.ready = new Promise((ok, no) => { codec.ok = () => ok(w); setTimeout(() => no(fail("The sound converter did not start. Try again.")), 30000).unref?.(); w.once("closed", () => no(fail("The sound converter did not start. Try again."))); w.loadURL(url("codec")).catch(no); });
    return codec.ready;
  }
  /** One task of the hidden window. The window never gets a path. It can only read the file and write the target of this task. */
  async function task(op, { file, out, args = {}, signal, onInfo, onData, onProgress }) {
    const w = await open(), id = ++seq;
    if (signal?.aborted) throw fail("Stopped.", "CANCELLED");
    const input = file && (await fsp.open(file, "r")), output = out && (await fsp.open(out, "w"));
    const stop = () => { const j = work.get(id); if (j) { work.delete(id); if (!w.isDestroyed()) w.webContents.send("vox:do", { id, stop: true }); j.no(fail("Stopped.", "CANCELLED")); } };
    signal?.addEventListener("abort", stop, { once: true });
    try { return await new Promise((ok, no) => { work.set(id, { ok, no, w, input, output, onInfo, onData, onProgress }); (async () => w.webContents.send("vox:do", { id, op, size: input ? (await input.stat()).size : 0, args }))().catch(no); }); }
    finally { work.delete(id); signal?.removeEventListener("abort", stop); await input?.close(); await output?.close(); sleep(); }
  }
  const main = (e, w) => w && !w.isDestroyed() && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame;
  ipcMain.handle("vox:io", async (e, m) => {
    if (main(e, bar)) return onBar(m);
    if (!main(e, codec?.w)) throw Error("Untrusted sender.");
    if (m.ready) return codec.ok();
    const j = work.get(m.id);
    if (!j) throw Error("Stopped.");
    if (m.read) { const [a, b] = m.read; if (!(a >= 0 && b > a && b - a <= 64 << 20)) throw Error("Invalid range."); const d = Buffer.alloc(b - a), { bytesRead } = await j.input.read(d, 0, b - a, a); return d.subarray(0, bytesRead); }
    if (m.write) { if (!j.output || !(m.at >= 0)) throw Error("Invalid target."); await j.output.write(m.write, 0, m.write.length, m.at); return; }
    if (m.data) return j.onData(Buffer.from(m.data.buffer, m.data.byteOffset, m.data.byteLength));
    if (m.info) return j.onInfo?.(m.info);
    if (m.progress != null) return j.onProgress?.(m.progress);
    if (m.done) return void j.ok(m.done);
    if (m.error) return void j.no(fail(m.error));
  });
  const place = (w, h) => { const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, x = moved ? moved.x : a.x + Math.round(a.width / 2), y = moved ? moved.y : a.y + a.height - 14; return { x: Math.round(Math.min(Math.max(x - w / 2, a.x), a.x + a.width - w)), y: Math.round(Math.min(Math.max(y - h, a.y), a.y + a.height - h)), width: w, height: h }; };
  // Typing into other programs works on Windows only.
  let keys = null, wait = new Map(), released = () => {};
  function ask(what, args) {
    if (process.platform !== "win32") return Promise.resolve(null);
    if (!keys) { const c = (keys = start("vox-keys.cjs", { memory: 128 })), gone = () => { if (keys === c) keys = null; for (const ok of wait.values()) ok(null); wait.clear(); }; c.on("exit", gone); c.on("error", gone); c.on("message", (m) => { if (m.released) return released(); wait.get(m.call)?.(m.error ? null : m.result); wait.delete(m.call); }); }
    return new Promise((ok) => { const id = ++seq; wait.set(id, ok); setTimeout(() => { if (wait.delete(id)) { ok(null); keys?.kill(); } }, 5000).unref?.(); keys.send({ call: id, do: what, ...args }, (e) => { if (e && wait.delete(id)) ok(null); }); });
  }
  const pasteDelay = (ms) => new Promise((ok) => setTimeout(ok, ms));
  /** Everything that can be read from the clipboard is put back after the text was pasted. */
  function keep() { const image = clipboard.readImage(), o = { text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), ...(image.isEmpty() ? {} : { image }) }; return () => { const list = Object.fromEntries(Object.entries(o).filter(([, v]) => v)); Object.keys(list).length ? clipboard.write(list) : clipboard.clear(); }; }
  return {
    decode: (o) => task("decode", o), convert: (o) => task("convert", o), formats: () => task("formats", {}),
    mic: (wc) => !!bar && !bar.isDestroyed() && wc === bar.webContents,
    openMicSettings: () => process.platform === "win32" && shell.openExternal("ms-settings:privacy-microphone"),
    copy: (t) => clipboard.writeText(t),
    keys: { available: process.platform === "win32", target: () => ask("target"), held: (vk, fn) => { released = fn || (() => {}); return ask("held", { vk }); },
      async paste(target, text) {
        const why = target ? await ask("check", target) : "No text field was active.";
        if (why !== "") { clipboard.writeText(text); return { done: false, why: why || "Windows did not answer." }; }
        const back = keep();
        clipboard.writeText(text);
        await pasteDelay(60);
        const done = await ask("paste", target);
        if (!done) return { done: false, why: "The window changed." };
        await pasteDelay(700);
        if (clipboard.readText() === text) back();
        return { done: true };
      },
      undo: (target) => ask("undo", target) },
    shortcut(keysText, fn) { try { return globalShortcut.register(keysText, fn); } catch { return false; } },
    release: (k) => { try { globalShortcut.unregister(k); } catch { /* It was not registered. */ } },
    bar: {
      listen: (f) => (onBar = f),
      send: (m) => { if (bar && !bar.isDestroyed()) bar.webContents.send("vox:do", m); },
      get window() { return bar; },
      show({ width, height, focus }) {
        if (!bar || bar.isDestroyed()) {
          bar = page({ ...place(width, height), transparent: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, hasShadow: false, focusable: false });
          bar.setAlwaysOnTop(true, "screen-saver");
          bar.on("moved", () => { const b = bar.getBounds(); moved = { x: b.x + b.width / 2, y: b.y + b.height }; });
          bar.webContents.on("render-process-gone", () => bar.destroy());
          bar.loadURL(url("bar"));
        }
        // The bar takes the keyboard only while text is reviewed, so the program behind it keeps its cursor.
        bar.setFocusable(!!focus);
        bar.setBounds(place(width, height));
        focus ? (bar.show(), bar.focus()) : bar.showInactive();
        bar.setAlwaysOnTop(true, "screen-saver");
      },
      rest() { if (bar && !bar.isDestroyed()) { bar.setFocusable(false); bar.blur(); } },
      hide() { if (bar && !bar.isDestroyed()) bar.destroy(); bar = null; },
    },
    close() { codec?.w.destroy(); codec = null; if (bar && !bar.isDestroyed()) bar.destroy(); bar = null; keys?.kill(); keys = null; globalShortcut.unregisterAll(); },
  };
}
module.exports = { createVoice };
