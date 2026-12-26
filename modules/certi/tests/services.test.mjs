import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { approveFolder, assertReportDestination, createState, readPdf, sanitizeRecords, scanPdfs, toEnvelope } from "../electron/lib/services.mjs";
import { AppError, assertSeparateFolders, isInside, resolveExistingInside } from "../electron/lib/pathGuard.mjs";
import { record } from "./helpers.mjs";

async function tree() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "certiscan-sv-")));
  const input = path.join(base, "in");
  const output = path.join(base, "out");
  await fs.mkdir(path.join(input, "sub", "deep"), { recursive: true });
  await fs.mkdir(output);
  await fs.writeFile(path.join(input, "a.pdf"), "%PDF-1.4 hello");
  await fs.writeFile(path.join(input, "sub", "b.PDF"), "%PDF-1.4 hello");
  await fs.writeFile(path.join(input, "sub", "deep", "c.pdf"), "%PDF-1.4 hello");
  await fs.writeFile(path.join(input, "sub", "notes.txt"), "text");
  await fs.writeFile(path.join(base, "secret.pdf"), "%PDF-1.4 SECRET");
  return { base, input, output };
}
const code = async (promise) => promise.then(() => null, (e) => e.code);

test("scan: recursive, PDFs only, relative ids, case-insensitive extension", async () => {
  const { input } = await tree();
  const state = createState();
  await approveFolder(state, "input", input);
  const res = await scanPdfs(state);
  assert.deepEqual(res.files.map((f) => f.relativePath).sort(), ["a.pdf", path.join("sub", "b.PDF"), path.join("sub", "deep", "c.pdf")].sort());
  assert.equal(res.total, 3);
});

test("scan without an approved folder fails with a structured code", async () => {
  assert.equal(await code(scanPdfs(createState())), "NO_INPUT");
});

test("read: valid PDF returns plain Uint8Array bytes", async () => {
  const { input } = await tree();
  const state = createState();
  await approveFolder(state, "input", input);
  const { bytes } = await readPdf(state, "a.pdf");
  assert.ok(bytes instanceof Uint8Array && !Buffer.isBuffer(bytes));
  assert.equal(Buffer.from(bytes).toString(), "%PDF-1.4 hello");
});

test("read: path traversal, absolute paths, NUL, non-pdf, missing are all rejected", async () => {
  const { base, input } = await tree();
  const state = createState();
  await approveFolder(state, "input", input);
  assert.equal(await code(readPdf(state, "../secret.pdf")), "PATH_OUTSIDE");
  assert.equal(await code(readPdf(state, path.join(base, "secret.pdf"))), "PATH_OUTSIDE");
  assert.equal(await code(readPdf(state, "sub/../../secret.pdf")), "PATH_OUTSIDE");
  assert.equal(await code(readPdf(state, "a.pdf\0.txt")), "NOT_PDF");
  assert.equal(await code(readPdf(state, "sub/notes.txt")), "NOT_PDF");
  assert.equal(await code(readPdf(state, "nope.pdf")), "NOT_FOUND");
  assert.equal(await code(readPdf(state, "C:\\Windows\\x.pdf")), "PATH_OUTSIDE");
  assert.equal(await code(readPdf(createState(), "a.pdf")), "NO_INPUT");
});

test("read: symlink that escapes the input folder is refused", async (t) => {
  const { base, input } = await tree();
  try {
    await fs.symlink(path.join(base, "secret.pdf"), path.join(input, "link.pdf"));
  } catch {
    return t.skip("symlinks not permitted here");
  }
  const state = createState();
  await approveFolder(state, "input", input);
  assert.equal(await code(readPdf(state, "link.pdf")), "PATH_OUTSIDE");
  assert.ok(!(await scanPdfs(state)).files.some((f) => f.originalName === "link.pdf"), "symlinks are not scanned");
});

test("read: empty and corrupt files get distinct, actionable codes", async () => {
  const { input } = await tree();
  await fs.writeFile(path.join(input, "empty.pdf"), "");
  await fs.writeFile(path.join(input, "corrupt.pdf"), "not a pdf at all");
  const state = createState();
  await approveFolder(state, "input", input);
  assert.equal(await code(readPdf(state, "empty.pdf")), "EMPTY");
  assert.equal(await code(readPdf(state, "corrupt.pdf")), "CORRUPT");
});

test("folder approval: output inside input / same folder rejected; non-folder rejected", async () => {
  const { input, output } = await tree();
  const state = createState();
  await approveFolder(state, "input", input);
  assert.equal(await code(approveFolder(state, "output", path.join(input, "sub"))), "FOLDERS_OVERLAP");
  assert.equal(await code(approveFolder(state, "output", input)), "FOLDERS_OVERLAP");
  assert.equal(await code(approveFolder(state, "output", path.join(input, "a.pdf"))), "NOT_A_FOLDER");
  assert.equal(await code(approveFolder(state, "output", "relative/path")), "INVALID_PATH");
  assert.equal(await code(approveFolder(state, "weird", output)), "INVALID_ARGUMENT");
  assert.equal(state.output, null, "failed approvals change nothing");
  await approveFolder(state, "output", output);
  assert.equal(state.output, output);
});

test("report destination: must be .xlsx, absolute, outside the input folder", async () => {
  const { input, output } = await tree();
  const state = createState();
  await approveFolder(state, "input", input);
  assert.equal(assertReportDestination(state, path.join(output, "r.xlsx")), path.join(output, "r.xlsx"));
  for (const bad of [path.join(input, "r.xlsx"), path.join(output, "r.txt"), "r.xlsx"]) {
    assert.throws(() => assertReportDestination(state, bad), (e) => e instanceof AppError);
  }
});

test("IPC envelope: AppError keeps its code; unexpected errors are wrapped; success wraps data", async () => {
  assert.deepEqual(await toEnvelope(async () => 42)(), { ok: true, data: 42 });
  const known = await toEnvelope(async () => { throw new AppError("PATH_OUTSIDE", "nope"); })();
  assert.deepEqual(known, { ok: false, error: { code: "PATH_OUTSIDE", message: "nope" } });
  const unknown = await toEnvelope(async () => { throw new Error("kaboom"); })();
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, "INTERNAL");
  assert.match(unknown.error.message, /kaboom/);
});

test("sanitizeRecords: whitelists keys, bounds sizes, rejects bad input", () => {
  assert.throws(() => sanitizeRecords("nope"), (e) => e.code === "INVALID_ARGUMENT");
  assert.throws(() => sanitizeRecords([null]), (e) => e.code === "INVALID_ARGUMENT");
  assert.throws(() => sanitizeRecords([{ originalName: "x" }]), (e) => e.code === "INVALID_ARGUMENT");
  const dirty = { ...record(), evil: "x", __proto__: { polluted: true }, originalName: "n".repeat(5000) };
  dirty.fields.studentName.value = "v".repeat(5000);
  const [clean] = sanitizeRecords([dirty]);
  assert.equal(clean.evil, undefined);
  assert.equal(clean.originalName.length, 500);
  assert.equal(clean.fields.studentName.value.length, 300);
  assert.equal(clean.fields.studentName.passes, 2);
});

test("isInside / resolveExistingInside basics", async () => {
  assert.equal(isInside("/a/b", "/a/b/c"), true);
  assert.equal(isInside("/a/b", "/a/b"), true);
  assert.equal(isInside("/a/b", "/a/bc"), false);
  assert.equal(isInside("/a/b", "/a/../x"), false);
  assert.throws(() => assertSeparateFolders("/a", "/a/out"), (e) => e.code === "FOLDERS_OVERLAP");
  const { input } = await tree();
  assert.equal(await code(resolveExistingInside(input, "")), "INVALID_PATH");
});
