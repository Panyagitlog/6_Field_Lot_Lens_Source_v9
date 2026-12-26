// Shared constants for CertiScan. Pure data - no Node or browser APIs.

/**
 * Register-number format.
 *
 * Verified against real certificates (24JCSV124770, 24JCSV124773, 24JCSV124802):
 * 2-digit admission year + "JCSV" + 6 digits. The year is NOT hardcoded to one
 * value; any year within [yearMin, yearMax] is accepted (24 and 25 are seen in
 * practice). If other programmes use a different suffix length, change
 * `suffixLength` here - it is used by the parser, validator and tests.
 */
export const REGISTER = Object.freeze({
  yearMin: 20,
  yearMax: 39,
  letters: "JCSV",
  suffixLength: 6,
});

/** Final record outcome. */
export const STATUS = Object.freeze({
  DISCOVERED: "DISCOVERED", // PDF found, not processed yet
  VERIFIED: "VERIFIED", // all required fields valid, evidence sufficient
  REVIEW_REQUIRED: "REVIEW_REQUIRED", // something missing / ambiguous / conflicting
  FAILED: "FAILED", // processing raised an error
});

/** Where a field value came from. */
export const SOURCE = Object.freeze({
  PDF_TEXT: "PDF_TEXT", // embedded, trusted text layer
  OCR: "OCR", // Tesseract on the rendered page
  FILENAME: "FILENAME", // candidate derived from the file name only
  MANUAL: "MANUAL", // typed or confirmed by the operator
});

/** Per-field extraction/validation state. */
export const FIELD_STATE = Object.freeze({
  VALID: "valid",
  MISSING: "missing",
  AMBIGUOUS: "ambiguous",
  INVALID: "invalid",
});

export const FIELD_KEYS = Object.freeze(["studentName", "registerNumber", "courseName"]);

export const FIELD_LABELS = Object.freeze({
  studentName: "Student name",
  registerNumber: "Register number",
  courseName: "Course name",
});

/** OCR line/field confidence (0-100) below which a field needs review. */
export const OCR_MIN_FIELD_CONFIDENCE = 80;
/**
 * When two independent OCR passes (different page-segmentation modes) return
 * the identical value, agreement is stronger evidence than the engine's own
 * score, so a lower per-line confidence is accepted.
 */
export const OCR_MIN_FIELD_CONFIDENCE_TWO_PASS = 50;

/** Pipeline limits. */
export const LIMITS = Object.freeze({
  maxPdfBytes: 100 * 1024 * 1024,
  maxEmbeddedPages: 3,
  ocrTimeoutMs: 120_000,
});
