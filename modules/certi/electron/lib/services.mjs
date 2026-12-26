// IPC-independent service layer. main.cjs only wires Electron events to these
// functions, so they can be unit-tested without Electron.

import fs from "node:fs/promises";
import path from "node:path";
import { LIMITS } from "../../shared/constants.mjs";
import { AppError, assertSeparateFolders, isInside, resolveExistingInside, validateDirectory } from "./pathGuard.mjs";

/** Approved folders live only in the main process. */
export function createState() {
  return { input: null, output: null };
}

/** Called after the user picks a folder through the native dialog. */
export async function approveFolder(state, purpose, selectedPath) {
  if (purpose !== "input" && purpose !== "output") throw new AppError("INVALID_ARGUMENT", "Invalid folder selection.");
  const real = await validateDirectory(selectedPath, purpose === "input" ? "input folder" : "output folder");
  const next = { input: state.input, output: state.output };
  next[purpose] = real;
  assertSeparateFolders(next.input, next.output);
  state[purpose] = real;
  return real;
}

export function getState(state) {
  return { input: state.input, output: state.output };
}

/** Recursively list PDFs under the approved input folder. Symlinks are skipped. */
export async function scanPdfs(state) {
  if (!state.input) throw new AppError("NO_INPUT", "Select an input folder first.");
  const root = state.input;
  const files = [];
  const errors = [];

  async function walk(directory) {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      errors.push({ path: directory, message: error.message });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));

    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".pdf") {
        let size = null;
        try {
          size = (await fs.stat(full)).size;
        } catch (error) {
          errors.push({ path: full, message: error.message });
        }
        const relativePath = path.relative(root, full);
        files.push({ id: relativePath, originalName: entry.name, relativePath, sizeBytes: size });
      }
    }
  }

  await walk(root);
  return { files, errors, total: files.length, inputPath: root };
}

/** Read one PDF (by relative path) with full validation. Returns raw bytes. */
export async function readPdf(state, relativePath) {
  if (!state.input) throw new AppError("NO_INPUT", "Select an input folder first.");
  if (path.extname(String(relativePath)).toLowerCase() !== ".pdf") {
    throw new AppError("NOT_PDF", "Only .pdf files are supported.");
  }
  const real = await resolveExistingInside(state.input, relativePath);

  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new AppError("NOT_A_FILE", "The selected PDF is not a file.");
  if (stat.size === 0) throw new AppError("EMPTY", "The PDF file is empty (0 bytes).");
  if (stat.size > LIMITS.maxPdfBytes) throw new AppError("TOO_LARGE", "The PDF exceeds the 100 MB processing limit.");

  let buffer;
  try {
    buffer = await fs.readFile(real);
  } catch (error) {
    throw new AppError("READ_FAILED", `The PDF could not be read: ${error.message}`);
  }

  // Valid PDFs carry "%PDF-" within the first 1 KiB.
  if (!buffer.subarray(0, 1024).includes("%PDF-")) {
    throw new AppError("CORRUPT", "The file does not have a PDF header; it is corrupted or not a PDF.");
  }

  // Copy into a plain Uint8Array: Node Buffers can be views onto a shared pool,
  // which breaks structured-clone transfer across IPC.
  const bytes = new Uint8Array(buffer.length);
  bytes.set(buffer);
  return { bytes, size: stat.size };
}

/** Destination for the Excel report must be an .xlsx outside the input folder. */
export function assertReportDestination(state, destination) {
  if (typeof destination !== "string" || !path.isAbsolute(destination)) {
    throw new AppError("INVALID_PATH", "Invalid report destination.");
  }
  if (path.extname(destination).toLowerCase() !== ".xlsx") {
    throw new AppError("INVALID_PATH", "Choose an .xlsx filename.");
  }
  if (state.input && isInside(state.input, path.resolve(destination))) {
    throw new AppError("PATH_OUTSIDE", "The report must not be saved inside the input folder.");
  }
  return path.resolve(destination);
}

/** Wrap a handler so errors become structured { ok:false, error:{code,message} }. */
export function toEnvelope(fn) {
  return async (...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (error) {
      const known = error instanceof AppError;
      return {
        ok: false,
        error: {
          code: known ? error.code : "INTERNAL",
          message: known ? error.message : `Unexpected error: ${error?.message || String(error)}`,
        },
      };
    }
  };
}

const str = (value, max = 1000) => (typeof value === "string" ? value.slice(0, max) : "");

function cleanField(field) {
  const f = field && typeof field === "object" ? field : {};
  return {
    value: str(f.value, 300),
    source: typeof f.source === "string" ? f.source.slice(0, 20) : null,
    state: typeof f.state === "string" ? f.state.slice(0, 20) : "missing",
    warnings: Array.isArray(f.warnings) ? f.warnings.slice(0, 10).map((w) => str(w, 400)) : [],
    confidence: Number.isFinite(f.confidence) ? f.confidence : null,
    passes: Number.isFinite(f.passes) ? f.passes : 1,
  };
}

/**
 * Whitelist-copy records received over IPC. The renderer is not trusted: only
 * known keys, bounded sizes, correct types. Statuses are re-derived in main.
 */
export function sanitizeRecords(records) {
  if (!Array.isArray(records)) throw new AppError("INVALID_ARGUMENT", "Invalid record list.");
  if (records.length > 100_000) throw new AppError("INVALID_ARGUMENT", "Too many records.");
  return records.map((r, index) => {
    if (!r || typeof r !== "object") throw new AppError("INVALID_ARGUMENT", `Invalid record at position ${index + 1}.`);
    const id = str(r.id, 1000);
    if (!id) throw new AppError("INVALID_ARGUMENT", `Record ${index + 1} has no id.`);
    const f = r.fields && typeof r.fields === "object" ? r.fields : {};
    return {
      id,
      originalName: str(r.originalName, 500),
      relativePath: str(r.relativePath, 1000),
      processed: Boolean(r.processed),
      reviewed: Boolean(r.reviewed),
      textMethod: typeof r.textMethod === "string" ? r.textMethod.slice(0, 20) : null,
      ocrConfidence: Number.isFinite(r.ocrConfidence) ? r.ocrConfidence : null,
      error: r.error && typeof r.error === "object" ? { code: str(r.error.code, 40), message: str(r.error.message, 1000), stage: str(r.error.stage, 40) } : null,
      pipeline: {
        readable: Boolean(r.pipeline?.readable),
        textExtracted: Boolean(r.pipeline?.textExtracted),
        fieldsExtracted: Boolean(r.pipeline?.fieldsExtracted),
      },
      fields: { studentName: cleanField(f.studentName), registerNumber: cleanField(f.registerNumber), courseName: cleanField(f.courseName) },
    };
  });
}
