// Tesseract.js service (renderer). One reusable worker, local assets only.
//
//  * Worker, WASM core and eng language data are served from public/ocr, never
//    from a CDN, so OCR works offline in dev and in the packaged app.
//  * workerBlobURL:false - the worker is loaded directly from its URL
//    (blob workers need fetch() on the script, which breaks in some origins).
//  * Every recognise call has a timeout; on timeout the worker is terminated
//    and re-created for the next file so one stuck page cannot hang the batch.

import { createWorker } from "tesseract.js";
import { LIMITS } from "../shared/constants.mjs";
import { PipelineError } from "../shared/pipeline.mjs";
import { assetUrl } from "./assets.js";
import { getOcrCanvas, stopPixelWorker } from "./pdfAdapter.js";

const REQUIRED_ASSETS = [
  ["ocr/worker.min.js", "Tesseract worker script"],
  ["ocr/core/tesseract-core-lstm.wasm.js", "Tesseract WASM core"],
  ["ocr/lang/eng.traineddata.gz", "English language data"],
];

let workerPromise = null;
let assetsChecked = false;
let onProgress = null;

/** Verify the local OCR assets exist; name the exact missing one if not. */
export async function checkOcrAssets() {
  if (assetsChecked) return;
  for (const [relative, label] of REQUIRED_ASSETS) {
    const url = assetUrl(relative);
    const controller = new AbortController();
    try {
      const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
      controller.abort(); // headers are enough; do not download megabytes
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (error?.name === "AbortError") continue;
      throw new PipelineError(
        "OCR_ASSET_MISSING",
        `OCR asset missing: ${label} (public/${relative}, requested as ${url}). Run "npm run assets" (or "npm install") and rebuild.`,
        "ocr",
      );
    }
  }
  assetsChecked = true;
}

function withTimeout(promise, ms, onTimeout) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new PipelineError("OCR_TIMEOUT", `OCR did not finish within ${Math.round(ms / 1000)} seconds.`, "ocr"));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      await checkOcrAssets();
      return createWorker("eng", 1, {
        workerPath: assetUrl("ocr/worker.min.js"),
        corePath: assetUrl("ocr/core").replace(/\/$/, ""),
        langPath: assetUrl("ocr/lang").replace(/\/$/, ""),
        workerBlobURL: false,
        cacheMethod: "none",
        gzip: true,
        logger: (event) => {
          if (event.status === "recognizing text" && onProgress) onProgress(Math.round((event.progress || 0) * 100));
        },
      });
    })();
    workerPromise = withTimeout(workerPromise, 60_000, () => {}).catch((error) => {
      workerPromise = null;
      if (error instanceof PipelineError) throw error;
      throw new PipelineError("OCR_INIT_FAILED", `Tesseract could not start: ${error?.message || String(error)}`, "ocr");
    });
  }
  return workerPromise;
}

/** Terminate the shared worker (also called after a timeout and on app unload). */
export async function shutdownOcr() {
  stopPixelWorker();
  const pending = workerPromise;
  workerPromise = null;
  if (!pending) return;
  try {
    const worker = await pending;
    await worker.terminate();
  } catch {
    /* already gone */
  }
}

function linesFromResult(data) {
  const lines = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const text = String(line.text ?? "").trim();
        if (text) lines.push({ text, confidence: Number.isFinite(line.confidence) ? line.confidence : null });
      }
    }
  }
  if (lines.length === 0) {
    for (const text of String(data.text ?? "").split(/\r?\n/)) if (text.trim()) lines.push({ text: text.trim(), confidence: null });
  }
  return lines;
}

/**
 * OCR one page. `psm` is the Tesseract page-segmentation mode ("6" = uniform
 * block, "4" = single column); two different modes give an independent second
 * reading for cross-checking.
 */
export async function ocrPage(pdf, pageNumber, { psm = "6", onProgress: progress } = {}) {
  const canvas = await getOcrCanvas(pdf, pageNumber);
  const worker = await getWorker();
  onProgress = progress ?? null;
  try {
    await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: "1", user_defined_dpi: "300" });
    const result = await withTimeout(worker.recognize(canvas, {}, { text: true, blocks: true }), LIMITS.ocrTimeoutMs, () => {
      shutdownOcr();
    });
    return { lines: linesFromResult(result.data), confidence: result.data.confidence ?? null, psm };
  } finally {
    onProgress = null;
  }
}

if (typeof window !== "undefined") window.addEventListener("beforeunload", () => shutdownOcr());
