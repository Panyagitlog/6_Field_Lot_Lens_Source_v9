"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { EventEmitter } = require("node:events");
const { createLocal, MODEL } = require("../../electron/workspace/legal-local.cjs"), { analyse } = require("../../electron/workspace/legal-engine.cjs"), R = require("./registry-double.cjs"), { temp } = require("./helpers.cjs");
async function up(o) { const s = await R.serve(o), folder = temp("ai"); return { s, folder, l: createLocal({ folder, model: s.model }), files: () => fs.readdirSync(folder) }; }

test("the AI is downloaded, checked and ready", async () => { const x = await up(), seen = []; assert.equal(x.l.installed(), false); await x.l.download({ progress: (p) => seen.push(p.stage) }); assert.ok(x.l.installed()); assert.deepEqual(x.files(), ["test.gguf"]); assert.deepEqual(fs.readFileSync(path.join(x.folder, "test.gguf")), x.s.data); assert.equal(x.s.calls[0].auth, "Bearer t1"); assert.equal(seen.at(-1), "Checking the file"); await x.l.remove(); assert.equal(x.l.installed(), false); x.s.close(); });
test("a broken connection continues where it stopped", async () => { const x = await up({ breaks: 2 }); await x.l.download({}); assert.ok(x.l.installed()); assert.equal(x.s.calls.length, 3); assert.match(x.s.calls[2].range, /^bytes=\d{5,}-$/); assert.deepEqual(fs.readFileSync(path.join(x.folder, "test.gguf")), x.s.data); x.s.close(); });
test("a changed file is deleted and never used", async () => { const x = await up({ expect: Buffer.from("other") }); await assert.rejects(x.l.download({}), /damaged/); assert.deepEqual(x.files(), []); assert.equal(x.l.installed(), false); x.s.close(); });
test("cancel keeps the part, and the next download continues it", async () => { const x = await up({ wait: 20 }), c = new AbortController(); await assert.rejects(x.l.download({ signal: c.signal, progress: (p) => p.done >= 0 && x.s.calls.length && setTimeout(() => c.abort(), 60) }), { code: "CANCELLED" }); assert.deepEqual(x.files(), ["test.gguf.part"]); await x.l.download({}); assert.notEqual(x.s.calls.at(-1).range, ""); assert.ok(x.l.installed()); x.s.close(); });
test("no connection and a busy service give a clear reason", async () => { const x = await up({ status: 500 }); await assert.rejects(x.l.download({}), /internet connection/); x.s.close(); const y = await up({ status: 429 }); await assert.rejects(y.l.download({}), /busy/); y.s.close(); });
test("an AI process that ends is reported, and the next request starts a new one", async () => {
  let n = 0; const l = createLocal({ folder: temp("ai"), worker: () => { n++; const p = new EventEmitter(); p.connected = true; p.kill = () => p.emit("exit"); p.send = (m, f) => { f?.(); if (n === 1) setImmediate(() => p.emit("exit", 1)); else setImmediate(() => p.emit("message", { id: m.id, result: { ok: 1 } })); }; return p; } });
  await assert.rejects(l.ask({}), /memory/); assert.deepEqual(await l.ask({}), { ok: 1 }); assert.equal(n, 2); l.stop();
});
test("the engine does not start with a damaged file, and says so", async () => { const folder = temp("ai"); fs.writeFileSync(path.join(folder, MODEL.file), "no model"); const l = createLocal({ folder }); await assert.rejects(l.ask({ system: "a", user: "b", schema: { type: "object", properties: {} } }), /could not work|stopped/); l.stop(); });
// Set LOTLENS_MODEL to a folder with the downloaded model to test the real AI.
test("the real AI proves findings from a contract", { skip: !process.env.LOTLENS_MODEL && "LOTLENS_MODEL is not set", timeout: 280000 }, async () => {
  const l = createLocal({ folder: process.env.LOTLENS_MODEL }), r = await analyse({ pages: [fs.readFileSync(path.join(__dirname, "sample-contract.txt"), "utf8")], kind: "risk", model: "builtin", ai: l }); l.stop();
  console.log(r.findings.map((f) => f.risk + ": " + f.topic + " | " + f.quote).join("\n") + "\n" + r.summary.text); assert.ok(r.findings.length >= 3); assert.ok(r.summary.text); assert.ok(r.findings.some((f) => /unlimited|any time without cause|without any upper limit|without giving reasons/.test(f.quote)));
});

test("the download may use only the addresses of Docker Hub", () => {
  const { MODEL, allowed } = require("../../electron/workspace/legal-local.cjs");
  for (const u of [MODEL.token, MODEL.url + MODEL.sha256, "https://production.cloudflare.docker.com/x", "https://a.b.r2.cloudflarestorage.com/x"]) assert.equal(allowed(u), true, u);
  for (const u of ["http://auth.docker.io/", "https://auth.docker.io.evil.com/", "https://evildocker.io/", "https://auth.docker.io:8443/", "https://example.com/?docker.io", "file:///etc/passwd", "x"]) assert.equal(allowed(u), false, u);
});
