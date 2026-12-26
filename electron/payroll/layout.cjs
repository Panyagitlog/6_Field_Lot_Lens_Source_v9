"use strict";
// Baselines and rule coordinates in points, measured from the supplied Crystal Reports form.
const { words, months, masked } = require("./rules.cjs");
const fs = require("node:fs"),
  path = require("node:path");
let defaultImage;
const original = () =>
  (defaultImage ??= fs.readFileSync(path.join(__dirname, "print.png")));
const money = (n) => (n == null ? "" : (n / 100).toFixed(2));
const period = (s) => {
  const [y, m, d] = s.split("-");
  return d + "-" + months[Number(m) - 1] + "-" + y;
};
function layout(r, privateView = false) {
  if (r.status !== "Ready")
    throw Error("Resolve this record before preview or export.");
  const texts = [],
    boxes = [
      [28.3, 84.1, 569.7, 197.2],
      [334.6, 199.6, 570, 211.05],
      [28.65, 199.6, 331.25, 211.05],
      [28.65, 210.8, 331.25, 290.8],
      [334.6, 210.8, 570.1, 290.8],
      [28.65, 292.9, 331.25, 305.9],
      [334.6, 292.9, 570, 305.9],
      [400, 306.2, 570, 319.2],
    ];
  const lines = [
    [28.5, 70.2, 572.4, 70.2, 1.5],
    [222.1, 210.3, 222.1, 291, 1],
    [274.6, 210.3, 274.6, 291, 1],
    [515.25, 210.3, 515.25, 291, 1],
    [24, 352.6, 570.3, 352.6, 0.35],
  ];
  const t = (x, y, s, size = 6.6, bold = false, max = 180, right = false) => {
    if (s !== "" && s != null)
      texts.push({
        x,
        y,
        s: String(s).replace(/\s+/g, " "),
        size,
        bold,
        max,
        right,
      });
  };
  t(118.1, 31.95, r.company, 9.95, true, 445);
  const address = r.address.split(/\r?\n/);
  t(118.1, 46.1, address[0], 6.6, false, 448);
  t(118.1, 58, address.slice(1).join(" "), 6.6, false, 448);
  t(113.85, 75.2, "Stipend", 7.45, true);
  t(216, 79.45, "Stipend Statement for the Period From", 6.6, true);
  t(395.3, 79.7, period(r.from), 6.6, true);
  t(470.2, 79.75, "To", 6.6, true);
  t(486.3, 79.7, period(r.to), 6.6, true);
  for (const [y, k, v] of [
    [95.15, "Trainee Name", r.name],
    [107.05, "Client Name", r.client],
    [118.25, "Site Name", r.site],
    [130.15, "DOJ", r.doj.split("-").reverse().join("/")],
    [140.65, "Month Days", Number(r.days).toFixed(2)],
    [151.85, "Payable Days", Number(r.paid).toFixed(2)],
  ]) {
    t(35.5, y, k);
    t(104.8, y, ":");
    t(112.5, y - 0.05, v, 6.6, false, 209);
  }
  for (const [y, k, key] of [
    [95.15, "Code", "code"],
    [140.65, "Designation", "designation"],
    [151.15, "PAN", "pan"],
    [163.45, "Aadhar No.", "aadhaar"],
  ]) {
    t(329.5, y, k);
    t(384.1, y, ":");
    t(
      395.3,
      y - 0.05,
      privateView ? masked(key, r[key]) : r[key],
      6.6,
      false,
      169,
    );
  }
  for (const [x, k] of [
    [109.45, "Earnings"],
    [247.6, "Payable"],
    [302.7, "Earned"],
    [410.2, "Deductions"],
    [543.75, "Amount"],
  ])
    t(x, 208.3, k, 5.8, true);
  r.adds.forEach(([k, p, a], i) => {
    let y = 218.8 + i * 10;
    t(32.5, y, k, 5.8, false, 187);
    t(272, y, money(p), 5.8, false, 47, true);
    t(328.7, y, money(a), 5.8, false, 50, true);
  });
  r.subs.forEach(([k, d], i) => {
    let y = 218.8 + i * 10;
    t(337, y, k, 5.8, false, 175);
    t(567.4, y, money(d), 5.8, false, 48, true);
  });
  t(174, 300.9, "Total Earnings", 5.8, true);
  t(450.55, 300.9, "Total Deductions", 5.8, true);
  t(452.6, 314.2, "Net Pay Amount", 5.8, true);
  t(271.5, 300.85, money(r.payable), 5.8, true, 47, true);
  t(328.9, 300.85, money(r.earned), 5.8, true, 50, true);
  t(567.6, 302.25, money(r.deductions), 5.8, true, 48, true);
  t(567.6, 314.85, money(r.net), 5.8, true, 48, true);
  t(31.3, 316.95, words(r.net), 5.8, true, 363);
  t(
    29.9,
    347.4,
    "This is computer generated advice and does not require signature",
    4.95,
    false,
    520,
  );
  return { boxes, lines, texts };
}
const xml = (s) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
function svg(r, logos = {}, privacy = true) {
  const { boxes, lines, texts } = layout(r, privacy);
  const img = logos[r.logo] || original();
  const code =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 841" width="1190" height="1682"><rect width="595" height="841" fill="white"/><image href="data:image/' +
    (img[0] === 255 ? "jpeg" : "png") +
    ";base64," +
    img.toString("base64") +
    '" x="34.8" y="17.1" width="77" height="48.3"/><g fill="none" stroke="black">' +
    boxes
      .map(
        ([x, y, u, v]) =>
          '<rect x="' +
          x +
          '" y="' +
          y +
          '" width="' +
          (u - x) +
          '" height="' +
          (v - y) +
          '"/>',
      )
      .join("") +
    lines
      .map(
        ([x, y, u, v, w]) =>
          '<path d="M' +
          x +
          " " +
          y +
          " L" +
          u +
          " " +
          v +
          '" stroke-width="' +
          w +
          '"/>',
      )
      .join("") +
    '</g><rect x="83.1" y="66.1" width="93.45" height="11.2" fill="white"/><g font-family="Verdana, DejaVu Sans, Arial, sans-serif">' +
    texts
      .map(
        ({ x, y, s, size, bold, max, right }) =>
          '<text x="' +
          x +
          '" y="' +
          y +
          '" text-anchor="' +
          (right ? "end" : "start") +
          '" font-size="' +
          Math.min(size, max / Math.max(1, s.length * (bold ? 0.69 : 0.61))) +
          '" font-weight="' +
          (bold ? 700 : 400) +
          '">' +
          xml(s) +
          "</text>",
      )
      .join("") +
    "</g></svg>";
  return "data:image/svg+xml;base64," + Buffer.from(code).toString("base64");
}
const fontsDir =
  process.platform === "win32"
    ? path.join(process.env.WINDIR || process.env.SystemRoot || "", "Fonts")
    : null;
function face(bold) {
  const f =
    fontsDir && path.join(fontsDir, bold ? "verdanab.ttf" : "verdana.ttf");
  return f && fs.existsSync(f) ? f : bold ? "Helvetica-Bold" : "Helvetica";
}
const faces = [face(false), face(true)];
function document() {
  const Pdf = require("pdfkit");
  const doc = new Pdf({
    autoFirstPage: false,
    margin: 0,
    compress: true,
    info: { Title: "Stipend statement", Author: "DMCFS" },
  });
  const images = new Map();
  function page(r, logos = {}) {
    const { boxes, lines, texts } = layout(r);
    doc.addPage({ size: [595, 841], margin: 0 });
    if (!images.has(r.logo))
      images.set(r.logo, doc.openImage(logos[r.logo] || original()));
    doc.image(images.get(r.logo), 34.8, 17.1, {
      fit: [77, 48.3],
      align: "center",
      valign: "center",
    });
    doc.lineWidth(1);
    for (const [x, y, u, v] of boxes) doc.rect(x, y, u - x, v - y).stroke();
    for (const [x, y, u, v, w] of lines)
      doc.lineWidth(w).moveTo(x, y).lineTo(u, v).stroke();
    doc.rect(83.1, 66.1, 93.45, 11.2).fill("white").fillColor("black");
    for (const { s, x, y, size, bold, max, right } of texts) {
      const font = /[\u0900-\u097F]/.test(s)
        ? path.join(__dirname, "NotoSansDevanagari-Regular.ttf")
        : faces[+bold];
      doc.font(font).fontSize(size);
      const width = doc.widthOfString(s);
      const scale = Math.min(
        max / Math.max(width, 0.001),
        font.startsWith("Helvetica") ? 1.1 : 1,
      );
      doc
        .save()
        .translate(x - (right ? width * scale : 0), y)
        .scale(scale, 1)
        .text(s, 0, 0, { lineBreak: false, baseline: "alphabetic" })
        .restore();
    }
  }
  return { doc, page };
}
module.exports = { document, svg, layout, faces };
