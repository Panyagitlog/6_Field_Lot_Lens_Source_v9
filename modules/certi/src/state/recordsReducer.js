import { applyManualEdit, emptyFields } from "../../shared/validation.mjs";

export function newRecord(file) {
  return {
    id: file.id,
    originalName: file.originalName,
    relativePath: file.relativePath,
    sizeBytes: file.sizeBytes ?? null,
    processed: false,
    reviewed: false,
    error: null,
    fields: emptyFields(),
    textMethod: null,
    ocrConfidence: null,
    pageCount: null,
    pipeline: { readable: false, textExtracted: false, fieldsExtracted: false },
    diagnostics: null,
    textPreview: "",
  };
}

/** All updates are pure and functional, so async batch work never sees stale state. */
export function recordsReducer(state, action) {
  switch (action.type) {
    case "load":
      return action.files.map(newRecord);

    case "result":
      return state.map((r) => (r.id === action.id ? { ...r, ...action.patch } : r));

    case "failure":
      return state.map((r) =>
        r.id === action.id
          ? { ...r, processed: true, reviewed: false, error: action.error, pipeline: { ...r.pipeline, readable: action.error.stage !== "reading" } }
          : r,
      );

    case "edit":
      return state.map((r) => {
        if (r.id !== action.id) return r;
        // Editing a failed record is a manual recovery: the error is cleared.
        return {
          ...r,
          processed: true,
          error: null,
          reviewed: false,
          fields: { ...r.fields, [action.field]: applyManualEdit(r.fields[action.field], action.value) },
        };
      });

    case "confirm":
      return state.map((r) => (r.id === action.id ? { ...r, reviewed: true } : r));

    case "reset":
      return state.map((r) => newRecord(r));

    case "resetOne":
      return state.map((r) => (r.id === action.id ? newRecord(r) : r));

    default:
      return state;
  }
}
