// Decide whether a PDF page is a scan: one image covers most of the page and
// no text is drawn visibly. Any text PDF.js reports for such a page comes from
// a hidden OCR layer (text render mode 3), which is frequently wrong, so it
// must not be used as evidence for field values.
//
// Pure: takes PDF.js's operator list and its OPS table.

const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

export const SCAN_IMAGE_COVERAGE = 0.5;

/**
 * @param {{fnArray:number[], argsArray:any[]}} opList  from page.getOperatorList()
 * @param {Record<string,number>} OPS                   pdfjs OPS table
 * @param {number[]} pageView                           page.view = [x0,y0,x1,y1]
 */
export function analyzeOperatorList(opList, OPS, pageView) {
  const pageArea = Math.abs((pageView[2] - pageView[0]) * (pageView[3] - pageView[1])) || 1;
  const imageOps = new Set(
    [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject].filter((v) => v !== undefined),
  );
  const textOps = new Set(
    [OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText].filter((v) => v !== undefined),
  );

  let ctm = [1, 0, 0, 1, 0, 0];
  let mode = 0; // text rendering mode; 3 = invisible
  const stack = [];
  let maxImageArea = 0;
  let visibleText = 0;
  let invisibleText = 0;

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];
    if (fn === OPS.save) {
      stack.push({ ctm, mode });
    } else if (fn === OPS.restore) {
      const prev = stack.pop();
      if (prev) ({ ctm, mode } = prev);
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      ctm = mul(Array.from(args).slice(0, 6), ctm);
    } else if (fn === OPS.setTextRenderingMode) {
      mode = Array.isArray(args) ? args[0] : args;
    } else if (imageOps.has(fn)) {
      maxImageArea = Math.max(maxImageArea, Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));
    } else if (textOps.has(fn)) {
      if (mode === 3) invisibleText++;
      else visibleText++;
    }
  }

  const imageCoverage = Math.min(1, maxImageArea / pageArea);
  return {
    imageCoverage,
    visibleTextOps: visibleText,
    invisibleTextOps: invisibleText,
    scanned: imageCoverage >= SCAN_IMAGE_COVERAGE && visibleText === 0,
  };
}
