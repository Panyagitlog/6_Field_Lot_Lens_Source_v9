// Record validation and status derivation. Pure functions.
//
// A record's status is DERIVED from its evidence every time it is needed; it is
// never stored. "OCR succeeded" and "fields are non-empty" never imply
// "verified" - see validateCertificateRecord for the rules.

import {
  FIELD_KEYS,
  FIELD_LABELS,
  FIELD_STATE,
  OCR_MIN_FIELD_CONFIDENCE,
  OCR_MIN_FIELD_CONFIDENCE_TWO_PASS,
  SOURCE,
  STATUS,
} from "./constants.mjs";
import {
  compareNames,
  isPlausibleCourseName,
  isPlausibleStudentName,
  isValidRegisterNumber,
} from "./fieldParser.mjs";

const FORMAT_CHECK = {
  studentName: (v) => isPlausibleStudentName(v),
  registerNumber: (v) => isValidRegisterNumber(v),
  courseName: (v) => isPlausibleCourseName(v),
};

const FORMAT_MESSAGE = {
  studentName: "does not look like a person's name",
  registerNumber: "is not a valid register number (expected YYJCSV + 6 digits, not a placeholder)",
  courseName: "does not look like a course title",
};

/** An empty field object. */
export function emptyField() {
  return { value: "", source: null, state: FIELD_STATE.MISSING, warnings: [], confidence: null };
}

export function emptyFields() {
  return { studentName: emptyField(), registerNumber: emptyField(), courseName: emptyField() };
}

/**
 * Apply a manual edit. Manual edits are operator evidence: they are tagged
 * MANUAL, re-validated by the normal rules, and clear parser warnings (the
 * operator has looked at the certificate).
 */
export function applyManualEdit(field, value) {
  const text = String(value ?? "");
  return {
    ...field,
    value: text,
    source: text.trim() ? SOURCE.MANUAL : null,
    state: text.trim() ? FIELD_STATE.VALID : FIELD_STATE.MISSING,
    warnings: [],
    confidence: null,
    corrections: [],
  };
}

/**
 * Validate one record.
 *
 * @param {object} record  see src/state/recordsReducer.js for the shape
 * @param {object} [context]
 * @param {Map<string,string[]>} [context.duplicates]  register -> other relative paths
 * @returns {{status:string, reasons:string[], fields:object}}
 */
export function validateCertificateRecord(record, context = {}) {
  const reasons = [];
  const fieldReport = {};

  if (record.error) {
    return {
      status: STATUS.FAILED,
      reasons: [record.error.message || "Processing failed."],
      fields: fieldReport,
      duplicate: false,
      confirmable: false,
    };
  }
  if (!record.processed) {
    return { status: STATUS.DISCOVERED, reasons: [], fields: fieldReport, duplicate: false, confirmable: false };
  }

  const fields = record.fields ?? {};
  const reviewed = Boolean(record.reviewed);

  for (const key of FIELD_KEYS) {
    const field = fields[key] ?? {};
    const value = String(field.value ?? "").trim();
    const label = FIELD_LABELS[key];
    const messages = [];
    let state = FIELD_STATE.VALID;
    const manual = field.source === SOURCE.MANUAL;

    if (!value) {
      state = FIELD_STATE.MISSING;
      messages.push(`${label} is missing.`);
      for (const w of field.warnings ?? []) messages.push(w);
    } else if (!FORMAT_CHECK[key](value)) {
      state = FIELD_STATE.INVALID;
      messages.push(`${label} "${value}" ${FORMAT_MESSAGE[key]}.`);
    } else if (field.source === SOURCE.FILENAME) {
      state = FIELD_STATE.AMBIGUOUS;
      messages.push(`${label} comes from the file name only and has not been checked against the certificate.`);
    } else if (!manual) {
      const acknowledged = reviewed;
      if (field.state === FIELD_STATE.AMBIGUOUS || field.state === FIELD_STATE.INVALID) {
        if (!acknowledged) {
          state = FIELD_STATE.AMBIGUOUS;
          for (const w of field.warnings ?? []) messages.push(w);
          if (!(field.warnings ?? []).length) messages.push(`${label} is ambiguous.`);
        }
      }
      const minConfidence = field.passes >= 2 ? OCR_MIN_FIELD_CONFIDENCE_TWO_PASS : OCR_MIN_FIELD_CONFIDENCE;
      if (
        field.source === SOURCE.OCR &&
        Number.isFinite(field.confidence) &&
        field.confidence < minConfidence &&
        !acknowledged
      ) {
        state = FIELD_STATE.AMBIGUOUS;
        messages.push(
          `OCR confidence for ${label.toLowerCase()} is ${Math.round(field.confidence)}% (below ${minConfidence}%).`,
        );
      }
    }

    fieldReport[key] = { state, messages };
    if (state !== FIELD_STATE.VALID) reasons.push(...messages);
  }

  // Cross-check the certificate name against the file name (soft evidence).
  const nameField = fields.studentName ?? {};
  if (
    fieldReport.studentName.state === FIELD_STATE.VALID &&
    nameField.source !== SOURCE.MANUAL &&
    nameField.source !== SOURCE.FILENAME &&
    !reviewed
  ) {
    const comparison = compareNames(nameField.value, record.originalName);
    if (comparison === "near" || comparison === "partial") {
      fieldReport.studentName.state = FIELD_STATE.AMBIGUOUS;
      const message =
        comparison === "near"
          ? `Name differs slightly from the file name ("${record.originalName}"). This may be an OCR error.`
          : `Name only partly matches the file name ("${record.originalName}").`;
      fieldReport.studentName.messages.push(message);
      reasons.push(message);
    }
  }

  // Duplicate register numbers are never auto-verified, even after confirmation.
  const register = String(fields.registerNumber?.value ?? "").trim().toUpperCase();
  const duplicates = register ? context.duplicates?.get(register) : null;
  if (duplicates?.length) {
    fieldReport.registerNumber.state = FIELD_STATE.AMBIGUOUS;
    const message = `Duplicate register number ${register}; also in: ${duplicates.join(", ")}.`;
    fieldReport.registerNumber.messages.push(message);
    reasons.push(message);
  }

  const allValid = FIELD_KEYS.every((key) => fieldReport[key].state === FIELD_STATE.VALID);
  const duplicate = Boolean(duplicates?.length);
  const status = allValid ? STATUS.VERIFIED : STATUS.REVIEW_REQUIRED;

  // The operator may "confirm" a record only when every field has a value that
  // passes format checks and the only open issues are ambiguity / OCR doubt.
  // Missing or invalid fields, duplicates and filename-only names cannot be
  // confirmed - they must be corrected.
  const confirmable =
    status === STATUS.REVIEW_REQUIRED &&
    !duplicate &&
    !record.reviewed &&
    FIELD_KEYS.every((key) => {
      const state = fieldReport[key].state;
      return (state === FIELD_STATE.VALID || state === FIELD_STATE.AMBIGUOUS) && fields[key]?.source !== SOURCE.FILENAME;
    });

  return { status, reasons, fields: fieldReport, duplicate, confirmable };
}

/** Map of register number -> relative paths of the OTHER records sharing it. */
export function findDuplicateRegisters(records) {
  const groups = new Map();
  for (const record of records) {
    if (record.error || !record.processed) continue;
    const value = String(record.fields?.registerNumber?.value ?? "").trim().toUpperCase();
    if (!value || !isValidRegisterNumber(value)) continue;
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(record);
  }

  const duplicates = new Map();
  for (const [value, group] of groups) {
    if (group.length > 1) duplicates.set(value, group);
  }
  return duplicates;
}

/**
 * Validate every record, including batch-level checks.
 * @returns {Map<string, {status, reasons, fields}>} keyed by record.id
 */
export function deriveBatch(records) {
  const groups = findDuplicateRegisters(records);
  const out = new Map();
  for (const record of records) {
    const value = String(record.fields?.registerNumber?.value ?? "").trim().toUpperCase();
    const group = groups.get(value);
    const others = group ? new Map([[value, group.filter((r) => r !== record).map((r) => r.relativePath)]]) : undefined;
    out.set(record.id, validateCertificateRecord(record, { duplicates: others }));
  }
  return out;
}

/** Counts used by the dashboard and the Excel summary. */
export function summarize(records, derived = deriveBatch(records)) {
  const counts = { total: records.length, pending: 0, processed: 0, verified: 0, reviewRequired: 0, failed: 0 };
  for (const record of records) {
    const { status } = derived.get(record.id);
    if (status === STATUS.DISCOVERED) counts.pending++;
    else {
      counts.processed++;
      if (status === STATUS.VERIFIED) counts.verified++;
      else if (status === STATUS.FAILED) counts.failed++;
      else counts.reviewRequired++;
    }
  }
  return counts;
}

/** Highest pipeline stage a record has reached (for display/export). */
export function pipelineStage(record, status) {
  if (status === STATUS.VERIFIED) return "Record verified";
  if (status === STATUS.FAILED) return "Processing failed";
  if (status === STATUS.REVIEW_REQUIRED) return "Review required";
  const p = record.pipeline ?? {};
  if (p.fieldsExtracted) return "Fields extracted";
  if (p.textExtracted) return "Text extracted";
  if (p.readable) return "PDF readable";
  return "PDF discovered";
}
