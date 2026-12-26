"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const sharp = require("sharp"), JSZip = require("jszip");
const { temp, photo, letter, job } = require("./helpers.cjs");
const { optimiseJpeg } = require("../../electron/workspace/jpeg.cjs");
const { capabilities, exec } = require("../../electron/workspace/engines.cjs");
const { detect } = require("../../electron/workspace/detect.cjs");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const run = (files, options, output = temp("out")) => job({ type: "compress", files, options, output });
const put = (dir, n, b) => { const f = path.join(dir, n); fs.writeFileSync(f, b); return f; };

test("JPEG optimiser keeps every decoded pixel for colour, grey, subsampling and restart markers", async () => {
  for (const [label, o] of [["420", { quality: 88 }], ["444", { quality: 92, chromaSubsampling: "4:4:4" }], ["odd", { quality: 80 }]]) {
    const img = await photo(label === "odd" ? 641 : 640, 479);
    const src = await img.jpeg({ ...o, optimiseCoding: false }).toBuffer(), out = optimiseJpeg(src);
    assert.ok(out && out.length < src.length, label);
    assert.ok((await sharp(src).raw().toBuffer()).equals(await sharp(out).raw().toBuffer()), label + " pixels");
  }
  const grey = await (await photo(300, 200)).greyscale().jpeg({ optimiseCoding: false }).toBuffer(), g = optimiseJpeg(grey);
  assert.ok((await sharp(grey).raw().toBuffer()).equals(await sharp(g).raw().toBuffer()));
  assert.equal(optimiseJpeg(await (await photo(300, 200)).jpeg({ progressive: true }).toBuffer()), null);
  if (capabilities().ffmpeg) {
    const d = temp(), p = put(d, "a.png", await (await photo(640, 480)).png().toBuffer()), f = path.join(d, "r.jpg");
    await exec("ffmpeg", ["-v", "error", "-i", p, "-huffman", "default", "-slices", "4", f]);
    const src = fs.readFileSync(f), out = optimiseJpeg(src);
    if (out) assert.ok((await sharp(src).raw().toBuffer()).equals(await sharp(out).raw().toBuffer()));
  }
});
test("lossless mode: PDF, PNG, JPEG, BMP, TIFF, DOCX, ZIP, GZIP and originals untouched", async () => {
  const d = temp(), z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>"); z.file("word/document.xml", "<w>" + "text ".repeat(5000) + "</w>"); z.file("word/vbaProject.bin", crypto.randomBytes(500)); z.file("word/media/image1.png", await (await photo(400, 300)).png({ compressionLevel: 1 }).toBuffer());
  const zip = new JSZip(); zip.file("मराठी/नाव.txt", "नमस्कार ".repeat(900)); zip.file("b.csv", "1,2,3\n".repeat(900));
  const bmp = (() => { const w = 64, h = 48, b = Buffer.alloc(54 + w * h * 3, 90); b.fill(0, 0, 54); b.write("BM"); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(0, 6); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); return b; })();
  const files = [
    put(d, "letters.pdf", await letter({ pages: 4, photos: 1 })), put(d, "p.png", await (await photo(500, 400)).png({ compressionLevel: 2 }).toBuffer()), put(d, "p.jpg", await (await photo()).jpeg({ optimiseCoding: false }).withMetadata({ density: 300 }).toBuffer()),
    put(d, "p.bmp", bmp), put(d, "p.tif", await (await photo(300, 200)).tiff({ compression: "none" }).toBuffer()), put(d, "d.docx", await z.generateAsync({ type: "nodebuffer", compression: "STORE" })), put(d, "z.zip", await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 1 } })), put(d, "g.gz", require("node:zlib").gzipSync("hello ".repeat(9000), { level: 1 })),
  ];
  const before = files.map((f) => sha(fs.readFileSync(f)));
  const r = await run(files, { mode: "lossless" });
  for (const x of r.items) { assert.equal(x.status, "optimised", x.name + ": " + x.note); assert.ok(x.after < x.before); assert.ok(x.checks.every((c) => c.ok)); assert.equal(x.lossy, false); assert.equal(fs.statSync(x.out).size, x.after); }
  files.forEach((f, i) => assert.equal(sha(fs.readFileSync(f)), before[i]));
  const back = await JSZip.loadAsync(fs.readFileSync(r.items[5].out));
  assert.equal(sha(await back.file("word/vbaProject.bin").async("nodebuffer")), sha(await z.file("word/vbaProject.bin").async("nodebuffer")));
  assert.ok((await JSZip.loadAsync(fs.readFileSync(r.items[6].out))).file("मराठी/नाव.txt"));
});
test("target size: lossless first, then an honest miss, then success only with approval", async () => {
  const f = put(temp(), "scan.pdf", await letter({ pages: 3, photos: 1 })), target = 60 * 1024;
  const [a] = (await run([f], { mode: "target", target, scope: "each", approveLossy: false })).items;
  assert.equal(a.status, "target-missed"); assert.equal(a.lossy, false); assert.match(a.note, /quality reduction/i);
  const [b] = (await run([f], { mode: "target", target, scope: "each", approveLossy: true })).items;
  assert.equal(b.status, "target-met", b.note); assert.equal(b.lossy, true); assert.ok(b.after <= target);
  const [c] = (await run([f], { mode: "target", target: 900, scope: "each", approveLossy: true })).items;
  assert.equal(c.status, "target-missed"); assert.ok(c.after < c.before);
  const [e] = (await run([f], { mode: "target", target: 50e6, scope: "each" })).items;
  assert.equal(e.status, "target-met"); assert.equal(e.out, undefined);
});
test("combined target is shared across files", async () => {
  const d = temp(), files = await Promise.all([1, 2, 3].map(async (s) => put(d, s + ".jpg", await (await photo(1200, 900, s)).jpeg({ quality: 96 }).toBuffer())));
  const r = await run(files, { mode: "target", target: 300 * 1024, scope: "combined", approveLossy: true });
  assert.ok(r.after <= 300 * 1024, String(r.after)); assert.ok(r.items.every((x) => x.out));
});
test("archives extract to identical SHA-256 hashes, including folders and Unicode names", async () => {
  const d = temp(), sub = path.join(d, "फोल्डर"); fs.mkdirSync(sub);
  put(sub, "नाव.txt", "a".repeat(50000)); put(sub, "empty.txt", ""); const x = put(d, "x.bin", crypto.randomBytes(3000));
  for (const format of ["7z", "zip", "tar.zst"]) { const [i] = (await run([sub, x], { mode: "archive", format, name: "पॅक" })).items; assert.ok(i.checks.every((c) => c.ok), format); assert.ok(i.out.endsWith("." + format)); assert.ok(i.after < i.before, format); }
});
test("signed, encrypted, empty, corrupt and mislabelled files are handled safely", async () => {
  const d = temp(), E = require("../../electron/workspace/engines.cjs"), src = await letter();
  const enc = (await E.qpdf({ "in.pdf": src }, ["--encrypt", "--user-password=x", "--owner-password=y", "--bits=256", "--", "@in.pdf", "@out.pdf"])).bytes;
  const r = await run([put(d, "e.pdf", enc), put(d, "0.pdf", ""), put(d, "bad.pdf", "%PDF-1.7\nbroken"), put(d, "photo.txt", await (await photo(200, 200)).png({ compressionLevel: 0 }).toBuffer()), put(d, "r.dat", crypto.randomBytes(5000)), put(d, "bad.bmp", (() => { const b = Buffer.alloc(9270, 90); b.write("BM"); b.writeUInt32LE(0, 6); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(64, 18); b.writeInt32LE(48, 22); return b; })())], { mode: "lossless" });
  assert.deepEqual(r.items.map((x) => x.status), ["failed", "skipped", "failed", "optimised", "no-gain", "no-gain"]);
  assert.match(r.items[0].note, /password/i); assert.equal(r.items[3].kind, "png");
});
test("a job can be cancelled between files", async () => {
  const d = temp(), files = await Promise.all(Array.from({ length: 12 }, async (_, i) => put(d, i + ".pdf", await letter({ photos: 1 }))));
  const out = temp(), r = await job({ type: "compress", files, options: { mode: "lossless" }, output: out }, { onMessage: (m, w) => m.progress?.done === 1 && w.postMessage({ stop: true }) });
  assert.equal(r.stopped, true); assert.ok(r.items.length < 12); assert.ok(!fs.readdirSync(out).some((f) => f.endsWith(".part")));
});
test("audio and video", { skip: !capabilities().ffmpeg }, async () => {
  const d = temp(), w = path.join(d, "a.wav"), v = path.join(d, "v.mp4");
  await exec("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=440:d=4", "-ac", "2", w]);
  await exec("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x480:d=4", "-f", "lavfi", "-i", "sine=300:d=4", "-c:v", "libx264", "-crf", "14", "-c:a", "aac", v]);
  assert.equal((await detect(v)).kind, "mp4");
  const a = (await run([w, v], { mode: "lossless" })).items;
  assert.equal(a[0].status, "optimised"); assert.ok(a[0].out.endsWith(".flac")); assert.equal(a[1].status, "no-gain");
  const target = 220 * 1024, [b] = (await run([v], { mode: "target", target, scope: "each", approveLossy: true })).items;
  assert.equal(b.status, "target-met", b.note + b.after); assert.ok(b.lossy);
});
