// Extraction pipeline + batch runner. Pure orchestration: every environment-
// specific operation (IPC read, PDF.js, Tesseract) is injected via `deps`, so
// the logic can be unit-tested with fakes and run unchanged in the renderer.
//
//   Stage A  read + validate bytes        deps.readPdf
//   Stage B  embedded text (PDF.js)       deps.openPdf / deps.getPageLines
//   Stage C  OCR fallback / cross-check   deps.ocrPage
//
// Policy (learned from real certificates, whose PDFs are scanned images with a
// poor hidden OCR layer such as "NII(AM" for "NIKAM"):
//   * A page dominated by one big image is "scanned": its embedded text is
//     kept only as a diagnostic, never as field evidence. The page is always
//     OCR'd.
//   * Born-digital pages use embedded text; OCR runs only if fields are
//     missing/ambiguous, and then fills gaps without overriding valid
//     embedded values (a disagreement is flagged, not silently resolved).
//   * With `doubleCheck` (default) scanned pages are OCR'd twice with
//     different page-segmentation modes; a field is only trusted when both
//     passes agree.

import { FIELD_KEYS, FIELD_STATE, LIMITS, SOURCE } from "./constants.mjs";
import { extractCertificateFields, filenameNameCandidate } from "./fieldParser.mjs";

const { VALID, MISSING, AMBIGUOUS, INVALID } = FIELD_STATE;

export class PipelineError extends Error {
  constructor(code, message, stage) {
    super(message);
    this.name = "PipelineError";
    this.code = code;
    this.stage = stage;
  }
}

export function toErrorInfo(error) {
  return {
    code: error?.code || "UNEXPECTED",
    message: error?.message || String(error),
    stage: error?.stage || null,
  };
}

/** Map PDF.js / IPC failures to actionable messages. */
export function classifyOpenError(error) {
  if (error instanceof PipelineError) return error;
  const name = error?.name || "";
  const message = error?.message || String(error);
  if (name === "PasswordException" || /password/i.test(message)) {
    return new PipelineError("ENCRYPTED", "The PDF is password-protected or encrypted. Remove the password and retry.", "opening");
  }
  if (name === "InvalidPDFException" || /invalid pdf|unexpected end|xref|bad end|no pdf header/i.test(message)) {
    return new PipelineError("CORRUPT", `The PDF is corrupted or not a valid PDF file (${message}).`, "opening");
  }
  if (name === "MissingPDFException") {
    return new PipelineError("MISSING", "The PDF file could not be found.", "opening");
  }
  return new PipelineError("PDF_OPEN_FAILED", `The PDF could not be opened: ${message}`, "opening");
}

const complete = (fields) => FIELD_KEYS.every((k) => fields[k].state === VALID && fields[k].value);

const lineTexts = (lines) => lines.map((l) => (typeof l === "string" ? l : l.text));

function tag(fields, source) {
  const out = {};
  for (const key of FIELD_KEYS) {
    const f = fields[key];
    out[key] = {
      value: f.value,
      source: f.value ? source : null,
      state: f.state,
      warnings: [...(f.warnings ?? [])],
      confidence: source === SOURCE.OCR ? (f.confidence ?? null) : null,
      ...(f.corrections?.length ? { corrections: f.corrections } : {}),
      ...(f.method ? { method: f.method } : {}),
    };
  }
  return out;
}

const worse = (a, b) => {
  const rank = { [VALID]: 0, [AMBIGUOUS]: 1, [MISSING]: 2, [INVALID]: 3 };
  return rank[a] >= rank[b] ? a : b;
};

/** Combine two OCR passes: a field is trusted only where both agree. */
export function combineOcrPasses(a, b) {
  const out = {};
  for (const key of FIELD_KEYS) {
    const fa = a[key];
    const fb = b[key];
    if (fa.value && fb.value && fa.value === fb.value) {
      const conf = [fa.confidence, fb.confidence].filter(Number.isFinite);
      out[key] = {
        ...fa,
        state: worse(fa.state, fb.state),
        warnings: [...new Set([...(fa.warnings ?? []), ...(fb.warnings ?? [])])],
        confidence: conf.length ? Math.min(...conf) : null,
        passes: 2,
      };
    } else if (!fa.value && !fb.value) {
      out[key] = { ...fa, warnings: [...new Set([...(fa.warnings ?? []), ...(fb.warnings ?? [])])], passes: 2 };
    } else {
      const chosen = fa.value ? fa : fb;
      out[key] = {
        ...chosen,
        state: AMBIGUOUS,
        warnings: [
          `The two OCR passes disagree for ${key === "studentName" ? "the name" : key === "registerNumber" ? "the register number" : "the course title"}: "${fa.value || "(nothing)"}" vs "${fb.value || "(nothing)"}".`,
          ...(chosen.warnings ?? []),
        ],
        passes: 2,
      };
    }
  }
  return out;
}

/** Fill gaps in embedded (born-digital) fields from OCR; flag disagreements. */
function mergeEmbeddedAndOcr(embedded, ocr) {
  const out = {};
  for (const key of FIELD_KEYS) {
    const e = embedded[key];
    const o = ocr[key];
    if (e.value && e.state === VALID) {
      if (o.value && o.value !== e.value && o.state === VALID) {
        out[key] = {
          ...e,
          state: AMBIGUOUS,
          warnings: [...e.warnings, `Embedded text ("${e.value}") and OCR ("${o.value}") disagree.`],
        };
      } else {
        out[key] = e;
      }
    } else {
      out[key] = o.value ? o : e;
    }
  }
  return out;
}

function applyFilenameFallback(fields, originalName) {
  const name = fields.studentName;
  if (name.value) return fields;
  const candidate = filenameNameCandidate(originalName);
  if (!candidate) return fields;
  return {
    ...fields,
    studentName: {
      value: candidate,
      source: SOURCE.FILENAME,
      state: AMBIGUOUS,
      warnings: [...(name.warnings ?? []), "The name was not found on the certificate; this is a candidate taken from the file name."],
      confidence: null,
    },
  };
}

/**
 * Process one PDF.
 * @returns {Promise<object>} a record patch (never throws for a bad certificate;
 *   throws PipelineError for unreadable files so the caller can mark it FAILED).
 */
export async function processPdf(record, deps, options = {}) {
  const { doubleCheck = true, onStage = () => {}, onOcrProgress = () => {} } = options;
  let pdf = null;
  let ocrNote = null;

  try {
    // ---- Stage A: read ---------------------------------------------------
    onStage("Reading PDF");
    let bytes;
    try {
      bytes = await deps.readPdf(record);
    } catch (error) {
      throw error instanceof PipelineError ? error : new PipelineError(error?.code || "READ_FAILED", error?.message || String(error), "reading");
    }
    if (!bytes || bytes.byteLength === 0) {
      throw new PipelineError("EMPTY", "The PDF file is empty (0 bytes).", "reading");
    }
    if (bytes.byteLength > LIMITS.maxPdfBytes) {
      throw new PipelineError("TOO_LARGE", "The PDF exceeds the 100 MB processing limit.", "reading");
    }

    // ---- Stage B: open + embedded text ---------------------------------
    onStage("Opening PDF");
    try {
      pdf = await deps.openPdf(bytes);
    } catch (error) {
      throw classifyOpenError(error);
    }
    const pageCount = pdf.numPages ?? 0;
    if (!pageCount) throw new PipelineError("NO_PAGES", "The PDF contains no pages.", "opening");

    onStage("Reading embedded text");
    const first = await deps.getPageLines(pdf, 1);
    let embeddedLines = [...first.lines];
    let embedded = extractCertificateFields(embeddedLines);
    const scanned = Boolean(first.scanned);

    if (!scanned && !complete(embedded) && pageCount > 1) {
      const last = Math.min(pageCount, LIMITS.maxEmbeddedPages);
      for (let n = 2; n <= last; n++) {
        const extra = await deps.getPageLines(pdf, n);
        embeddedLines = embeddedLines.concat(extra.lines);
      }
      embedded = extractCertificateFields(embeddedLines);
    }
    const embeddedChars = lineTexts(embeddedLines).join("").length;

    // ---- Stage C: OCR when needed ------------------------------------------
    let fields;
    let textMethod;
    let ocrConfidence = null;
    let ocrPasses = 0;
    let previewLines = embeddedLines;

    const needOcr = scanned || !complete(embedded);
    if (!needOcr) {
      fields = tag(embedded, SOURCE.PDF_TEXT);
      textMethod = "PDF_TEXT";
    } else {
      onStage(scanned ? "Scanned page: running OCR" : "Embedded text incomplete: running OCR");
      const passes = doubleCheck && scanned ? ["6", "4"] : ["6"];
      const parsed = [];
      const pageResults = [];
      try {
        for (const [index, psm] of passes.entries()) {
          onStage(`OCR pass ${index + 1} of ${passes.length}`);
          const page = await deps.ocrPage(pdf, 1, { psm, onProgress: onOcrProgress });
          pageResults.push(page);
          parsed.push(tag(extractCertificateFields(page.lines), SOURCE.OCR));
          ocrPasses++;
        }
      } catch (error) {
        if (scanned) {
          throw error instanceof PipelineError ? error : new PipelineError(error?.code || "OCR_FAILED", `OCR failed: ${error?.message || String(error)}`, "ocr");
        }
        ocrNote = `OCR fallback failed (${error?.message || String(error)}); showing embedded text only.`;
      }

      if (parsed.length === 0) {
        fields = tag(embedded, SOURCE.PDF_TEXT);
        textMethod = "PDF_TEXT";
        for (const key of FIELD_KEYS) fields[key].warnings.push(ocrNote);
      } else {
        const ocrFields = parsed.length === 2 ? combineOcrPasses(parsed[0], parsed[1]) : parsed[0];
        const confs = pageResults.map((p) => p.confidence).filter(Number.isFinite);
        ocrConfidence = confs.length ? Math.round((confs.reduce((s, c) => s + c, 0) / confs.length) * 10) / 10 : null;
        previewLines = pageResults[0].lines;
        if (scanned) {
          fields = ocrFields;
          textMethod = "OCR";
        } else {
          fields = mergeEmbeddedAndOcr(tag(embedded, SOURCE.PDF_TEXT), ocrFields);
          textMethod = "PDF_TEXT+OCR";
        }
      }
    }

    fields = applyFilenameFallback(fields, record.originalName);

    const totalChars = lineTexts(previewLines).join("").length;
    if (totalChars < 20 && embeddedChars < 20) {
      throw new PipelineError("NO_TEXT", "No readable text was found on the first page (embedded or OCR).", "text");
    }

    return {
      processed: true,
      error: null,
      reviewed: false,
      fields,
      textMethod,
      ocrConfidence,
      pageCount,
      pipeline: {
        readable: true,
        textExtracted: totalChars >= 20 || embeddedChars >= 20,
        fieldsExtracted: FIELD_KEYS.some((k) => fields[k].value),
      },
      diagnostics: { scanned, embeddedChars, ocrPasses, ocrNote },
      textPreview: lineTexts(previewLines).join("\n").slice(0, 2500),
    };
  } finally {
    if (pdf) {
      try {
        await deps.closePdf?.(pdf);
      } catch {
        /* cleanup must never mask the real result */
      }
    }
  }
}

/**
 * Run `processOne` for each record sequentially.
 *
 * - A throwing record never stops the batch.
 * - `shouldStop()` is consulted before each file starts, so Stop lets the
 *   current file finish and never starts another. Completed results have
 *   already been delivered through onResult and are never discarded.
 */
export async function runBatch({ records, processOne, shouldStop = () => false, onStart, onResult }) {
  let attempted = 0;
  let failed = 0;
  let stopped = false;

  for (let index = 0; index < records.length; index++) {
    if (shouldStop()) {
      stopped = true;
      break;
    }
    const record = records[index];
    onStart?.(record, index, records.length);
    try {
      const patch = await processOne(record);
      attempted++;
      onResult?.(record, { ok: true, patch }, index);
    } catch (error) {
      attempted++;
      failed++;
      onResult?.(record, { ok: false, error: toErrorInfo(error) }, index);
    }
  }

  return { attempted, failed, stopped, remaining: records.length - attempted };
}
