// Path-safety helpers. All filesystem access in the main process goes through
// these so the renderer can never read or write outside approved folders.

import fs from "node:fs/promises";
import path from "node:path";

export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}

/** True if `child` is `parent` or lies inside it (case-insensitive on Windows via path.relative). */
export function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** Validate that `directory` is an absolute path to an existing folder; returns its real path. */
export async function validateDirectory(directory, label = "folder") {
  if (typeof directory !== "string" || directory.includes("\0") || !path.isAbsolute(directory)) {
    throw new AppError("INVALID_PATH", `Invalid ${label} path.`);
  }
  let real;
  try {
    real = await fs.realpath(path.resolve(directory));
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) throw new AppError("NOT_A_FOLDER", `The selected ${label} is not a folder.`);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("FOLDER_UNAVAILABLE", `The ${label} is not accessible: ${error.message}`);
  }
  return real;
}

/**
 * Check an input/output pair: they must not be the same, and the output must
 * not be inside the input (copies would then be re-scanned and could shadow
 * the originals).
 */
export function assertSeparateFolders(input, output) {
  if (input && output) {
    if (input === output) throw new AppError("FOLDERS_OVERLAP", "The input and output folders must be different.");
    if (isInside(input, output)) {
      throw new AppError("FOLDERS_OVERLAP", "Choose an output folder outside the input folder.");
    }
  }
}

/**
 * Resolve a renderer-supplied RELATIVE path against an approved root. Rejects
 * absolute paths, drive letters, "..", NUL bytes and symlink escapes.
 * @returns {Promise<string>} the real absolute path of the existing file
 */
export async function resolveExistingInside(root, relativePath) {
  if (typeof relativePath !== "string" || !relativePath || relativePath.includes("\0")) {
    throw new AppError("INVALID_PATH", "Invalid file path.");
  }
  if (path.isAbsolute(relativePath) || /^[A-Za-z]:/.test(relativePath)) {
    throw new AppError("PATH_OUTSIDE", "The file path must be relative to the selected input folder.");
  }
  const joined = path.resolve(root, relativePath);
  if (!isInside(root, joined) || joined === root) {
    throw new AppError("PATH_OUTSIDE", "The file is outside the selected input folder.");
  }
  let real;
  try {
    real = await fs.realpath(joined);
  } catch (error) {
    throw new AppError(error.code === "ENOENT" ? "NOT_FOUND" : "READ_FAILED", error.code === "ENOENT" ? "The PDF no longer exists at that location." : `The PDF cannot be accessed: ${error.message}`);
  }
  if (!isInside(root, real)) {
    throw new AppError("PATH_OUTSIDE", "The file resolves (via a link) to a location outside the input folder.");
  }
  return real;
}

const RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/** Make a string safe as a single Windows/macOS/Linux file name (without extension handling). */
export function sanitizeFileName(name, maxLength = 120) {
  let out = String(name ?? "")
    .normalize("NFKC")
    // eslint-disable-next-line no-control-regex -- Reject control characters in user data.
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!out) out = "_";
  if (RESERVED.test(out.split(".")[0])) out = `_${out}`;
  return out.slice(0, maxLength);
}
