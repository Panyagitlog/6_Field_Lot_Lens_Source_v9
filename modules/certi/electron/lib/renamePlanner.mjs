// Safe "rename" = create renamed COPIES in the output folder. Originals are
// never touched. Planning is pure (dry-run); execution only ever writes new
// files (COPYFILE_EXCL) and verifies each copy.

import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { STATUS } from "../../shared/constants.mjs";
import { deriveBatch } from "../../shared/validation.mjs";
import { isInside, resolveExistingInside, sanitizeFileName } from "./pathGuard.mjs";

export const MAX_WINDOWS_PATH = 259;

const csvCell = (value) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const normalizeKey = (p) => p.toLowerCase(); // Windows/macOS file systems are case-insensitive

/**
 * Dry-run: decide what would be copied and why anything is skipped.
 * @param {{records:object[], inputRoot:string, outputRoot:string, exists?:(p:string)=>Promise<boolean>}} args
 */
export async function planRenames({ records, inputRoot, outputRoot, exists = defaultExists }) {
  const derived = deriveBatch(records);
  const items = [];

  for (const record of records) {
    const verdict = derived.get(record.id);
    const item = {
      id: record.id,
      sourceRelative: record.relativePath,
      registerNumber: record.fields?.registerNumber?.value ?? "",
      studentName: record.fields?.studentName?.value ?? "",
      courseName: record.fields?.courseName?.value ?? "",
      action: "SKIP",
      reason: "",
      targetRelative: "",
      targetFull: "",
    };

    if (verdict.status !== STATUS.VERIFIED) {
      item.reason =
        verdict.status === STATUS.DISCOVERED
          ? "Not processed yet."
          : `Not verified (${verdict.status.replace("_", " ").toLowerCase()}): ${verdict.reasons[0] ?? "see record details"}`;
      items.push(item);
      continue;
    }

    const base = sanitizeFileName(item.registerNumber);
    // Files directly in the input folder are placed in a folder carrying the input
    // folder's name, matching the "Folder Name" column of the clean report.
    const dir = path.dirname(record.relativePath);
    item.targetRelative = path.join(dir === "." ? sanitizeFileName(path.basename(inputRoot)) : dir, `${base}.pdf`);
    item.targetFull = path.resolve(outputRoot, item.targetRelative);

    if (!isInside(outputRoot, item.targetFull) || item.targetFull === path.resolve(outputRoot)) {
      item.reason = "Target path falls outside the output folder.";
    } else if (isInside(inputRoot, item.targetFull)) {
      item.reason = "Target path falls inside the input folder; originals must never be touched.";
    } else if (item.targetFull.length > MAX_WINDOWS_PATH) {
      item.reason = `Target path is too long (${item.targetFull.length} characters, limit ${MAX_WINDOWS_PATH}).`;
    } else {
      item.action = "COPY";
    }
    items.push(item);
  }

  // Collisions between planned copies (same folder + same register number).
  const byTarget = new Map();
  for (const item of items) {
    if (item.action !== "COPY") continue;
    const key = normalizeKey(item.targetFull);
    byTarget.set(key, [...(byTarget.get(key) ?? []), item]);
  }
  for (const group of byTarget.values()) {
    if (group.length > 1) {
      for (const item of group) {
        item.action = "SKIP";
        item.reason = `Collision: ${group.length} certificates would be written to ${item.targetRelative}. Resolve the duplicate first.`;
      }
    }
  }

  // Never overwrite an existing file.
  for (const item of items) {
    if (item.action === "COPY" && (await exists(item.targetFull))) {
      item.action = "SKIP";
      item.reason = "A file with that name already exists in the output folder (never overwritten).";
    }
  }

  return {
    items,
    copyCount: items.filter((i) => i.action === "COPY").length,
    skipCount: items.filter((i) => i.action === "SKIP").length,
  };
}

async function defaultExists(p) {
  try {
    await fs.lstat(p);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function timestamp(now) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** Execute a freshly recomputed plan. Returns per-item outcomes and the mapping report path. */
export async function executeRenames({ records, inputRoot, outputRoot, now = new Date() }) {
  const plan = await planRenames({ records, inputRoot, outputRoot });
  const results = [];

  for (const item of plan.items) {
    const out = { ...item, outcome: "SKIPPED", detail: item.reason };
    if (item.action !== "COPY") {
      results.push(out);
      continue;
    }
    let created = false;
    try {
      const source = await resolveExistingInside(inputRoot, item.sourceRelative);
      await fs.mkdir(path.dirname(item.targetFull), { recursive: true });
      await fs.copyFile(source, item.targetFull, fsConstants.COPYFILE_EXCL);
      created = true;

      // Verify: same size as the source and a PDF header.
      const [src, dst] = await Promise.all([fs.stat(source), fs.stat(item.targetFull)]);
      const handle = await fs.open(item.targetFull, "r");
      const head = Buffer.alloc(5);
      try {
        await handle.read(head, 0, 5, 0);
      } finally {
        await handle.close();
      }
      if (src.size !== dst.size || head.toString("latin1") !== "%PDF-") {
        throw new Error("The copy could not be verified (size or header mismatch).");
      }
      out.outcome = "COPIED";
      out.detail = "Copied and verified.";
    } catch (error) {
      if (error.code === "EEXIST") {
        out.outcome = "SKIPPED";
        out.detail = "Destination appeared during the run; not overwritten.";
      } else {
        out.outcome = "FAILED";
        out.detail = error.message;
        // Remove only a partial copy that THIS run created. The source is never touched.
        if (created) await fs.unlink(item.targetFull).catch(() => {});
      }
    }
    results.push(out);
  }

  // Mapping report (CSV with BOM so Excel opens UTF-8 correctly).
  const header = ["Outcome", "Source (relative)", "Source (absolute)", "Output (relative)", "Output (absolute)", "Register Number", "Student Name", "Course Name", "Details"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of results) {
    lines.push(
      [
        r.outcome,
        r.sourceRelative,
        path.join(inputRoot, r.sourceRelative),
        r.outcome === "COPIED" ? r.targetRelative : "",
        r.outcome === "COPIED" ? r.targetFull : "",
        r.registerNumber,
        r.studentName,
        r.courseName,
        r.detail,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  const reportPath = path.join(outputRoot, `rename_mapping_${timestamp(now)}.csv`);
  await fs.writeFile(reportPath, `\uFEFF${lines.join("\r\n")}\r\n`, { flag: "wx" });

  return {
    results,
    copied: results.filter((r) => r.outcome === "COPIED").length,
    skipped: results.filter((r) => r.outcome === "SKIPPED").length,
    failed: results.filter((r) => r.outcome === "FAILED").length,
    reportPath,
  };
}
