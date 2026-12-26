// Verify packaged runtime files, independent of any node_modules in the source checkout.
const path = require("node:path");
const { listPackage, extractFile } = require("@electron/asar");
module.exports = async function checkRuntime({ appOutDir, electronPlatformName }) {
  const file = path.join(appOutDir, "resources", "app.asar");
  const files = listPackage(file).map((f) =>
    f.split(path.sep).join("/").replace(/^\//, ""),
  );
  const found = new Set(files);
  const required = [
    "out/main/index.cjs",
    "out/preload/index.cjs",
    "electron/main.cjs",
    "electron/ojt/batch-ocr.cjs",
    "electron/services/excel-output.cjs",
    "electron/services/sheet-job.cjs",
    "electron/payroll/stream-xml.cjs",
    "electron/payroll/stream-write.cjs",
    "src/features/accelerate/image.wasm.js",
    "src/features/accelerate/sheet.wasm.js",
    "src/features/accelerate/runtime.js",
    "src/features/accelerate/table.js",
    "src/features/accelerate/sheet.js",
    "src/features/accelerate/image.js",
    "node_modules/saxes/package.json",
    "node_modules/node-llama-cpp/dist/index.js",
    "electron/payroll/worker.cjs",
    "electron/payroll/print.png",
    "electron/payroll/NotoSansDevanagari-Regular.ttf",
    "dist/index.html",
    "dist/brand/dmcfs-mark.png",
    "dist/bulk-mail/index.html",
    "dist/certiscan.html",
    "dist/ojt/index.html",
    "electron/ojt/resources/template.pdf",
    "electron/modules/resources/template.docx",
    "electron/modules/resources/WILP Experience Letters.xlsx",
    "node_modules/pdfkit/js/data/Helvetica.afm",
    "node_modules/archiver-utils/index.js",
    "node_modules/call-bind-apply-helpers/index.js",
    "node_modules/side-channel-map/index.js",
    "node_modules/exceljs/package.json",
    "node_modules/exceljs/lib/stream/xlsx/workbook-reader.js",
    "node_modules/exceljs/lib/stream/xlsx/workbook-writer.js",
    "node_modules/exceljs/lib/xlsx/xform/sheet/worksheet-xform.js",
    "node_modules/@fast-csv/parse/package.json",
    "node_modules/xlsx/package.json",
    "node_modules/yauzl/package.json",
    "electron/workspace/service.cjs",
    "electron/workspace/child.cjs",
    "electron/workspace/ocr-worker.cjs",
    "out/exam-tracker/index.html",
    "modules/exam-tracker/electron/main.cjs",
    "modules/exam-tracker/electron/preload.cjs",
    "modules/exam-tracker/core/db.cjs",
    "modules/exam-tracker/core/lang/eng-fast.traineddata",
    "modules/exam-tracker/core/lang/eng-best.traineddata.gz",
    "node_modules/jszip/package.json",
    "electron/workspace/engines.cjs",
    "electron/workspace/data-worker.cjs",
    "node_modules/@duckdb/node-api/package.json",
    "node_modules/@duckdb/node-bindings/package.json",
    "node_modules/@xmldom/xmldom/package.json",
    "dist/art/data.png",
    "electron/workspace/vox-worker.cjs",
    "electron/workspace/vox-data/silero_vad.onnx",
    "node_modules/sherpa-onnx-node/package.json",
    "node_modules/koffi/package.json",
    "node_modules/koffi/src/koffi/index.cjs",
    "node_modules/cmu-pronouncing-dictionary/package.json",
    "node_modules/tar-stream/package.json",
    "node_modules/unbzip2-stream/package.json",
    "dist/vox.html",
    "dist/vox-mic.js",
    "dist/art/vox.png",
    "dist/art/desk-floor.png",
    "dist/art/studio.png",
    "dist/fonts/display.woff2",
    "node_modules/pdfjs-dist/legacy/build/pdf.mjs",
    "node_modules/@napi-rs/canvas/package.json",
    "node_modules/tesseract.js/package.json",
    "node_modules/sharp/package.json",
    "node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm",
    "node_modules/7z-wasm/7zz.wasm",
    "node_modules/@signpdf/signpdf/package.json",
  ];
  const natives = files.filter((f) => f.endsWith(".node"));
  for (const name of ["canvas", "sharp", "sherpa-onnx", "koffi", "duckdb"])
    if (!natives.some((f) => f.replace(/\\/g, "/").includes("/" + name))) throw Error("The native engine for " + name + " is missing for this platform.");
  // A package that holds only another system's libraries would start, and then fail when a tool is opened.
  const linux = electronPlatformName === "linux";
  for (const name of linux
    ? ["sharp-linux-x64", "canvas-linux-x64-gnu", "sherpa-onnx-linux-x64", "koffi-linux-x64", "node-bindings-linux-x64", "@node-llama-cpp/linux-x64"]
    : ["sharp-win32-x64", "canvas-win32-x64-msvc", "sherpa-onnx-win-x64", "koffi-win32-x64", "node-bindings-win32-x64", "@node-llama-cpp/win-x64"])
    if (!natives.some((f) => f.includes(name + "/"))) throw Error("The native engine " + name + " is missing from this package.");
  for (const f of required)
    if (!found.has(f))
      throw Error("Required application file missing from ASAR: " + f);
  const extra = files.find((f) => !["build", "dist", "electron", "modules", "node_modules", "out", "package.json", "src"].includes(f.split("/")[0]));
  if (extra) throw Error("This project file does not belong in the package: " + extra);
  if (
    files.some((p) =>
      /(^|\/)(\.env(?:\..*)?|[^/]*\.(pem|pfx|key|sqlite))$/i.test(p),
    )
  )
    throw Error("Do not package credentials or local data.");
  const cfg = JSON.parse(
    extractFile(file, "dist/supabase-origin.json").toString(),
  );
  if (
    !cfg.origin?.startsWith("https://") ||
    !cfg.anonKey ||
    /^sb_secret_/.test(cfg.anonKey)
  )
    throw Error("Verify the application's public Supabase configuration.");
  if (
    cfg.anonKey.split(".").length === 3 &&
    JSON.parse(Buffer.from(cfg.anonKey.split(".")[1], "base64url")).role !==
      "anon"
  )
    throw Error("Use the public client key.");
  console.log(
    "Verified archive resources, dependencies and public client configuration.",
  );
};
