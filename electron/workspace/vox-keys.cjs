"use strict";
// Puts text into the window that the employee was using. It runs in its own process, because it calls Windows directly.
// It pastes only if Windows says that the field is not a password field and that the program has no administrator rights.
const koffi = require("koffi");
const user = koffi.load("user32.dll"), kernel = koffi.load("kernel32.dll"), adv = koffi.load("advapi32.dll"), ole = koffi.load("ole32.dll");
koffi.struct("VOX_RECT", { left: "int", top: "int", right: "int", bottom: "int" });
koffi.struct("VOX_GUI", { cbSize: "uint32", flags: "uint32", active: "intptr", focus: "intptr", capture: "intptr", menu: "intptr", move: "intptr", caret: "intptr", rect: "VOX_RECT" });
koffi.struct("VOX_KEY", { vk: "uint16", scan: "uint16", flags: "uint32", time: "uint32", extra: "uintptr" });
koffi.struct("VOX_INPUT", { type: "uint32", ki: "VOX_KEY", pad: koffi.array("uint8", process.arch === "ia32" ? 8 : 8) });
const f = {
  foreground: user.func("intptr __stdcall GetForegroundWindow()"), setForeground: user.func("bool __stdcall SetForegroundWindow(intptr w)"), thread: user.func("uint32 __stdcall GetWindowThreadProcessId(intptr w, _Out_ uint32 *pid)"),
  gui: user.func("bool __stdcall GetGUIThreadInfo(uint32 t, _Inout_ VOX_GUI *g)"), cls: user.func("int __stdcall GetClassNameW(intptr w, _Out_ uint16 *s, int n)"), style: user.func("int32 __stdcall GetWindowLongW(intptr w, int i)"),
  send: user.func("uint32 __stdcall SendInput(uint32 n, VOX_INPUT *i, int size)"), key: user.func("int16 __stdcall GetAsyncKeyState(int vk)"), alive: user.func("bool __stdcall IsWindow(intptr w)"),
  open: kernel.func("intptr __stdcall OpenProcess(uint32 a, bool i, uint32 pid)"), close: kernel.func("bool __stdcall CloseHandle(intptr h)"), me: kernel.func("intptr __stdcall GetCurrentProcess()"),
  token: adv.func("bool __stdcall OpenProcessToken(intptr p, uint32 a, _Out_ intptr *t)"), info: adv.func("bool __stdcall GetTokenInformation(intptr t, int c, _Out_ uint32 *v, uint32 n, _Out_ uint32 *r)"),
  init: ole.func("int32 __stdcall CoInitializeEx(void *r, uint32 f)"), create: ole.func("int32 __stdcall CoCreateInstance(uint8 *c, void *o, uint32 x, uint8 *i, _Out_ void **p)"),
};
const guid = (s) => { const h = s.replace(/-/g, ""), b = Buffer.from(h, "hex"); return Buffer.concat([b.subarray(0, 4).reverse(), b.subarray(4, 6).reverse(), b.subarray(6, 8).reverse(), b.subarray(8)]); };
const Get = koffi.proto("int32 __stdcall VoxGet(void *self, _Out_ void **out)"), Flag = koffi.proto("int32 __stdcall VoxFlag(void *self, _Out_ int *out)"), Release = koffi.proto("uint32 __stdcall VoxRelease(void *self)");
const method = (o, n, type) => koffi.decode(koffi.decode(koffi.decode(o, "void *"), n * koffi.sizeof("void *"), "void *"), type);
let automation;
/** Asks Windows UI Automation about the field with the cursor. Returns true, false or null if it is not known. */
function password() {
  try {
    if (!automation) {
      f.init(null, 0);
      const p = [null];
      if (f.create(guid("ff48dba4-60ef-4201-aa87-54103eef594e"), null, 1, guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), p) < 0 || !p[0]) return null;
      automation = p[0];
    }
    const e = [null], v = [0];
    if (method(automation, 8, Get)(automation, e) < 0 || !e[0]) return null;
    try { return method(e[0], 35, Flag)(e[0], v) < 0 ? null : v[0] !== 0; } finally { method(e[0], 2, Release)(e[0]); }
  } catch { return null; }
}
function elevated(h) { const t = [0], v = [0], n = [0]; if (!f.token(h, 8, t)) return null; try { return f.info(t[0], 20, v, 4, n) ? v[0] !== 0 : null; } finally { f.close(t[0]); } }
const pidOf = (w) => { const p = [0], t = f.thread(w, p); return { pid: p[0], thread: t }; };
const name = (w) => { const b = new Uint16Array(256), n = f.cls(w, b, 256); return String.fromCharCode(...b.subarray(0, n)); };
/** An empty answer means that pasting is allowed. */
function refuse(w) {
  if (!w || !f.alive(w)) return "The window was closed.";
  const { pid, thread } = pidOf(w), h = f.open(0x1000, false, pid), up = h ? elevated(h) : null;
  if (h) f.close(h);
  if (up === null) return "Windows protects this program.";
  if (up && !elevated(f.me())) return "This program runs with administrator rights.";
  const g = { cbSize: koffi.sizeof("VOX_GUI"), flags: 0, active: 0, focus: 0, capture: 0, menu: 0, move: 0, caret: 0, rect: { left: 0, top: 0, right: 0, bottom: 0 } };
  if (f.gui(thread, g) && g.focus && /edit/i.test(name(g.focus)) && f.style(g.focus, -16) & 0x20) return "This is a password field.";
  const p = password();
  return p ? "This is a password field." : p === null ? "Windows did not tell what kind of field this is." : "";
}
const press = (list) => { const i = list.map(([vk, up]) => ({ type: 1, ki: { vk, scan: 0, flags: up ? 2 : 0, time: 0, extra: 0 }, pad: Array(8).fill(0) })); return f.send(i.length, i, koffi.sizeof("VOX_INPUT")) === i.length; };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Ctrl and one letter. Keys that are still held from the shortcut are released first. */
async function shortcut(letter) {
  for (let i = 0; i < 40 && [0x10, 0x11, 0x12, 0x5b, 0x5c].some((k) => f.key(k) & 0x8000); i++) await wait(25);
  return press([[0x11], [letter], [letter, true], [0x11, true]]);
}
async function front(w) { for (let i = 0; i < 12; i++) { if (f.foreground() === w) return true; if (i === 2) f.setForeground(w); await wait(40); } return false; }
let held;
const actions = {
  target: () => { const w = f.foreground(); return w ? { window: w, pid: pidOf(w).pid } : null; },
  check: async ({ window: w }) => ((await front(w)) ? refuse(w) : "The window could not be opened again."),
  paste: async ({ window: w }) => (f.foreground() === w && !refuse(w) ? shortcut(0x56) : false),
  undo: async ({ window: w }) => ((await front(w)) && !refuse(w) ? shortcut(0x5a) : false),
  /** Reports when the key of the shortcut is released. Only this one key is asked, and only while a recording runs. */
  held: ({ vk }) => { clearInterval(held); if (vk) held = setInterval(() => { if (!(f.key(vk) & 0x8000)) { clearInterval(held); process.send({ released: true }); } }, 40); return true; },
};
process.on("message", async (m) => { try { process.send({ call: m.call, result: await actions[m.do](m) }); } catch (e) { process.send({ call: m.call, error: String(e.message) }); } });
process.on("disconnect", () => process.exit(0));
