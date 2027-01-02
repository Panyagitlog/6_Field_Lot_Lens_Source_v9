"use strict";
// Voice models of Vox Studio. Each address, size and checksum is fixed here. A model is data only: nothing from a download is executed.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), { pipeline } = require("node:stream/promises");
const { fetchFile, sizeOf } = require("./download.cjs");
const { start } = require("./child.cjs");
const fail = (message, code = "AI") => Object.assign(Error(message), { code });
const REL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/";
const whisper = (n) => ({ encoder: n + "-encoder.int8.onnx", decoder: n + "-decoder.int8.onnx", tokens: n + "-tokens.txt" });
const OPENVOICE = "https://huggingface.co/Hinotsuba/OpenVoice-ONNX-v2/resolve/74104c72661cc678d7ef1b743f05321d1756a5b4/";
const MODELS = {
  openvoice: { kind:"conversion", name:"OpenVoice V2", for:"Authorized speaker encoding and tone conversion on CPU", languages:"Language independent", license:"MIT", by:"MyShell.ai / Hinotsuba", memory:1, files:{encoder:"tone_extract.onnx", converter:"tone_color.onnx"}, parts:[
    {url:OPENVOICE+"tone_extract.onnx",size:3364792,sha256:"e91c2cb696e199d2519ed8b62ca6e3c8e42cb99ca13955dd6e188051486e681c"},
    {url:OPENVOICE+"tone_color.onnx",size:157196170,sha256:"896195b84b0cb87a828bb8cab06577e9c024356bc9727b1a8f4174154bc0affa"}
  ]},
  turbo: { kind: "listen", name: "Whisper large-v3-turbo", for: "Speech to text, best quality. Use it for Hindi, Marathi and mixed speech.", languages: "English, Hindi, Marathi and others", license: "MIT", by: "OpenAI", memory: 1.8, files: whisper("turbo"),
    parts: [{ url: "asr-models/sherpa-onnx-whisper-turbo.tar.bz2", size: 563790207, sha256: "b11acbbcd660b44a8e0df33724feb5aaa709cf65668f2823d59f656312544f22" }] },
  base: { kind: "listen", name: "Whisper base", for: "Speech to text for older computers. Fast, for clear English.", languages: "English", license: "MIT", by: "OpenAI", memory: 0.6, files: whisper("base"),
    parts: [{ url: "asr-models/sherpa-onnx-whisper-base.tar.bz2", size: 207557382, sha256: "911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de" }] },
  kokoro: { kind: "speak", name: "Kokoro 82M", for: "Text to speech with natural voices.", languages: "English, Hindi; Marathi with a Hindi voice", license: "Apache 2.0", by: "hexgrad", memory: 0.6, files: { model: "model.int8.onnx", voices: "voices.bin", tokens: "tokens.txt", lexicon: "lexicon-us-en.txt" },
    parts: [{ url: "tts-models/kokoro-int8-multi-lang-v1_0.tar.bz2", size: 132353410, sha256: "72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653" }] },
  speakers: { kind: "speakers", name: "Speaker detection", for: "Finds who speaks when in a recording.", languages: "Not tied to a language", license: "MIT and Apache 2.0", by: "CNRS and 3D-Speaker", memory: 1, files: { segment: "model.onnx", voice: "3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx" },
    parts: [{ url: "speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2", size: 6958444, sha256: "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488" }, { url: "speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx", size: 39593762, sha256: "f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498" }] },
  denoise: { kind: "denoise", name: "DPDFNet 2, 48 kHz", for: "Removes background noise from speech.", languages: "Not tied to a language", license: "Apache 2.0", by: "Ceva", memory: 0.3, files: { model: "dpdfnet2_48khz_hr.onnx" },
    parts: [{ url: "speech-enhancement-models/dpdfnet2_48khz_hr.onnx", size: 10596848, sha256: "0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928" }] },
};
/** Pinned OpenVoice files, sherpa-onnx releases and their download CDNs. */
const allowed = (address) => { try { const u = new URL(address); return u.protocol === "https:" && !u.port && !u.username && (address.startsWith(OPENVOICE) || u.hostname === "cas-bridge.xethub.hf.co" || u.hostname === "us.aws.cdn.hf.co" || (u.hostname === "github.com" && u.pathname.startsWith("/k2-fsa/sherpa-onnx/releases/download/")) || /^(release-assets|objects)\.githubusercontent\.com$/.test(u.hostname)); } catch { return false; } };
/** Takes only the named files out of an archive. Folders, links and other names in the archive are ignored. */
async function unpack(archive, dir, names, signal, step) {
  const tar = require("tar-stream").extract(), want = new Set(names);
  tar.on("entry", (h, body, next) => {
    const n = path.posix.basename(h.name);
    if (h.type !== "file" || !want.has(n) || h.name.split("/").length > 2) { body.on("end", next); return void body.resume(); }
    want.delete(n);
    pipeline(body, fs.createWriteStream(path.join(dir, n), { flags: "w" })).then(() => next(), next);
  });
  const file = fs.createReadStream(archive, { highWaterMark: 1 << 18 });
  let n = 0, told = 0;
  file.on("data", (b) => { n += b.length; if (n - told > 4e6) { told = n; step?.(n); } });
  await pipeline(file, require("unbzip2-stream")(), tar, { signal });
  if (want.size) throw fail("The archive is not complete.");
}
/** The same work in another process, so the application stays quick. */
const apart = (archive, dir, names, signal, step) => new Promise((ok, no) => {
  const p = start("vox-unpack.cjs", { memory: 512 }), stop = () => p.kill();
  signal?.addEventListener("abort", stop, { once: true });
  let end = () => no(fail("The archive could not be unpacked. Try again."));
  p.on("message", (m) => { if (m.read) return step(m.read); end = m.done ? ok : () => no(Object.assign(fail(m.error), { code: m.code })); p.disconnect(); });
  p.on("error", () => p.kill()); p.on("exit", () => { signal?.removeEventListener("abort", stop); end(); });
  p.send({ archive, dir, names });
});
function createModels({ folder, fetch: get, base = REL, models = MODELS, extract }) {
  const dir = (id) => path.join(folder(), id), done = (id) => path.join(dir(id), "ready.json");
  const model = (id) => { if (!Object.hasOwn(models, id)) throw fail("Unknown model.", "INPUT"); return models[id]; };
  function installed(id) { try { const r = JSON.parse(fs.readFileSync(done(id), "utf8")); return r.version === model(id).parts.map((p) => p.sha256).join() && Object.values(model(id).files).every((f) => r.files[f] > 0 && sizeOf(path.join(dir(id), f)) === r.files[f]); } catch { return false; } }
  const total = (id) => model(id).parts.reduce((n, p) => n + p.size, 0);
  const partFile = (id, p) => path.join(dir(id), path.posix.basename(p.url) + ".part");
  return {
    models, installed, total,
    paths: (id) => Object.fromEntries(Object.entries(model(id).files).map(([k, f]) => [k, path.join(dir(id), f)])),
    view: () => Object.keys(models).map((id) => { const { kind, name, for: use, languages, license, by, memory } = models[id], m = { kind, name, for: use, languages, license, by, memory }, on = installed(id), kept = on ? 0 : models[id].parts.reduce((n, p) => n + sizeOf(partFile(id, p)), 0); return { id, ...m, size: total(id), installed: on, disk: on ? Object.values(models[id].files).reduce((n, f) => n + sizeOf(path.join(dir(id), f)), 0) : 0, kept, broken: !on && fs.existsSync(done(id)) }; }),
    async download(id, { signal, progress }) {
      const m = model(id), files = {};
      await fsp.mkdir(dir(id), { recursive: true });
      for (const p of m.parts) {
        const part = partFile(id, p);
        await fetchFile({ part, size: p.size, sha256: p.sha256, spare: p.size * 2 + 2e8, get, signal, progress, fail, request: () => ({ url: p.url.startsWith(OPENVOICE) ? p.url : base + p.url }), pause: m.pause });
        progress({ stage: "Unpacking", done: undefined, total: undefined });
        try {
          if (/\.tar\.bz2$/.test(p.url)) await (extract || apart)(part, dir(id), Object.values(m.files).filter((f) => !m.parts.some((x) => x.url.endsWith("/" + f))), signal, (n) => progress({ stage: "Unpacking, MB", done: Math.round(n / 1e6), total: Math.round(p.size / 1e6) }));
          else await fsp.copyFile(part, path.join(dir(id), path.posix.basename(p.url)));
        } catch (e) { throw signal?.aborted ? fail("Stopped.", "CANCELLED") : e.code === "ENOSPC" ? fail("The disk is full. Free some space, then try again.", "ENOSPC") : e; }
      }
      for (const f of Object.values(m.files)) files[f] = sizeOf(path.join(dir(id), f));
      await fsp.writeFile(done(id), JSON.stringify({ version: m.parts.map((p) => p.sha256).join(), files }));
      for (const p of m.parts) await fsp.rm(partFile(id, p), { force: true });
    },
    // Only files that this module creates are deleted, because the folder can be chosen by the employee.
    async remove(id) { const m = model(id); for (const f of [done(id), ...Object.values(m.files).map((f) => path.join(dir(id), f)), ...m.parts.map((p) => partFile(id, p))]) await fsp.rm(f, { force: true }); await fsp.rmdir(dir(id)).catch(() => {}); },
    /** Copies the installed models to another folder and checks the size of each file before the old copy is deleted. */
    async move(to, { stopped, progress }) {
      const list = Object.keys(models).filter(installed), from = folder();
      for (const [i, id] of list.entries()) {
        progress({ stage: "Moving models", done: i, total: list.length });
        await fsp.mkdir(path.join(to, id), { recursive: true });
        for (const f of [...Object.values(models[id].files), "ready.json"]) {
          if (stopped()) throw fail("Stopped.", "CANCELLED");
          await fsp.copyFile(path.join(from, id, f), path.join(to, id, f));
          if (sizeOf(path.join(to, id, f)) !== sizeOf(path.join(from, id, f))) throw fail("A model could not be copied. The old folder is still used.");
        }
      }
      return list;
    },
  };
}
module.exports = { createModels, MODELS, allowed, unpack };
