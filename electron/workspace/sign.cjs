"use strict";
// Certificate signatures (PKCS#7 detached) and validation. Visual signatures are separate and carry no proof.
const crypto = require("node:crypto");
const forge = require("node-forge");
const U = require("./pdfutil.cjs");
const { fail } = require("./engines.cjs");
function parseP12(buffer, password) {
  try {
    const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(buffer.toString("latin1")), false, password);
    const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
    return bags.map((b) => b.cert).filter(Boolean);
  } catch {
    throw fail("The certificate file or its password is not correct.", "CERTIFICATE");
  }
}
const cn = (c) => c?.subject.getField("CN")?.value || "Unknown";
function verifySignatures(bytes) {
  const text = bytes.toString("latin1"),
    out = [];
  for (const m of text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)) {
    const [a, b, c, d] = m.slice(1).map(Number),
      r = { signer: "Unknown", integrity: "Invalid", signature: "Invalid", covers: false, signed: "", certificate: "" };
    out.push(r);
    try {
      if (a !== 0 || c <= b || c + d > bytes.length) throw 0;
      r.covers = c + d === bytes.length;
      const hex = text.slice(b, c).replace(/[<>\s]/g, "");
      const der = Buffer.from(hex, "hex").toString("latin1");
      const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(der, { parseAllBytes: false }));
      const cap = p7.rawCapture,
        attrs = cap.authenticatedAttributes,
        alg = { [forge.pki.oids.sha256]: "sha256", [forge.pki.oids.sha1]: "sha1", [forge.pki.oids.sha384]: "sha384", [forge.pki.oids.sha512]: "sha512" }[forge.asn1.derToOid(cap.digestAlgorithm)];
      if (!alg) throw 0;
      const digest = crypto.createHash(alg).update(bytes.subarray(a, a + b)).update(bytes.subarray(c, c + d)).digest("latin1");
      const get = (oid) => attrs?.find((x) => forge.asn1.derToOid(x.value[0].value) === oid)?.value[1].value[0];
      r.integrity = attrs && get(forge.pki.oids.messageDigest)?.value === digest ? "Unchanged since signing" : "Modified after signing";
      const time = get(forge.pki.oids.signingTime);
      if (time) r.signed = (time.type === forge.asn1.Type.UTCTIME ? forge.asn1.utcTimeToDate(time.value) : forge.asn1.generalizedTimeToDate(time.value)).toISOString();
      const set = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs),
        signed = Buffer.from(forge.asn1.toDer(set).getBytes(), "latin1");
      const cert = p7.certificates.find((x) => {
        try {
          return crypto.verify(alg, signed, forge.pki.certificateToPem(x), Buffer.from(cap.signature, "latin1"));
        } catch {
          return false;
        }
      });
      if (cert) {
        r.signature = "Valid";
        r.signer = cn(cert);
        const now = new Date(),
          self = cert.isIssuer(cert);
        r.certificate = (now < cert.validity.notBefore || now > cert.validity.notAfter ? "Expired or not yet valid" : "Valid until " + cert.validity.notAfter.toISOString().slice(0, 10)) + (self ? ", self-signed" : ", issued by " + (cert.issuer.getField("CN")?.value || "unknown"));
      }
    } catch {
      /* Fields keep their failing defaults. */
    }
  }
  return out;
}
const ops = ({ eachPdf, read, stem }) => ({
  sign: ({ files, p, ctx }) =>
    eachPdf(ctx, files, async (f) => {
      const p12 = await read(p.certificate),
        certs = parseP12(p12, p.password);
      const { pdflibAddPlaceholder } = require("@signpdf/placeholder-pdf-lib"),
        { SignPdf } = require("@signpdf/signpdf"),
        { P12Signer } = require("@signpdf/signer-p12");
      const doc = await U.load(await read(f));
      if (U.isSigned(doc)) throw fail("This PDF is already signed. Adding another signature here would break it.", "SIGNED");
      pdflibAddPlaceholder({ pdfDoc: doc, reason: p.reason || "Approved", contactInfo: "", name: cn(certs[0]), location: p.location || "", signatureLength: 16384 });
      const ready = Buffer.from(await doc.save({ useObjectStreams: false }));
      const out = await new SignPdf().sign(ready, new P12Signer(p12, { passphrase: p.password }));
      const [v] = verifySignatures(out);
      if (v?.signature !== "Valid" || !v.integrity.startsWith("Unchanged")) throw fail("The signature could not be verified, so nothing was saved.", "SIGNATURE");
      return { out: await ctx.emit(stem(f) + "_signed", ".pdf", out), note: "Signed by " + v.signer + ". " + v.certificate };
    }),
  async "verify-signature"({ files }) {
    const rows = [];
    for (const f of files) {
      const list = verifySignatures(await read(f)),
        name = require("node:path").basename(f);
      if (!list.length) rows.push([name, "No digital signature", "", "", "", ""]);
      for (const s of list) rows.push([name, s.signer, s.signature, s.integrity + (s.covers ? "" : ". Content was added after this signature"), s.certificate, s.signed]);
    }
    return { summary: rows.filter((r) => r[2] === "Valid").length + " valid signatures", headers: ["File", "Signer", "Signature", "Document", "Certificate", "Signed at"], rows, notes: ["This checks the mathematics of the signature. It does not confirm the issuer against a trusted list or check revocation."] };
  },
});
module.exports = { ops, verifySignatures, parseP12 };
