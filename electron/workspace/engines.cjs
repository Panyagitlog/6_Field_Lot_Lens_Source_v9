"use strict";
// Lazy adapters for bundled engines (qpdf, 7-Zip, oxipng, PDF.js, Tesseract, libvips) and optional installed
// programs (LibreOffice, FFmpeg). Heavy modules load on first use only.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const root = path.join(__dirname, "..", "..");
const once = (fn) => {
  let p;
  return () => (p ??= Promise.resolve(fn()).catch((e) => ((p = null), Promise.reject(e))));
};
// Worker threads cannot start from inside app.asar, so these files are unpacked next to it.
const unpacked = (p) => p.replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");
const pkg = (p) => path.join(root, "node_modules", p);
const fail = (message, code) => Object.assign(new Error(message), { code });

const qpdfBinary = once(() => WebAssembly.compile(fs.readFileSync(pkg("@neslinesli93/qpdf-wasm/dist/qpdf.wasm"))));
/** Run qpdf on in-memory files. Returns the output, or null for --check style commands. */
async function qpdf(files, args, output = "out.pdf") {
  const wasm = await qpdfBinary();
  const factory = require("@neslinesli93/qpdf-wasm");
  const raw = [];
  const m = await (factory.default || factory)({
    noInitialRun: true,
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(wasm, imports).then((i) => done(i, wasm));
      return {};
    },
    print() {},
    // This build writes to the terminal device directly, so messages are captured there.
    preRun: [(x) => x.FS.init(null, () => {}, (c) => c && (raw.push(c)))],
  });
  for (const [name, bytes] of Object.entries(files)) m.FS.writeFile("/" + name, bytes);
  const exit = process.exitCode;
  let code;
  try {
    code = m.callMain(args.map((a) => a.replace(/^@/, "/")));
  } catch (e) {
    code = e?.status ?? 2;
  }
  process.exitCode = exit;
  const text = Buffer.from(raw).toString("utf8").trim(),
    errors = text ? text.split("\n") : [];
  // 0 = success, 3 = success with warnings.
  if (code !== 0 && code !== 3) {
    if (/invalid password/i.test(text)) throw fail("The password is not correct.", "PASSWORD");
    throw fail("The PDF structure could not be processed: " + (text.split("\n").at(-1) || "unknown error").replace(/^.*?\/\w+\.pdf:?\s*/, ""), "PDF_INVALID");
  }
  let bytes = null;
  if (output)
    try {
      bytes = Buffer.from(m.FS.readFile("/" + output));
    } catch {
      bytes = null;
    }
  return { bytes, code, warnings: errors };
}
const pdfjs = once(async () => {
  const canvas = require("@napi-rs/canvas");
  for (const k of ["DOMMatrix", "ImageData", "Path2D"]) globalThis[k] ??= canvas[k];
  const lib = await import(pathToFileURL(pkg("pdfjs-dist/legacy/build/pdf.mjs")).href);
  lib.GlobalWorkerOptions.workerSrc = pathToFileURL(pkg("pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
  return lib;
});
const asset = (name) => {
  for (const base of ["dist", "public"]) {
    const p = path.join(root, base, name);
    if (fs.existsSync(p)) return p;
  }
  throw fail("Required resource missing: " + name, "DEPENDENCY_MISSING");
};
async function openPdf(bytes, password) {
  const lib = await pdfjs();
  try {
    return await lib.getDocument({
      data: new Uint8Array(bytes),
      password,
      isEvalSupported: false,
      useWorkerFetch: false,
      useSystemFonts: false,
      verbosity: 0,
      standardFontDataUrl: asset("pdfjs/standard_fonts") + path.sep,
      cMapUrl: asset("pdfjs/cmaps") + path.sep,
      cMapPacked: true,
    }).promise;
  } catch (e) {
    if (e?.name === "PasswordException") throw fail("This PDF is password-protected. Unlock it first.", "PASSWORD");
    throw fail("The PDF is damaged or not a valid PDF.", "PDF_INVALID");
  }
}
async function renderPage(doc, n, { scale, width, annotations = true } = {}) {
  const lib = await pdfjs(),
    { createCanvas } = require("@napi-rs/canvas");
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  let s = scale || (width ? width / base.width : 1);
  s = Math.min(s, Math.sqrt(40e6 / (base.width * base.height)));
  const viewport = page.getViewport({ scale: s });
  const c = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport, annotationMode: annotations ? lib.AnnotationMode.ENABLE : lib.AnnotationMode.DISABLE }).promise;
  page.cleanup();
  return { canvas: c, ctx, viewport, scale: s, width: base.width, height: base.height, page };
}
/** Text lines with 3+ spaces for wide gaps, in reading order. */
async function pageLines(page) {
  const { items } = await page.getTextContent();
  const vp = page.getViewport({ scale: 1 });
  const parts = items
    .filter((i) => i.str?.trim())
    .map((i) => {
      const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
      return { x, y, w: i.width, h: i.height || Math.hypot(i.transform[2], i.transform[3]) || 10, str: i.str };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const p of parts) {
    const l = lines.at(-1);
    if (l && Math.abs(l.y - p.y) < Math.max(3, p.h * 0.45)) l.items.push(p);
    else lines.push({ y: p.y, items: [p] });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    let end = null;
    l.text = "";
    for (const i of l.items) {
      if (end !== null) {
        const gap = i.x - end;
        l.text += gap > i.h * 1.6 ? "   " : gap > i.h * 0.12 && !/\s$/.test(l.text) ? " " : "";
      }
      l.text += i.str;
      end = i.x + i.w;
    }
  }
  return lines;
}
async function pdfText(bytes, { pages = Infinity, password } = {}) {
  const doc = await openPdf(bytes, password);
  try {
    const out = [];
    for (let n = 1; n <= Math.min(doc.numPages, pages); n++) out.push((await pageLines(await doc.getPage(n))).map((l) => l.text).join("\n"));
    return { pages: out, count: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
const oxiModule = once(async () => {
  const dir = pkg("@jsquash/oxipng/codec/pkg/");
  const m = await import(pathToFileURL(dir + "squoosh_oxipng.js").href);
  await m.default(await WebAssembly.compile(fs.readFileSync(dir + "squoosh_oxipng_bg.wasm")));
  return m;
});
const oxipng = async (bytes, level = 3) => Buffer.from((await oxiModule()).optimise(new Uint8Array(bytes), level, false, false));

/** 7-Zip in WebAssembly. dirs maps a virtual name to a real folder. */
async function sevenZip(args, dirs, stdin) {
  const out = [];
  const m = await require("7z-wasm")({
    wasmBinary: fs.readFileSync(pkg("7z-wasm/7zz.wasm")),
    print: (s) => out.push(s),
    printErr: (s) => out.push(s),
    ...(stdin ? { stdin } : {}),
  });
  for (const [name, dir] of Object.entries(dirs)) {
    m.FS.mkdir("/" + name);
    m.FS.mount(m.NODEFS, { root: dir }, "/" + name);
  }
  const exit = process.exitCode;
  let code;
  try {
    code = m.callMain(args);
  } catch (e) {
    code = e?.status ?? 2;
  }
  process.exitCode = exit;
  if (code) {
    const text = out.join("\n");
    if (/wrong password|encrypted/i.test(text)) throw fail("This archive is password-protected.", "PASSWORD");
    throw fail("The archive could not be processed. It may be damaged.", "ARCHIVE_INVALID");
  }
  return out;
}
const LANGS = ["eng", "hin", "mar"];
const ocrWorkers = new Map();
async function ocr(langs) {
  const list = (Array.isArray(langs) ? langs : String(langs || "eng").split("+")).filter((l) => LANGS.includes(l));
  const k = list.join("+") || "eng";
  if (!ocrWorkers.has(k)) {
    const { createWorker } = require("tesseract.js");
    for (const l of k.split("+")) asset("ocr/lang/" + l + ".traineddata.gz"); // Fails clearly instead of waiting for a download.
    // A failed start is only reported through errorHandler; without this the caller would wait forever.
    ocrWorkers.set(k, new Promise((resolve, reject) => {
      const failed = () => (ocrWorkers.delete(k), reject(fail("Text recognition could not start.", "ENGINE_FAILED")));
      createWorker(k, 1, { workerPath: unpacked(path.join(__dirname, "ocr-worker.cjs")), langPath: unpacked(asset("ocr/lang")), cacheMethod: "none", gzip: true, errorHandler: failed }).then(resolve, failed);
    }));
  }
  return ocrWorkers.get(k);
}
async function closeOcr() {
  for (const w of ocrWorkers.values()) await (await w.catch(() => null))?.terminate();
  ocrWorkers.clear();
}
function find(name, candidates) {
  const exe = process.platform === "win32" ? name + ".exe" : name;
  const dirs = (process.env.PATH || process.env.Path || "").split(path.delimiter);
  for (const p of [...candidates, ...dirs.filter(path.isAbsolute).map((d) => path.join(d, exe))]) if (p && fs.existsSync(p)) return p;
  return null;
}
const pf = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")].filter(Boolean);
const programs = {
  soffice: () => find("soffice", pf.map((d) => path.join(d, "LibreOffice", "program", "soffice.exe"))),
  ffmpeg: () => find("ffmpeg", pf.map((d) => path.join(d, "ffmpeg", "bin", "ffmpeg.exe"))),
  ffprobe: () => find("ffprobe", pf.map((d) => path.join(d, "ffmpeg", "bin", "ffprobe.exe"))),
  // Ghostscript installs into a folder per version (C:\Program Files\gs\gs10.08.0\bin); the newest is used.
  gs: () => process.platform === "win32" ? find("gswin64c", pf.flatMap((d) => { try { return fs.readdirSync(path.join(d, "gs")).sort().reverse().map((v) => path.join(d, "gs", v, "bin", "gswin64c.exe")); } catch { return []; } })) : find("gs", []),
};
const running = new Set();
/** Start one known program with an argument list. No shell is involved. */
function exec(name, args, { cwd, timeout = 600000, onLine } = {}) {
  const file = programs[name]?.();
  if (!file)
    throw fail({ soffice: "Install LibreOffice to convert Office files.", ffmpeg: "Install FFmpeg to process audio and video.", gs: "Install Ghostscript to make embedded fonts smaller." }[name] || name + " is not installed.", "DEPENDENCY_MISSING");
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], shell: false });
    running.add(p);
    let out = "",
      err = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), timeout);
    p.stdout.on("data", (d) => (out = (out + d).slice(-2e6)));
    p.stderr.on("data", (d) => {
      err = (err + d).slice(-20000);
      onLine?.(String(d));
    });
    p.on("error", reject);
    p.on("close", (code) => {
      clearTimeout(timer);
      running.delete(p);
      code === 0 ? resolve(out) : reject(fail(name + " could not process this file.", "ENGINE_FAILED"));
    });
  });
}
// Microsoft Office on Windows converts when LibreOffice is not installed. Each program is found by its own file.
const officeDirs = ["Microsoft Office/root/Office16", "Microsoft Office/Office16", "Microsoft Office/root/Office15", "Microsoft Office/Office15"];
const msApp = (exe) => process.platform === "win32" && pf.some((d) => officeDirs.some((o) => fs.existsSync(path.join(d, o, exe))));
const MS = {
  word: { exe: "WINWORD.EXE", name: "Microsoft Word", ext: ["doc", "docx", "docm", "dot", "dotx", "odt", "rtf", "txt", "pdf"] },
  // Excel is not used: its PDF export stops when the default printer is offline. Spreadsheets are drawn by pdfops.cjs.
  powerpoint: { exe: "POWERPNT.EXE", name: "Microsoft PowerPoint", ext: ["ppt", "pptx", "pptm", "odp"] },
};
// Paths travel in environment variables, so no file name is ever part of the command.
const MS_SCRIPT = {
  // Opening a PDF shows "Word will now convert your PDF" even when hidden, and waits for ever. Word's own setting
  // DisableConvertPdfWarning skips it; it is switched on for this conversion only and restored afterwards.
  word: "$k='HKCU:\\Software\\Microsoft\\Office\\16.0\\Word\\Options';$o=$null;if($env:LOT_IN -match '\\.pdf$'){$o=(Get-ItemProperty $k -Name DisableConvertPdfWarning -ErrorAction SilentlyContinue).DisableConvertPdfWarning;New-Item $k -Force -ErrorAction SilentlyContinue|Out-Null;New-ItemProperty $k -Name DisableConvertPdfWarning -Value 1 -PropertyType DWord -Force|Out-Null};$w=New-Object -ComObject Word.Application;$w.Visible=$false;$w.DisplayAlerts=0;$w.AutomationSecurity=3;try{$d=$w.Documents.Open($env:LOT_IN,$false,$true,$false);if($env:LOT_TO -eq 'pdf'){$d.ExportAsFixedFormat($env:LOT_OUT,17)}else{$d.SaveAs2($env:LOT_OUT,16)}}finally{if($d){$d.Close(0)};$w.Quit();if($env:LOT_IN -match '\\.pdf$'){if($null -eq $o){Remove-ItemProperty $k -Name DisableConvertPdfWarning -ErrorAction SilentlyContinue}else{Set-ItemProperty $k -Name DisableConvertPdfWarning -Value $o}}}",
  powerpoint: "$p=New-Object -ComObject PowerPoint.Application;$p.AutomationSecurity=3;try{$s=$p.Presentations.Open($env:LOT_IN,-1,0,0);$s.SaveAs($env:LOT_OUT,32)}finally{if($s){$s.Close()};$p.Quit()}",
};
const msFor = (file, to) => { const ext = path.extname(file).slice(1).toLowerCase(); const k = Object.keys(MS).find((n) => MS[n].ext.includes(ext) && (to === "pdf" ? ext !== "pdf" : n === "word" && ext === "pdf")); return k && msApp(MS[k].exe) ? k : null; };
function msConvert(app, file, out, to) {
  return new Promise((resolve, reject) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "$ErrorActionPreference='Stop';" + MS_SCRIPT[app]], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], shell: false, env: { ...process.env, LOT_IN: file, LOT_OUT: out, LOT_TO: to } });
    running.add(p);
    let err = "";
    // A stuck conversion: end it, and the hidden Office copy it started. Copies the employee opened are never touched,
    // because only automation copies (-Embedding) started after this conversion began are closed.
    const since = new Date(Date.now() - 2000).toISOString();
    const timer = setTimeout(() => {
      p.kill("SIGKILL");
      spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='" + MS[app].exe + "'\" | Where-Object { $_.CommandLine -match '-Embedding' -and $_.CreationDate -ge [datetime]$env:LOT_SINCE } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"], { windowsHide: true, stdio: "ignore", shell: false, env: { ...process.env, LOT_SINCE: since } }).on("error", () => {});
    }, 120000);
    p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    p.on("error", reject);
    p.on("close", (code) => { clearTimeout(timer); running.delete(p); code === 0 && fs.existsSync(out) ? resolve() : reject(fail(MS[app].name + " could not convert this file." + (/password/i.test(err) ? " It is password protected." : ""), "ENGINE_FAILED")); });
  });
}
async function officeConvert(file, to, outDir, { filter } = {}) {
  const ms = !programs.soffice() && msFor(file, to);
  if (ms) {
    const work = await fsp.mkdtemp(path.join(outDir, "ms-"));
    try {
      const out = path.join(work, "result." + to);
      await msConvert(ms, path.resolve(file), out, to);
      return Object.assign(await fsp.readFile(out), { by: MS[ms].name });
    } finally {
      await fsp.rm(work, { recursive: true, force: true });
    }
  }
  const profile = await fsp.mkdtemp(path.join(outDir, "lo-"));
  const work = await fsp.mkdtemp(path.join(outDir, "conv-"));
  try {
    await exec("soffice", ["-env:UserInstallation=" + pathToFileURL(profile).href, "--headless", "--norestore", "--nolockcheck", ...(filter ? ["--infilter=" + filter] : []), "--convert-to", to, "--outdir", work, file], { timeout: 180000 });
    const made = (await fsp.readdir(work))[0];
    if (!made) throw fail("LibreOffice could not convert this file.", "ENGINE_FAILED");
    return Object.assign(await fsp.readFile(path.join(work, made)), { by: "LibreOffice" });
  } finally {
    await fsp.rm(profile, { recursive: true, force: true });
    await fsp.rm(work, { recursive: true, force: true });
  }
}
// "soffice" means: Office files can be converted, by LibreOffice or by Microsoft Office.
const capabilities = () => { const lo = !!programs.soffice(), word = msApp(MS.word.exe); return { soffice: lo || word, libreoffice: lo, msoffice: word, ffmpeg: !!programs.ffmpeg() && !!programs.ffprobe() }; };
const killAll = () => running.forEach((p) => p.kill("SIGKILL"));
module.exports = { qpdf, openPdf, renderPage, pageLines, pdfText, oxipng, sevenZip, ocr, closeOcr, exec, officeConvert, capabilities, killAll, asset, LANGS, fail };
