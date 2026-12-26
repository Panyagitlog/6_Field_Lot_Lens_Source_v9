"use strict";
// The free built-in AI: one open model, downloaded once. No account, no key, no other program.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path");
const { start } = require("./child.cjs");
const { fetchFile } = require("./download.cjs");
const fail = (message, code = "AI") => Object.assign(Error(message), { code });
// Gemma 4 E2B by Google, Apache License 2.0. The file is public on Docker Hub. Its checksum is fixed here.
const MODEL = { name: "Gemma 4 E2B", show: "2.6", file: "gemma-4-e2b.gguf", size: 2620370976, sha256: "e531007218dfab990486a5de7676a6932d6ea8dea233d1f698d7c21cf8a16889", token: "https://auth.docker.io/token?service=registry.docker.io&scope=repository:ai/gemma4:pull", url: "https://registry-1.docker.io/v2/ai/gemma4/blobs/sha256:" };
/** The only addresses the download may use: the registry of Docker Hub and the storage it forwards to. */
const allowed = (address) => { try { const u = new URL(address); return u.protocol === "https:" && !u.port && /(^|\.)(docker\.io|docker\.com|r2\.cloudflarestorage\.com)$/.test(u.hostname); } catch { return false; } };
const IDLE = 10 * 60000;
function createLocal({ folder, fetch: get = globalThis.fetch, model = MODEL, worker = () => start("legal-ai-worker.cjs", { memory: 2048 }) }) {
  const file = path.join(folder, model.file), part = file + ".part", size = (f) => fs.statSync(f, { throwIfNoEntry: false })?.size || 0;
  let p = null, seq = 0, timer;
  const wait = new Map();
  function engine() {
    if (p) return p;
    const c = (p = worker());
    const gone = () => { if (p === c) p = null; for (const [id, w] of wait) if (w.c === c) { wait.delete(id); w.no(fail("The AI stopped. This computer may not have enough free memory. Close other programs, then try again.")); } };
    c.on("exit", gone); c.on("error", gone);
    c.on("message", (m) => { const w = wait.get(m.id); if (!w) return; wait.delete(m.id); if (m.error) w.no(fail(m.error.message || "The AI could not work. Close other programs, or delete the AI and download it again.", m.error.code)); else w.ok(m.result); });
    return c;
  }
  // The memory is given back when the AI is not used for ten minutes.
  const rest = () => { clearTimeout(timer); timer = setTimeout(() => { if (wait.size) rest(); else p?.kill(); }, IDLE); timer.unref(); };
  function request(body, signal) {
    if (signal?.aborted) return Promise.reject(fail("Stopped.", "CANCELLED"));
    rest();
    const c = engine(), id = ++seq, stop = () => c.connected && c.send({ stop: id });
    signal?.addEventListener("abort", stop, { once: true });
    return new Promise((ok, no) => { wait.set(id, { ok, no, c }); c.send({ id, ...body }, (e) => { if (e && wait.delete(id)) no(fail("The AI could not be started. Try again.")); }); }).finally(() => signal?.removeEventListener("abort", stop));
  }
  const installed = () => size(file) === model.size;
  return {
    model, installed,
    ask: ({ limit = 2600, system, user, schema, signal }) => request({ ask: { file, system, user, schema, limit } }, signal),
    warm: () => { if (installed()) request({ warm: file }).catch(() => {}); },
    async download({ signal, progress = () => {} }) {
      await fetchFile({ part, size: model.size, sha256: model.sha256, spare: 5e8, get, signal, progress, pause: model.pause, fail,
        request: async (signal) => ({ url: model.url + model.sha256, headers: { authorization: "Bearer " + (await (await get(model.token, { signal, credentials: "omit" })).json()).token } }) });
      await fsp.rename(part, file);
    },
    /** Windows keeps an open file locked, so the AI is closed first. */
    async remove() { if (p) { const c = p; await new Promise((ok) => { c.once("exit", ok); c.kill(); }); } await fsp.rm(file, { force: true }); await fsp.rm(part, { force: true }); },
    stop: () => p?.kill(),
  };
}
module.exports = { createLocal, MODEL, allowed };
