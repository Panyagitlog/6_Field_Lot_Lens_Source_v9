// Wires the pure pipeline (shared/pipeline.mjs) to the real environment.
import { PipelineError } from "../shared/pipeline.mjs";
import { ipc } from "./ipc.js";
import { closePdf, getPageLines, openPdf } from "./pdfAdapter.js";
import { ocrPage } from "./ocrService.js";

export const pipelineDeps = {
  async readPdf(record) {
    try {
      const { bytes } = await ipc.readPdf(record.relativePath);
      // IPC structured clone yields a Uint8Array; guard against anything else.
      if (!ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT!==1) throw new PipelineError("IPC_BAD_DATA", "The main process returned invalid PDF data.", "reading");
      return new Uint8Array(bytes);
    } catch (error) {
      if (error instanceof PipelineError) throw error;
      throw new PipelineError(error?.code || "READ_FAILED", error?.message || String(error), "reading");
    }
  },
  openPdf,
  closePdf,
  getPageLines,
  ocrPage,
};
