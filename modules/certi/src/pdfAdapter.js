import { imageProcessor } from "../../../src/features/accelerate/pixels.js";
let pixelsWorker;
export function stopPixelWorker() {
  pixelsWorker?.stop();
  pixelsWorker = undefined;
}
// PDF.js adapter (renderer). Opens PDFs, extracts position-aware text lines,
// detects scanned pages and renders pages to a pre-processed canvas for OCR.

import { getDocument, GlobalWorkerOptions, OPS } from "pdfjs-dist";
import { analyzeOperatorList } from "../shared/pdfAnalysis.mjs";
import { binarizeRgba, safeCrop } from "../shared/imageOps.mjs";
import { buildLinesFromItems } from "../shared/text.mjs";
import { assetUrl } from "./assets.js";

import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
GlobalWorkerOptions.workerSrc = workerUrl;

export async function openPdf(bytes) {
  const task = getDocument({
    data: bytes,
    cMapUrl: assetUrl("pdfjs/cmaps/"),
    cMapPacked: true,
    standardFontDataUrl: assetUrl("pdfjs/standard_fonts/"),
    wasmUrl: assetUrl("pdfjs/wasm/"),
    iccUrl: assetUrl("pdfjs/iccs/"),
    isEvalSupported: false, // strict CSP: no eval
    useSystemFonts: false,
  });
  return task.promise;
}

export async function closePdf(pdf) {
  releaseRender(pdf);
  // PDF.js >= 4: the document proxy has no destroy(); the loading task owns the worker/resources.
  await pdf.destroy();
}

/** Position-aware text lines for one page (+ scan detection for page 1). */
export async function getPageLines(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const lines = buildLinesFromItems(content.items).map((l) => ({ text: l.text, confidence: null }));
  let analysis = null;
  if (pageNumber === 1) analysis = analyzeOperatorList(await page.getOperatorList(), OPS, page.view);
  page.cleanup();
  return { lines, scanned: Boolean(analysis?.scanned), analysis };
}

const TARGET_WIDTH_PX = 2400;
const renders = new WeakMap(); // pdf -> { pageNumber, canvas }

function releaseRender(pdf) {
  const cached = renders.get(pdf);
  if (cached) {
    cached.canvas.width = 0;
    cached.canvas.height = 0;
    renders.delete(pdf);
  }
}

/**
 * Render a page, crop the decorative border and binarise it. The result is
 * cached per PDF so a second OCR pass does not re-render.
 */
export async function getOcrCanvas(pdf, pageNumber) {
  const cached = renders.get(pdf);
  if (cached && cached.pageNumber === pageNumber) return cached.canvas;
  releaseRender(pdf);

  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(5, TARGET_WIDTH_PX / base.width, Math.sqrt(12000000/(base.height*base.width)));
  const viewport = page.getViewport({ scale });

  const full = document.createElement("canvas");
  full.width = Math.ceil(viewport.width);
  full.height = Math.ceil(viewport.height);
  const ctx = full.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Could not create the PDF rendering canvas.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, full.width, full.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();

  const pixels = ctx.getImageData(0,0,full.width,full.height);
  const crop = safeCrop(full.width,full.height,(x,y)=>pixels.data[(y*full.width+x)*4+1]);
  const out = document.createElement("canvas");
  out.width = crop.width;
  out.height = crop.height;
  const octx = out.getContext("2d", { alpha: false, willReadFrequently: true });
  pixelsWorker ??= imageProcessor();
  const processed = await pixelsWorker.process(full, {certificate:true}, crop);
  const image = processed?.image ?? (crop.x ? ctx.getImageData(crop.x, crop.y, crop.width, crop.height) : pixels);
  if (!processed) binarizeRgba(image.data);
  octx.putImageData(image, 0, 0);

  full.width = 0;
  full.height = 0;
  renders.set(pdf, { pageNumber, canvas: out });
  return out;
}
