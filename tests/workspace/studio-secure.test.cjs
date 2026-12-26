"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { PDFDocument, degrees } = require("pdf-lib"), sharp = require("sharp"), forge = require("node-forge");
const { temp, letter, tool, job, AADHAAR } = require("./helpers.cjs");
const E = require("../../electron/workspace/engines.cjs"), T = require("../../electron/workspace/tools.cjs");
const put = (d, n, b) => { const f = path.join(d, n); fs.writeFileSync(f, b); return f; };
const text = async (f, password) => (await E.pdfText(fs.readFileSync(f), { password })).pages;
const one = async (id, files, p) => { const r = await tool(id, [files].flat(), p, temp("out")); assert.equal(r.outputs.length, 1, id); return Object.assign(r, { f: r.outputs[0] }); };
const p12 = (() => { const k = forge.pki.rsa.generateKeyPair(2048), c = forge.pki.createCertificate(); c.publicKey = k.publicKey; c.serialNumber = "01"; c.validity.notBefore = new Date(Date.now() - 1e8); c.validity.notAfter = new Date(Date.now() + 1e10); const a = [{ name: "commonName", value: "Test Signer" }]; c.setSubject(a); c.setIssuer(a); c.sign(k.privateKey, forge.md.sha256.create()); return put(temp(), "t.p12", Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], "pw", { algorithm: "3des" })).getBytes(), "latin1")); })();
const render = async (f, n = 1, width = 900) => { const v = await E.openPdf(fs.readFileSync(f)); const r = await E.renderPage(v, n, { width }); const b = r.canvas.toBuffer("image/png"); await v.destroy(); return sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true }); };

test("editor: text, Marathi, shapes, ink, image, note and link land where they were drawn on any rotation", async () => {
  const png = "data:image/png;base64," + (await sharp({ create: { width: 40, height: 40, channels: 3, background: "#ff0000" } }).png().toBuffer()).toString("base64");
  for (const angle of [0, 90, 180, 270]) {
    const d = await PDFDocument.create(); d.addPage([600, 800]).setRotation(degrees(angle)); const f = put(temp(), "e.pdf", await d.save());
    const o = await one("annotate", f, { objects: [
      { type: "image", page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.1, data: png }, { type: "text", page: 1, x: 0.3, y: 0.3, text: "HELLO\nनमस्कार", size: 20 }, { type: "rect", page: 1, x: 0.5, y: 0.5, w: 0.2, h: 0.1, color: "#0000ff", stroke: 4 },
      { type: "highlight", page: 1, x: 0.7, y: 0.1, w: 0.2, h: 0.05, color: "#ffee00" }, { type: "ellipse", page: 1, x: 0.1, y: 0.7, w: 0.1, h: 0.1 }, { type: "line", page: 1, x: 0.1, y: 0.9, w: 0.5, h: 0 }, { type: "underline", page: 1, x: 0.1, y: 0.92, w: 0.5, h: 0.02 }, { type: "ink", page: 1, x: 0, y: 0, points: [[0.2, 0.2], [0.25, 0.25], [0.3, 0.2]] },
      { type: "note", page: 1, x: 0.9, y: 0.9, text: "टीप" }, { type: "link", page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.1, text: "https://example.com/a" }] });
    const { data, info } = await render(o.f), at = (x, y) => [...data.subarray((Math.round(y * info.height) * info.width + Math.round(x * info.width)) * 3).subarray(0, 3)];
    assert.deepEqual(at(0.15, 0.15), [255, 0, 0], "image at " + angle); const b = at(0.6, 0.5); assert.ok(b[2] > 200 && b[0] < 90, "rect at " + angle + " " + b); assert.ok(at(0.8, 0.125)[2] < 200, "highlight at " + angle);
    const t = (await text(o.f))[0]; assert.match(t, /HELLO/); assert.equal((await PDFDocument.load(fs.readFileSync(o.f))).getPage(0).node.Annots().size(), 2);
  }
  assert.throws(() => T.params("annotate", { objects: [{ type: "script", page: 1, x: 0, y: 0 }] }));
  const f = put(temp(), "l.pdf", await letter()); await assert.rejects(tool("annotate", [f], { objects: [{ type: "link", page: 1, x: 0, y: 0, w: 0.1, h: 0.1, text: "javascript:alert(1)" }] }, temp("out")), /https/);
});
test("watermark, numbering and bookmarks", async () => {
  const f = put(temp(), "w.pdf", await letter({ pages: 3 }));
  assert.match((await text((await one("watermark", f, { text: "गोपनीय DRAFT ₹500" })).f))[0], /DRAFT/); await assert.rejects(tool("watermark", [f], { text: "漢字" }, temp("out")), /fonts do not support/); const n = await text((await one("numbering", f, { footer: "Page {page} of {pages}", header: "{file}", start: 5 })).f); assert.match(n[2], /Page 7 of 7/); assert.match(n[0], /^\s*w/);
  const v = await E.openPdf(fs.readFileSync((await one("bookmarks", f, { list: "1 | पहिले\n3 | End" })).f)); assert.deepEqual((await v.getOutline()).map((o) => o.title), ["पहिले", "End"]); await v.destroy();
  await assert.rejects(tool("bookmarks", [f], { list: "9 | X" }, temp("out")), /missing page/);
});
test("protect with AES-256, then unlock only with the right password", async () => {
  const f = put(temp(), "p.pdf", await letter()), o = await one("protect", f, { password: "नमस्ते-9", owner: "own", copy: false }), raw = fs.readFileSync(o.f);
  assert.ok(raw.includes("/AESV3")); await assert.rejects(E.openPdf(raw), { code: "PASSWORD" });
  await assert.rejects(tool("unlock", [o.f], { password: "wrong" }, temp("out")), /password is not correct/i); assert.match((await text((await one("unlock", o.f, { password: "नमस्ते-9" })).f))[0], /DMCFSJU90001/);
  await assert.rejects(tool("protect", [f], {}, temp("out")), /Enter a password/);
});
test("redaction removes the underlying text, images and objects", async () => {
  const f = put(temp(), "r.pdf", await letter({ pages: 2 })), o = await one("redact", f, { boxes: [{ page: 1, x: 0.08, y: 0.14, w: 0.6, h: 0.06 }] }), raw = fs.readFileSync(o.f);
  const t = await text(o.f); assert.equal(t[0].trim(), ""); assert.match(t[1], /DMCFSJU90001/);
  const plain = (await E.qpdf({ "in.pdf": raw }, ["@in.pdf", "--stream-data=uncompress", "--object-streams=disable", "@out.pdf"])).bytes.toString("latin1"); assert.equal(plain.split("2345 6789").length - 1 <= 1, true); assert.ok(!/Page marker 1\b/.test(plain));
  const { data, info } = await render(o.f), i = (Math.round(0.17 * info.height) * info.width + Math.round(0.3 * info.width)) * 3; assert.ok(data[i] < 12);
});
test("mask finds Aadhaar in text and in scans, keeps four digits, and verifies the result", async () => {
  const d = temp(), f = put(d, "m.pdf", await letter({ extra: ["PAN ABCPE1234F", "IFSC SBIN0001234"] }));
  const im = await tool("pdf-image", [f], { pages: "1", format: "png", dpi: 200 }, temp("out")), scan = (await one("images-pdf", im.outputs[0], { paper: "A4", margin: 0 })).f;
  const [s, a, b] = await Promise.all([tool("sensitive", [f, scan], { bank: true }, temp("out")), one("mask", f, {}), one("mask", scan, {})]);
  assert.deepEqual([...new Set(s.rows.map((r) => r[2]))].sort(), ["aadhaar", "bank", "pan"]); assert.equal(new Set(s.rows.map((r) => r[0])).size, 2); assert.ok(!JSON.stringify(s).includes("2345"), "values are not reported");
  for (const x of [a, b]) { const o = await one("ocr", x.f, {}); const t = (await text(o.f)).join(" "); assert.ok(!/2345/.test(t), t); assert.ok(!t.includes("ABCPE1234F")); assert.match(t, /DMCFSJU90001/); assert.match(t, /0124/); }
  assert.ok(AADHAAR);
});
test("digital signature: sign, validate, detect tampering, refuse edits to signed files", async () => {
  const f = put(temp(), "s.pdf", await letter({ pages: 2 })), o = await one("sign", f, { certificate: p12, password: "pw", reason: "Approved" });
  const [v] = (await tool("verify-signature", [o.f], {}, temp("out"))).rows; assert.equal(v[1], "Test Signer"); assert.equal(v[2], "Valid"); assert.equal(v[3], "Unchanged since signing"); assert.match(v[4], /self-signed/);
  const raw = fs.readFileSync(o.f), i = raw.indexOf("/MediaBox"); const bad = Buffer.from(raw); bad[i + 12] ^= 1; const [t] = (await tool("verify-signature", [put(temp(), "t.pdf", bad)], {}, temp("out"))).rows; assert.equal(t[3], "Modified after signing");
  const [ap] = (await tool("verify-signature", [put(temp(), "a.pdf", Buffer.concat([raw, Buffer.from("\n%x\n")]))], {}, temp("out"))).rows; assert.match(ap[3], /Content was added after/);
  await assert.rejects(tool("sign", [f], { certificate: p12, password: "no" }, temp("out")), /password/); await assert.rejects(tool("sign", [o.f], { certificate: p12, password: "pw" }, temp("out")), /already signed/);
  await assert.rejects(tool("flatten", [o.f], {}, temp("out")), /signed/);
  const c = await job({ type: "compress", files: [o.f], options: { mode: "lossless" }, output: temp("out") }); assert.equal(c.items[0].status, "skipped"); assert.match(c.items[0].note, /signature/);
});
test("forms: create, fill with Marathi, extract, flatten", async () => {
  const f = put(temp(), "f.pdf", await letter()), box = (y) => ({ page: 1, x: 0.1, y, w: 0.4, h: 0.05 });
  const c = await one("form-create", f, { fields: [{ name: "name", kind: "text", ...box(0.5) }, { name: "ok", kind: "checkbox", ...box(0.6) }, { name: "g", kind: "radio", options: ["A", "B"], ...box(0.7) }, { name: "c", kind: "dropdown", options: ["Pune", "Nashik"], ...box(0.8) }, { name: "d", kind: "date", ...box(0.9) }] });
  const l = await one("form-fill", c.f, { values: [{ name: "name", value: "अर्जुन" }, { name: "ok", value: true }, { name: "g", value: "B" }, { name: "c", value: "Nashik" }, { name: "d", value: "05/03/2026" }] });
  const x = await one("form-extract", l.f, {}); assert.deepEqual(x.rows.map((r) => r.slice(1)), [["name", "text", "अर्जुन"], ["ok", "checkbox", "true"], ["g", "radio", "B"], ["c", "dropdown", "Nashik"], ["d", "text", "05/03/2026"]]);
  const z = await one("form-fill", c.f, { flatten: true, values: [{ name: "name", value: "ARJUN" }] }); assert.equal((await PDFDocument.load(fs.readFileSync(z.f))).getForm().getFields().length, 0); assert.match((await text(z.f))[0], /ARJUN/);
  assert.throws(() => T.params("form-create", { fields: [{ name: "a", kind: "text", ...box(0) }, { name: "a", kind: "text", ...box(0) }] }), /unique/);
});
