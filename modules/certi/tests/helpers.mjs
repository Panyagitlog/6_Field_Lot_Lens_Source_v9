import { emptyFields } from "../shared/validation.mjs";

export const field = (value, source = "OCR", extra = {}) => ({ value, source, state: "valid", warnings: [], confidence: 90, passes: 2, ...extra });

export function record(over = {}) {
  const id = over.id ?? "a/KIRAN_PARDESHI.pdf";
  return {
    id,
    originalName: over.originalName ?? id.split("/").pop(),
    relativePath: id,
    processed: true,
    reviewed: false,
    error: null,
    textMethod: "OCR",
    ocrConfidence: 80,
    pipeline: { readable: true, textExtracted: true, fieldsExtracted: true },
    fields: {
      ...emptyFields(),
      studentName: field("KIRAN PARDESHI"),
      registerNumber: field("24JCSV124802"),
      courseName: field("SKILL DIPLOMA IN ELECTRONICS MANUFACTURING (LEVEL - 1)"),
    },
    ...over,
  };
}
