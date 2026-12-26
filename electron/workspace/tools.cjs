"use strict";
// One definition per tool. Main validates parameters against it and the renderer builds its form from it, so a
// button cannot exist without a real operation behind it.
const V = require("../validators.cjs");
const PDF = ["pdf"],
  IMG = ["jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp", "gif", "avif"],
  OFFICE = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "rtf", "csv", "txt"];
const pages = (label = "Pages", d = "all") => ({ key: "pages", label, type: "text", default: d, hint: "Examples: 1-3, 5, last, odd, even, all" });
const sel = (key, label, options, d) => ({ key, label, type: "select", options, default: d ?? options[0][0] });
const num = (key, label, d, min, max, unit) => ({ key, label, type: "number", default: d, min, max, unit });
const flag = (key, label, d = false) => ({ key, label, type: "bool", default: d });
const text = (key, label, d = "", hint, max = 200) => ({ key, label, type: "text", default: d, hint, max });
const secret = (key, label, hint) => ({ key, label, type: "password", default: "", hint });
const LANG = sel("langs", "OCR language", [["eng", "English"], ["eng+hin", "English and Hindi"], ["eng+mar", "English and Marathi"], ["eng+hin+mar", "English, Hindi and Marathi"]]);
const KINDS = [flag("aadhaar", "Aadhaar numbers", true), flag("pan", "PAN", true), flag("bank", "Bank accounts and IFSC", true), flag("phone", "Phone numbers"), flag("email", "Email addresses")];
const T = (id, group, title, desc, accept, fields = [], extra = {}) => ({ id, group, title, desc, accept, fields, ...extra });
const G = { organize: "Organize", optimize: "Optimize", convert: "Convert", edit: "Edit", security: "Security", sign: "Signatures and forms", intel: "Document intelligence", image: "Image Studio" };
const TOOLS = [
  T("organize", "organize", "Page organizer", "Drag page thumbnails to reorder, rotate, duplicate or remove them.", PDF, [], { panel: "organizer", many: true }),
  T("merge", "organize", "Merge PDF", "Combine PDFs in the order shown.", PDF, [text("name", "Output name", "", "Optional")], { many: true, ordered: true }),
  T("split", "organize", "Split PDF", "Divide a PDF by page count or ranges.", PDF, [sel("mode", "Split by", [["every", "Page count"], ["ranges", "Ranges"]]), { ...num("every", "Pages per file", 1, 1, 5000), when: ["mode", "every"] }, { ...text("ranges", "Ranges", "1-2; 3-last", "Separate files with semicolons", 2000), when: ["mode", "ranges"] }], { many: true }),
  T("extract", "organize", "Extract pages", "Save chosen pages as a new PDF.", PDF, [pages("Pages to keep", "1")], { many: true }),
  T("delete", "organize", "Delete pages", "Save a copy without the chosen pages.", PDF, [pages("Pages to remove", "last")], { many: true }),
  T("arrange", "organize", "Rearrange pages", "Type a new page order.", PDF, [pages("New order", "last-1")], { many: true }),
  T("rotate", "organize", "Rotate pages", "Turn pages by quarter turns.", PDF, [pages(), sel("angle", "Rotation", [["90", "90° clockwise"], ["180", "180°"], ["270", "90° counter-clockwise"]])], { many: true }),
  T("duplicate", "organize", "Duplicate pages", "Repeat chosen pages in place.", PDF, [pages("Pages", "1"), num("copies", "Extra copies", 1, 1, 100)], { many: true }),
  T("reverse", "organize", "Reverse order", "Save pages from last to first.", PDF, [], { many: true }),
  T("insert", "organize", "Insert pages", "Insert other PDFs into the first PDF.", PDF, [num("after", "Insert after page", 1, 0, 100000)], { many: true, ordered: true }),
  T("crop", "organize", "Crop pages", "Hide page margins.", PDF, [pages(), num("left", "Left", 10, 0, 500, "mm"), num("top", "Top", 10, 0, 500, "mm"), num("right", "Right", 10, 0, 500, "mm"), num("bottom", "Bottom", 10, 0, 500, "mm")], { many: true }),
  T("resize", "organize", "Resize pages", "Fit every page to a standard paper size.", PDF, [sel("paper", "Paper", [["A4", "A4"], ["A3", "A3"], ["A5", "A5"], ["Letter", "Letter"], ["Legal", "Legal"]])], { many: true }),
  T("compress", "optimize", "Compress PDF", "Lossless, balanced, maximum or target size in Precision Compress.", PDF, [], { app: "compress", many: true }),
  T("repair", "optimize", "Repair PDF", "Rebuild a damaged file structure.", PDF, [], { many: true }),
  T("flatten", "optimize", "Flatten PDF", "Make form fields and annotations part of the page.", PDF, [], { many: true }),
  T("metadata", "optimize", "Remove metadata", "Remove title, author, software and XMP details.", PDF, [], { many: true }),
  T("linearize", "optimize", "Web optimise", "Prepare for fast first-page viewing.", PDF, [], { many: true }),
  T("inspect", "optimize", "Validate and inspect", "Check structure, metadata, signatures and SHA-256.", PDF, [], { many: true, readOnly: true }),
  T("pdf-docx", "convert", "PDF to Word", "Make an editable Word file with Microsoft Word or LibreOffice.", PDF, [], { many: true, needs: "soffice" }),
  T("pdf-xlsx", "convert", "PDF to Excel", "Extract text tables into sheets.", PDF, [], { many: true }),
  T("pdf-pptx", "convert", "PDF to PowerPoint", "Place each page on a slide as an image.", PDF, [], { many: true }),
  T("office-pdf", "convert", "Office to PDF", "Convert Word, Excel, PowerPoint or OpenDocument files.", OFFICE, [], { many: true, needs: "soffice" }),
  T("pdf-image", "convert", "PDF to images", "Save pages as JPG or PNG.", PDF, [pages(), sel("format", "Format", [["jpg", "JPG"], ["png", "PNG"]]), num("dpi", "Resolution", 200, 50, 600, "DPI")], { many: true }),
  T("images-pdf", "convert", "Images to PDF", "Turn JPG, PNG and other images into PDF.", IMG, [flag("combine", "Combine into one PDF", true), sel("paper", "Page size", [["A4", "A4"], ["Letter", "Letter"], ["image", "Match image"]]), num("margin", "Margin", 5, 0, 100, "mm"), text("name", "Output name", "", "Optional")], { many: true, ordered: true }),
  T("html-pdf", "convert", "HTML to PDF", "Convert a local web page. Scripts and network access stay off.", ["html", "htm"], [sel("paper", "Paper", [["A4", "A4"], ["Letter", "Letter"], ["Legal", "Legal"]]), flag("landscape", "Landscape"), flag("background", "Print backgrounds", true)], { many: true, main: true }),
  T("pdf-text", "convert", "PDF to text", "Export text, Markdown or JSON.", PDF, [sel("format", "Format", [["txt", "Plain text"], ["md", "Markdown"], ["json", "JSON with positions"]])], { many: true }),
  T("annotate", "edit", "PDF editor", "Add text, images, shapes, drawing, highlights, comments and links.", PDF, [], { panel: "editor" }),
  T("watermark", "edit", "Watermark", "Stamp text across pages.", PDF, [text("text", "Text", "CONFIDENTIAL", "", 120), pages(), num("size", "Text size", 54, 8, 300, "pt"), num("opacity", "Opacity", 20, 5, 100, "%"), { key: "color", label: "Colour", type: "color", default: "#64748b" }, flag("diagonal", "Diagonal", true)], { many: true }),
  T("numbering", "edit", "Headers, footers and page numbers", "Use {page}, {pages}, {file} and {date}.", PDF, [text("header", "Header", ""), text("footer", "Footer", "Page {page} of {pages}"), pages(), sel("align", "Position", [["center", "Centre"], ["left", "Left"], ["right", "Right"]]), num("start", "First number", 1, 0, 100000), num("size", "Text size", 10, 6, 40, "pt")], { many: true }),
  T("bookmarks", "edit", "Bookmarks", "Create a new bookmark list.", PDF, [{ key: "list", label: "Bookmarks", type: "area", default: "1 | Cover", hint: "One per line: page | title", max: 20000 }]),
  T("protect", "security", "Protect PDF", "Encrypt with AES-256 and set permissions.", PDF, [secret("password", "Password to open", "Leave empty to set permissions only"), secret("owner", "Owner password", "Needed to change permissions later"), flag("print", "Allow printing", true), flag("copy", "Allow copying"), flag("modify", "Allow changes")], { many: true }),
  T("unlock", "security", "Unlock PDF", "Remove protection when you know the password.", PDF, [secret("password", "Current password")], { many: true }),
  T("redact", "security", "Redact PDF", "Draw areas to remove permanently.", PDF, [], { panel: "redact" }),
  T("mask", "security", "Mask sensitive data", "Find and permanently remove Aadhaar, PAN, bank and contact details.", PDF, [...KINDS, flag("keepLast", "Keep last four Aadhaar digits", true)], { many: true }),
  T("sensitive", "security", "Detect sensitive data", "Report the pages that contain personal information.", PDF, KINDS, { many: true, readOnly: true }),
  T("sign", "sign", "Digital signature", "Sign with a .p12 or .pfx certificate.", PDF, [{ key: "certificate", label: "Certificate", type: "file", accept: ["p12", "pfx"] }, secret("password", "Certificate password"), text("reason", "Reason", "Approved"), text("location", "Location", "")], { many: true }),
  T("verify-signature", "sign", "Validate signatures", "Check signer, integrity and certificate dates.", PDF, [], { many: true, readOnly: true }),
  T("form-fill", "sign", "Fill form", "Complete the fields of a PDF form.", PDF, [flag("flatten", "Flatten after filling")], { panel: "form" }),
  T("form-create", "sign", "Create form fields", "Draw text, date, checkbox, radio and dropdown fields.", PDF, [], { panel: "fields" }),
  T("form-extract", "sign", "Extract form data", "Collect field values in Excel.", PDF, [], { many: true }),
  T("ocr", "intel", "Searchable PDF (OCR)", "Add a searchable text layer to scans. Runs on this computer.", [...PDF, ...IMG], [LANG, flag("force", "Also process pages that contain text")], { many: true }),
  T("scan-fix", "intel", "Clean up scans", "Rotate, straighten and remove blank pages.", PDF, [flag("rotate", "Auto-rotate", true), flag("deskew", "Straighten", true), flag("blank", "Remove blank pages", true)], { many: true }),
  T("quality", "intel", "Blur and blank check", "Find unreadable pages before processing.", [...PDF, ...IMG], [], { many: true, readOnly: true }),
  T("classify", "intel", "Classify and name", "Detect the document type and identifier, with optional named copies.", PDF, [LANG, flag("rename", "Save named copies")], { many: true }),
  T("compare", "intel", "Compare PDFs", "Show text and visual differences between two PDFs.", PDF, [], { many: true, ordered: true }),
  T("img-compress", "image", "Compress image", "Lossless or target size in Precision Compress.", IMG, [], { app: "compress", many: true }),
  T("img-resize", "image", "Resize image", "Set a size in pixels or percent.", IMG, [sel("unit", "Unit", [["px", "Pixels"], ["percent", "Percent"]]), num("width", "Width", 1200, 0, 20000), num("height", "Height", 0, 0, 20000, "0 = automatic"), sel("fit", "Fit", [["inside", "Keep proportions"], ["stretch", "Stretch"]])], { many: true }),
  T("img-crop", "image", "Crop image", "Draw the area to keep.", IMG, [], { panel: "area", single: true }),
  T("img-rotate", "image", "Rotate image", "Rotate by any angle or flip.", IMG, [num("angle", "Angle", 90, -360, 360, "°"), sel("flip", "Flip", [["none", "None"], ["horizontal", "Horizontal"], ["vertical", "Vertical"]])], { many: true }),
  T("img-convert", "image", "Convert image", "Change the image format.", IMG, [sel("format", "Format", [["jpg", "JPG"], ["png", "PNG"], ["webp", "WebP"], ["tiff", "TIFF"], ["avif", "AVIF"]]), num("quality", "Quality", 92, 1, 100, "%")], { many: true }),
  T("img-watermark", "image", "Watermark image", "Add text to images.", IMG, [text("text", "Text", "DMCFS", "", 120), num("size", "Size", 8, 1, 50, "% of width"), num("opacity", "Opacity", 40, 5, 100, "%"), { key: "color", label: "Colour", type: "color", default: "#ffffff" }, sel("place", "Position", [["diagonal", "Diagonal"], ["center", "Centre"], ["bottom", "Bottom"]])], { many: true }),
  T("img-enhance", "image", "Enhance image", "Adjust contrast, sharpness, brightness and noise. Not for official documents.", IMG, [flag("normalize", "Improve contrast", true), flag("sharpen", "Sharpen", true), flag("denoise", "Reduce noise"), num("brightness", "Brightness", 100, 10, 300, "%"), num("saturation", "Saturation", 100, 0, 300, "%")], { many: true }),
  T("img-upscale", "image", "Enlarge image", "Resample to a larger size. This does not invent detail.", IMG, [sel("factor", "Scale", [["2", "2×"], ["3", "3×"], ["4", "4×"]])], { many: true }),
  T("img-blur", "image", "Hide regions", "Draw areas to blur or black out.", IMG, [sel("style", "Style", [["blur", "Strong blur"], ["black", "Black box"]])], { panel: "area" }),
  T("img-stitch", "image", "Stitch images", "Join images side by side or top to bottom.", IMG, [sel("direction", "Direction", [["vertical", "Top to bottom"], ["horizontal", "Side by side"]]), num("gap", "Gap", 0, 0, 500, "px")], { many: true, ordered: true }),
  T("img-scan", "image", "Clean up photo scan", "Remove shadows from photographed pages.", IMG, [sel("mode", "Result", [["grey", "Greyscale"], ["bw", "Black and white"]])], { many: true }),
  T("img-passport", "image", "Passport photos", "Make 300 DPI photos or a print sheet.", IMG, [sel("size", "Photo size", [["35x45", "35 × 45 mm (India)"], ["51x51", "2 × 2 inch"]]), sel("sheet", "Output", [["4x6", "4 × 6 inch sheet"], ["a4", "A4 sheet"], ["single", "Single photo"]]), num("count", "Copies", 8, 1, 60)], { panel: "area", single: true, optionalArea: true }),
];
const byId = new Map(TOOLS.map((t) => [t.id, t]));
const unit = (v, n) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < -0.5 || v > 1.5) V.arr(null, n);
  return v;
};
// A line runs in any direction, so its extent may be negative.
const span = (v) => (typeof v === "number" && Math.abs(v) <= 1 ? v : V.arr(null, "line"));
const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : "#111827");
const box = (b, i) => {
  if (!V.isPlainObject(b)) V.arr(null, "areas");
  return { page: V.intRange(b.page ?? 1, "page", 1, 100000), x: unit(b.x, "x"), y: unit(b.y, "y"), w: b.type === "line" ? span(b.w) : unit(b.w, "width"), h: b.type === "line" ? span(b.h) : unit(b.h, "height"), i };
};
const EDITS = ["text", "highlight", "underline", "rect", "ellipse", "line", "ink", "image", "note", "link"];
function edits(list) {
  let bytes = 0;
  return V.arr(list, "edits", 5000).map((o, i) => {
    const e = { ...box({ ...o, w: o.w ?? 0, h: o.h ?? 0 }, i), type: V.oneOf(o.type, "edit", EDITS), color: hex(o.color), opacity: Math.min(1, Math.max(0.05, Number(o.opacity) || 1)), stroke: Math.min(40, Math.max(0.25, Number(o.stroke) || 2)), size: Math.min(300, Math.max(4, Number(o.size) || 12)), bold: o.bold === true };
    if (["text", "note", "link"].includes(e.type)) e.text = V.str(o.text, "text", { max: 5000, allowEmpty: false });
    if (e.type === "ink") e.points = V.arr(o.points, "points", 20000).map((p) => [unit(p[0], "x"), unit(p[1], "y")]);
    if (e.type === "image") {
      e.data = V.str(o.data, "image", { max: 12e6 });
      if ((bytes += e.data.length) > 60e6) throw Error("The images in this document are too large.");
    }
    return e;
  });
}
function params(id, input = {}) {
  const t = byId.get(id);
  if (!t || t.app) throw Error("Unknown tool.");
  if (!V.isPlainObject(input)) throw Error("Invalid options.");
  const out = {};
  for (const f of t.fields) {
    const v = input[f.key] ?? f.default;
    if (f.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n) || n < f.min || n > f.max) throw Error(f.label + " must be between " + f.min + " and " + f.max + ".");
      out[f.key] = Math.round(n);
    } else if (f.type === "bool") out[f.key] = v === true;
    else if (f.type === "select") {
      out[f.key] = V.oneOf(String(v), f.label, f.options.map((o) => o[0]));
      if (f.key === "factor") out[f.key] = Number(v);
    } else if (f.type === "color") out[f.key] = hex(v);
    else if (f.type === "file") out[f.key] = V.absPath(v, f.label);
    else out[f.key] = V.str(v, f.label, { max: f.max || 500 });
  }
  if (id === "organize") out.plan = V.arr(input.plan, "pages", 20000).map((x) => ({ file: V.intRange(x.file, "file", 0, 999), page: V.intRange(x.page, "page", 1, 100000), rotate: V.oneOf(x.rotate || 0, "rotation", [0, 90, 180, 270]) }));
  if (t.panel === "area" || t.panel === "redact") out.boxes = V.arr(input.boxes || [], "areas", 5000).map(box);
  if (t.panel === "editor") out.objects = edits(input.objects || []);
  if (t.panel === "form") out.values = V.arr(input.values || [], "values", 5000).map((x) => ({ name: V.str(x.name, "field", { max: 500 }), value: typeof x.value === "boolean" ? x.value : V.str(x.value, "value", { max: 5000 }) }));
  if (t.panel === "fields") {
    const seen = new Set();
    out.fields = V.arr(input.fields || [], "fields", 1000).map((x, i) => {
      const name = V.str(x.name, "Field name", { max: 80, allowEmpty: false }).replace(/\./g, "_").trim();
      if (seen.has(name)) throw Error("Field names must be unique: " + name);
      seen.add(name);
      const kind = V.oneOf(x.kind, "field type", ["text", "date", "checkbox", "radio", "dropdown"]);
      const options = ["radio", "dropdown"].includes(kind) ? V.arr(x.options, "options", 100).map((o) => V.str(o, "option", { max: 100, allowEmpty: false })) : [];
      if (["radio", "dropdown"].includes(kind) && options.length < 2) throw Error("Add at least two options to " + name + ".");
      return { ...box(x, i), name, kind, options };
    });
    if (!out.fields.length) throw Error("Draw at least one field.");
  }
  return out;
}
// Steps that can run without drawing on a page.
const workflowTools = TOOLS.filter((t) => !t.panel && !t.app && !t.main && !t.readOnly && !t.fields.some((f) => ["file", "password"].includes(f.type))).map((t) => t.id);
module.exports = { TOOLS, GROUPS: G, byId, params, workflowTools, PDF, IMG, OFFICE };
