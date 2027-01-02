"use strict";
// Permission-checked operations of Vox Studio. Sound and text stay on this computer. Transcripts are stored encrypted for each employee.
const fs = require("node:fs"), fsp = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const V = require("../validators.cjs");
const { commit } = require("./commit.cjs");
const { createModels } = require("./vox-models.cjs");
const { createEngines } = require("./vox-engine.cjs");
const { createSpeech } = require("./vox-speech.cjs");
const { createFlow } = require("./vox-flow.cjs");
const X = require("./vox-text.cjs");
const { inside } = require("./access.cjs");
const MEDIA = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "oga", "mp4", "m4v", "mkv", "mov", "webm", "mka", "weba"], SCRIPTS = ["txt", "docx", "pdf", "odt"], KEEP = 500, RATE = 16000;
const LANGUAGES = { "": "Find automatically", en: "English", hi: "Hindi", mr: "Marathi", gu: "Gujarati", bn: "Bengali", ta: "Tamil", te: "Telugu", kn: "Kannada", ml: "Malayalam", pa: "Punjabi", as: "Assamese", ur: "Urdu" };
// The number is the place of the voice in the model.
const VOICES = [[3, "Heart", "en", "f", "US"], [2, "Bella", "en", "f", "US"], [6, "Nicole", "en", "f", "US"], [1, "Aoede", "en", "f", "US"], [5, "Kore", "en", "f", "US"], [9, "Sarah", "en", "f", "US"], [7, "Nova", "en", "f", "US"], [0, "Alloy", "en", "f", "US"], [16, "Michael", "en", "m", "US"], [14, "Fenrir", "en", "m", "US"], [18, "Puck", "en", "m", "US"], [12, "Echo", "en", "m", "US"], [13, "Eric", "en", "m", "US"], [21, "Emma", "en", "f", "UK"], [22, "Isabella", "en", "f", "UK"], [20, "Alice", "en", "f", "UK"], [26, "George", "en", "m", "UK"], [25, "Fable", "en", "m", "UK"], [24, "Daniel", "en", "m", "UK"], [31, "Alpha", "hi", "f", "India"], [32, "Beta", "hi", "f", "India"], [33, "Omega", "hi", "m", "India"], [34, "Psi", "hi", "m", "India"]];
const DEFAULTS = { typing: false, button: true, review: false, tray: false, history: true, keys: "Control+Shift+Space", mode: "clean", language: "", device: "", instruction: "", words: [], sounds: [], listen: "", stars: [] };
const fail = (m, code = "INPUT") => Object.assign(Error(m), { code });
function wavHead(samples, rate) { const b = Buffer.alloc(44), n = Math.min(samples * 2, 0xffffffff - 36); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; }
const floats = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const pcm16 = (x, gain = 1) => { const b = Buffer.alloc(x.length * 2); for (let i = 0; i < x.length; i++) { let v = x[i] * gain; const a = Math.abs(v); if (a > 0.8) v = Math.sign(v) * (0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18)); b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2); } return b; };
/** A WAV file that is written piece by piece. Its header is renewed on the way, so a crash leaves a file that plays. */
async function wavFile(file, rate) {
  const h = await fsp.open(file, "w"); let n = 0, saved = 0;
  await h.write(wavHead(0, rate));
  return { async add(x, gain) { const b = pcm16(x, gain); await h.write(b, 0, b.length, 44 + n * 2); n += x.length; if (n - saved > rate * 5) { saved = n; await h.write(wavHead(n, rate), 0, 44, 0); } }, async close() { await h.write(wavHead(n, rate), 0, 44, 0); await h.close(); return n / rate; } };
}
function createVox({ dir, protect, access, jobs, ui, audit, emit, who, open, output, ai, identity = async () => {} }) {
  const voice = ui.voice, place = path.join(dir, "vox"), uid = () => crypto.createHash("sha256").update(who().id).digest("hex").slice(0, 24), home = () => path.join(place, uid());
  const spotFile = path.join(place, "models.json"), standard = path.join(ui.local || dir, "voice-models");
  let spot = standard; try { const p = JSON.parse(fs.readFileSync(spotFile, "utf8")).folder; if (path.isAbsolute(p)) spot = p; } catch { /* The standard folder is used. */ }
  const models = createModels({ folder: () => spot, fetch: ui.fetch, ...(ui.test && ui.voxModels) }), engines = createEngines(ui.voxWorker ? { worker: ui.voxWorker } : {});
  const vad = path.join(__dirname, "vox-data", "silero_vad.onnx").replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
  const key = (id, name = "transcript") => { if (!/^[0-9a-f-]{36}$/.test(V.str(id, name, { max: 36 }))) throw fail("Invalid " + name + "."); return id; };
  const read = async (f) => { const b = await fsp.readFile(f); return JSON.parse(protect ? protect.open(b) : b.toString("utf8")); };
  const chain = new Map();
  /** Writes one after another, so an edit and a running job cannot damage the same file. */
  function write(f, v) { const text = JSON.stringify(v), go = async () => { await fsp.mkdir(path.dirname(f), { recursive: true }); const tmp = f + "." + crypto.randomUUID().slice(0, 8) + ".tmp"; await fsp.writeFile(tmp, protect ? protect.seal(text) : text, { mode: 0o600 }); await fsp.rename(tmp, f); }, p = (chain.get(f) || Promise.resolve()).then(go, go); chain.set(f, p); p.finally(() => chain.get(f) === p && chain.delete(f)).catch(() => {}); return p; }
  // Settings of the signed-in employee.
  let set = { ...DEFAULTS }, owner = "";
  async function prepare() { if (owner === who().id) return set; const next = { ...DEFAULTS, ...(await read(path.join(home(), "settings.bin")).catch(() => ({}))) }; if (owner && owner !== who().id) flow.turn(false); owner = who().id; set = next; return set; }
  const listenId = () => (set.listen && models.installed(set.listen) ? set.listen : ["turbo", "base"].find(models.installed) || "");
  const needListen = () => { const id = listenId(); if (!id) throw fail("Download a speech to text model first. Open Models.", "NO_MODEL"); return id; };
  const need = (id, what) => { if (!models.installed(id)) throw fail("Download the model for " + what + " first. Open Models.", "NO_MODEL"); return models.paths(id); };
  const listenBody = (id, o) => ({ do: "listen", model: models.paths(id), vad, ...o });
  const file = (id) => path.join(home(), key(id) + ".bin");
  const get = (id) => read(file(id)).catch(() => { throw fail("This transcript could not be opened. It may have been deleted.", "NOT_FOUND"); });
  async function list() {
    const names = (await fsp.readdir(home()).catch(() => [])).filter((n) => /^[0-9a-f-]{36}\.bin$/.test(n)), all = [];
    for (let i = 0; i < names.length; i += 25) all.push(...(await Promise.all(names.slice(i, i + 25).map((n) => read(path.join(home(), n)).then((d) => ({ id: d.id, name: d.name, at: d.at, seconds: d.seconds, status: active.has(d.id) ? "working" : d.status, count: d.segments.length, start: X.plain(d).slice(0, 110) }), () => null)))));
    return all.filter(Boolean).sort((a, b) => b.at - a.at);
  }
  const active = new Set(), changed = () => emit("vox", {});
  const media = (paths, max = 500) => { const l = V.arr(paths, "files", max).map((p) => access.assertRead(V.absPath(p, "file"))); if (!l.length) throw fail("Add at least one file."); if (l.some((f) => !MEDIA.includes(path.extname(f).slice(1).toLowerCase()))) throw fail("Choose sound or video files: " + MEDIA.slice(0, 11).join(", ").toUpperCase() + "."); return l; };
  const signalOf = (ctx) => { const c = new AbortController(); ctx.stop(() => c.abort()); return c.signal; };
  const stopped = (ctx) => { if (ctx.stopped()) throw fail("Stopped.", "CANCELLED"); };
  // Files use the engine one after another. A second heavy job would only slow both down.
  let line = Promise.resolve();
  const turn = (ctx, fn) => { ctx.progress({ stage: "Waiting for the voice engine" }); const p = line.then(() => { stopped(ctx); return fn(); }); line = p.catch(() => {}); return p; };
  const temp = async (fn) => { const t = await fsp.mkdtemp(path.join(os.tmpdir(), "lotlens-vox-")); try { return await fn(t); } finally { await fsp.rm(t, { recursive: true, force: true }); } };
  /** Gives every part of the text to the speaker who talks most of that time. */
  function assign(d, turns) { const order = new Map(); for (const s of d.segments) { const by = new Map(); for (const t of turns) { const o = Math.min(s.end, t.end) - Math.max(s.start, t.start); if (o > 0) by.set(t.speaker, (by.get(t.speaker) || 0) + o); } const top = [...by].sort((a, b) => b[1] - a[1])[0]; if (top) { if (!order.has(top[0])) order.set(top[0], order.size); s.speaker = order.get(top[0]); } } }
  /** Reads one file and writes its transcript. What is done is saved every few seconds, so a stopped job can continue. */
  async function transcribe(d, f, { speakers, model, language }, ctx, signal) {
    const spk = speakers && !d.segments.length ? { ...models.paths("speakers"), count: speakers === true ? 0 : speakers } : null, from = d.segments.length ? d.reached || d.segments.at(-1).end : 0;
    let total = 0, kept = Date.now(), lost;
    const target = path.join(home(), d.id + ".bin"), s = await engines.session("job", model, listenBody(model, { language, from, speakers: spk }), (m) => { if (m.segment) { d.segments.push(m.segment); emit("vox-live", { id: d.id, segment: m.segment }); } if (m.stage) ctx.progress({ stage: m.stage, done: undefined, total: undefined }); }, (e) => (lost = e));
    const halt = () => s.drop(); signal.addEventListener("abort", halt, { once: true });
    let at = from;
    try {
      await voice.decode({ file: f, args: { rate: RATE, from }, signal, onInfo: (i) => { d.seconds = total = i.seconds; }, onData: async (b) => {
        if (lost) throw lost;
        await s.add(b); at += b.length / 4 / RATE;
        ctx.progress({ stage: "Transcribing, seconds", file: f, done: Math.min(Math.round(at), Math.ceil(total)), total: Math.ceil(total) });
        if (Date.now() - kept > 15000) { kept = Date.now(); d.reached = d.segments.at(-1)?.end || 0; await write(target, d); }
      } });
      const r = await s.end();
      if (r.turns) assign(d, r.turns);
      d.seconds = Math.max(d.seconds || 0, r.seconds || 0); d.status = "done"; delete d.reached;
      await write(target, d);
    } catch (e) { s.drop(); d.status = "partial"; d.reached = d.segments.at(-1)?.end || 0; if (d.segments.length) await write(target, d); else await fsp.rm(target, { force: true }); throw signal.aborted ? fail("Stopped.", "CANCELLED") : lost || e; }
    finally { signal.removeEventListener("abort", halt); }
  }
  async function prune(folder) { const l = (await fsp.readdir(folder).catch(() => [])).filter((n) => /^[0-9a-f-]{36}\.bin$/.test(n)); if (l.length <= KEEP) return; const t = await Promise.all(l.map(async (n) => [n, (await fsp.stat(path.join(folder, n))).mtimeMs])); for (const [n] of t.sort((a, b) => b[1] - a[1]).slice(KEEP)) await fsp.rm(path.join(folder, n)); }
  const listenArgs = (a) => { V.oneOf(a.language || "", "language", Object.keys(LANGUAGES)); const n = a.speakers === true ? true : a.speakers ? V.intRange(a.speakers, "Speakers", 2, 12) : false; if (n) need("speakers", "speaker detection"); return { language: a.language || "", speakers: n, model: needListen() }; };
  function run(docs, args, title) {
    const id = who().id;
    for (const [d] of docs) active.add(d.id);
    return jobs.add({ app: "vox", title, count: docs.length, owner: id, transcripts: docs.map(([d]) => d.id), run: (ctx) => { const signal = signalOf(ctx); return turn(ctx, async () => {
      const failed = [];
      for (const [i, [d, f]] of docs.entries()) {
        stopped(ctx); active.add(d.id);
        if (docs.length > 1) ctx.log("File " + (i + 1) + " of " + docs.length + ": " + path.basename(f));
        try { await transcribe(d, f, args, ctx, signal); ctx.log(path.basename(f) + ": " + d.segments.length + " parts"); }
        catch (e) { if (e.code === "CANCELLED" || docs.length === 1) throw e; failed.push(path.basename(f)); ctx.log(path.basename(f) + ": " + e.message, "error"); }
        finally { active.delete(d.id); changed(); }
      }
      if (failed.length === docs.length) throw fail("No file could be transcribed. See Details.", "MEDIA");
      await prune(home());
      const empty = docs.filter(([d]) => d.status === "done" && !d.segments.length).length;
      return { summary: (docs.length - failed.length === 1 ? "1 transcript" : docs.length - failed.length + " transcripts") + " ready" + (failed.length ? ", " + failed.length + " failed" : "") + (empty ? ", no speech in " + empty : ""), notes: failed.map((n) => n + " could not be read.") };
    }).finally(() => { for (const [d] of docs) active.delete(d.id); changed(); }); } });
  }
  const fresh = (f, a, more = {}) => ({ id: crypto.randomUUID(), name: path.parse(f).name, path: f, at: Date.now(), model: models.models[a.model].name, language: a.language, seconds: 0, segments: [], speakers: {}, status: "partial", ...more });
  // Recordings from the microphone in the main window.
  const recordings = new Map();
  const recording = (id) => { const r = recordings.get(key(id, "recording")); if (!r || r.owner !== who().id) throw fail("This recording is not running."); return r; };
  const stamp = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + "." + p(d.getMinutes()); };
  const orphans = async () => (await Promise.all((await fsp.readdir(home()).catch(() => [])).filter((n) => /^rec-[0-9a-f-]{36}\.wav$/.test(n) && !recordings.has(n.slice(4, 40))).map(async (n) => { const s = await fsp.stat(path.join(home(), n)); return { id: n.slice(4, 40), at: s.birthtimeMs || s.mtimeMs, seconds: Math.max(0, s.size - 44) / 2 / RATE }; }))).filter((o) => o.seconds > 0.5);
  async function publish(id, at) { const f = path.join(home(), "rec-" + id + ".wav"), out = await commit(output(), "Recording " + stamp(at), ".wav", f); await fsp.rm(f, { force: true }); access.grantFile(out); audit.write({ app: "vox", action: "Save recording", file: out, result: "success" }); return out; }
  // Speech.
  const speech = () => (speech.made ||= createSpeech({ lexicon: models.paths("kokoro").lexicon }));
  async function script(a, max) {
    const m = need("kokoro", "text to speech"), text = V.str(a.text, "Text", { max, allowEmpty: false }).trim(), v = VOICES.find((x) => x[0] === a.voice);
    if (!text) throw fail("Write some text."); if (!v) throw fail("Choose a voice.");
    const lang = V.oneOf(a.language, "language", ["en", "hi", "mr"]), speed = Math.min(2, Math.max(0.5, Number(a.speed) || 1)), pause = Math.min(3, Math.max(0, Number(a.pause ?? 1)));
    return { m, v, lang, speed, pause, text, plan: (await speech().plan(text, lang, Object.fromEntries(set.sounds.map((x) => [x.heard, x.write])))) };
  }
  const say = (s, part) => engines.call("voice", "kokoro", { do: "speak", model: s.m, voice: s.v[0], speed: s.speed, sounds: part.sounds });
  const formats = async () => (formats.list ||= (await voice.formats()).list);
  async function audioArgs(a) { return { format: V.oneOf(a.format || "mp3", "format", await formats()), kbps: V.intRange(a.kbps || 128, "Quality", 32, 320), rate: a.rate ? V.oneOf(a.rate, "sample rate", [16000, 22050, 24000, 44100, 48000]) : 0, channels: a.mono === true ? 1 : 0 }; }
  const voxAi = { ready: () => !!ai?.()?.installed(), ask: (o) => ai().ask(o) };
  const flow = voice && createFlow({ voice, settings: () => set, ai: voxAi, open: () => { ui.front?.(); emit("vox-open", { tab: "typing" }); },
    allowed: async () => { await identity(); needListen(); },
    listen: ({ language, on, lost }) => { const m = needListen(); return engines.session("live", m, listenBody(m, { language, silence: 0.6 }), on, lost); },
    remember: async (x) => { if (!set.history) return; const f = path.join(home(), "history.bin"), l = await read(f).catch(() => []); l.unshift({ id: crypto.randomUUID(), ...x }); await write(f, l.slice(0, 200)); changed(); },
    audit: (action, result) => audit.write({ app: "vox", action, result }) });
  const ops = {
    "vox.state": async ({ light } = {}) => {
      await prepare();
      if (set.typing && !flow.on) flow.turn(true, light === true); else if (flow.on && light !== undefined && light !== ops.light) flow.turn(true, light === true);
      ops.light = light;
      const disk = await fsp.statfs(fs.existsSync(spot) ? spot : path.parse(spot).root).catch(() => null);
      return { settings: set, listen: listenId(), models: models.view(), folder: spot, free: disk ? disk.bavail * disk.bsize : 0, memory: Math.round(os.totalmem() / 2 ** 30), cpus: os.cpus()[0]?.model.trim() || "", transcripts: await list(), recovered: await orphans(), languages: LANGUAGES, voices: VOICES, modes: Object.entries(X.MODES).map(([k, m]) => [k, m.title, !!m.ai]), ai: voxAi.ready(), typing: { on: flow.on, shortcut: flow.shortcut, windows: voice.keys.available }, engines: engines.running };
    },
    "vox.history": async () => read(path.join(home(), "history.bin")).catch(() => []),
    "vox.history.clear": async () => { if (!(await ui.confirm({ message: "Delete the voice typing history?", detail: "Text that you already inserted stays where it is.", action: "Delete" }))) return false; await fsp.rm(path.join(home(), "history.bin"), { force: true }); changed(); return true; },
    "vox.set": async (patch) => {
      await prepare(); const next = { ...set }, pairs = (v) => V.arr(v, "words", 500).map((w) => ({ heard: V.str(w?.heard, "Word", { max: 80 }).trim(), write: V.str(w?.write, "Word", { max: 200 }).trim() })).filter((w) => w.heard && w.write);
      for (const [k, v] of Object.entries(patch)) {
        if (["typing", "button", "review", "tray", "history"].includes(k)) next[k] = V.bool(v, k);
        else if (k === "keys") { if (!/^(?=.*(Control|Alt)\+)(?:(?:Control|Alt|Shift)\+){1,3}(?:Space|[A-Z0-9]|F\d{1,2})$/.test(V.str(v, "Shortcut", { max: 40 }))) throw fail("A shortcut needs Ctrl or Alt and one more key."); if (["Control+K", "Control+Z", "Control+S", "Control+C", "Control+V", "Control+X", "Control+A", "Alt+F4"].includes(v)) throw fail("This shortcut is already used by Windows or by this application."); next.keys = v; }
        else if (k === "mode") next.mode = V.oneOf(v, "mode", Object.keys(X.MODES));
        else if (k === "language") next.language = V.oneOf(v, "language", Object.keys(LANGUAGES));
        else if (k === "device") next.device = V.str(v, "Microphone", { max: 300 });
        else if (k === "instruction") next.instruction = V.str(v, "Instruction", { max: 600 }).trim();
        else if (k === "words" || k === "sounds") next[k] = pairs(v);
        else if (k === "listen") next.listen = V.oneOf(v, "model", ["", "turbo", "base"]);
        else if (k === "stars") next.stars = V.arr(v, "voices", 60).map((n) => V.intRange(n, "voice", 0, 60));
        else throw fail("Unknown setting.");
      }
      if (next.typing && !set.typing) needListen();
      const old = set; set = next; let warning = "";
      if ("typing" in patch || "keys" in patch || "button" in patch) if (!flow.turn(set.typing, ops.light === true)) { if (patch.keys) { set = old; flow.turn(set.typing); throw fail("Another program uses this shortcut. Choose another one."); } warning = "Another program uses the shortcut. Choose another one, or use the microphone button."; }
      await write(path.join(home(), "settings.bin"), set); changed();
      return { settings: set, warning };
    },
    "vox.download": async ({ id }) => {
      const m = models.models[V.oneOf(id, "model", Object.keys(models.models))];
      if (models.installed(id)) return null;
      if (jobs.list.some((j) => j.model === id && jobs.active(j))) throw fail("This model is already being downloaded.");
      return jobs.add({ app: "vox", title: "Download " + m.name, owner: who().id, model: id, run: async (ctx) => { await models.download(id, { signal: signalOf(ctx), progress: ctx.progress }); changed(); return { summary: m.name + " is ready" }; } });
    },
    "vox.forget": async ({ id }) => {
      const m = models.models[V.oneOf(id, "model", Object.keys(models.models))];
      if (jobs.list.some((j) => j.app === "vox" && jobs.active(j)) || recordings.size || ["listening", "working"].includes(flow.state)) throw fail("Wait until the current work is finished.");
      if (!(await ui.confirm({ message: "Delete " + m.name + " from this computer?", detail: "Your transcripts and recordings stay. You can download the model again.", action: "Delete" }))) return false;
      await engines.stop(); speech.made = null; await models.remove(id);
      if (!listenId() && set.typing) await ops["vox.set"]({ typing: false });
      changed(); return true;
    },
    "vox.folder": async () => {
      if (jobs.list.some((j) => j.app === "vox" && jobs.active(j)) || recordings.size) throw fail("Wait until the current work is finished.");
      const [d] = await ui.pick({ title: "Choose a folder for the voice models", folder: true, create: true, kind: "models", defaultPath: spot });
      if (!d) return null;
      if (/^\\\\/.test(d) || access.isRestricted(d) || (access.config.nasRoot && inside(access.config.nasRoot, d))) throw fail("Choose a folder on a drive of this computer. The NAS is too slow for the models.");
      const to = /voice-models$/i.test(d) ? d : path.join(d, "voice-models");
      if (path.resolve(to) === path.resolve(spot)) return null;
      return jobs.add({ app: "vox", title: "Move the voice models", owner: who().id, run: async (ctx) => { await engines.stop(); await fsp.mkdir(to, { recursive: true }); const l = await models.move(to, ctx); await fsp.mkdir(place, { recursive: true }); await fsp.writeFile(spotFile, JSON.stringify({ folder: to })); for (const id of l) await models.remove(id); spot = to; speech.made = null; changed(); return { summary: "Models are stored in " + to }; } });
    },
    "vox.transcribe": async ({ files, ...a }) => { const l = media(files), args = listenArgs(a), docs = l.map((f) => [fresh(f, args), f]); const job = run(docs, args, l.length === 1 ? "Transcribe " + path.basename(l[0]) : "Transcribe " + l.length + " files"); return { job: job.id, ids: docs.map(([d]) => d.id) }; },
    "vox.resume": async ({ id }) => { const d = await get(id); if (d.status === "done" || active.has(id)) throw fail("This transcript is complete or still running."); const args = { language: d.language, speakers: false, model: needListen() }; return { job: run([[d, access.assertRead(d.path)]], args, "Continue " + d.name).id, ids: [id] }; },
    "vox.get": async ({ id }) => ({ ...(await get(id)), working: active.has(id) }),
    "vox.save": async ({ id, segments, speakers, name }) => {
      if (active.has(id)) throw fail("Wait until the transcription is finished."); const d = await get(id);
      if (segments) { const l = V.arr(segments, "text", 100000); if (l.length !== d.segments.length) throw fail("This transcript changed. Open it again."); l.forEach((s, i) => { const o = d.segments[i], text = V.str(s.text, "Text", { max: 5000 }); if (text !== o.text) { o.was ??= o.text; o.text = text; delete o.check; } if (s.mark) o.mark = true; else delete o.mark; if (s.speaker != null) o.speaker = V.intRange(s.speaker, "Speaker", 0, 30); }); }
      if (speakers) d.speakers = Object.fromEntries(Object.entries(speakers).slice(0, 31).map(([k, v]) => [V.intRange(Number(k), "Speaker", 0, 30), V.str(v, "Speaker", { max: 60 }).trim()]));
      if (name) d.name = V.str(name, "Name", { max: 150, allowEmpty: false }).trim();
      await write(file(id), d); changed(); return d;
    },
    "vox.remove": async ({ id }) => { const d = await get(id); if (active.has(id)) throw fail("Stop the transcription first."); if (!(await ui.confirm({ message: "Delete this transcript?", detail: d.name + "\nThe recording itself is not touched.", action: "Delete" }))) return false; await fsp.rm(file(id)); changed(); return true; },
    "vox.export": async ({ id, format }) => {
      const d = await get(id); let data;
      if (V.oneOf(format, "format", [...Object.keys(X.FORMATS), "pdf"]) === "pdf") data = await temp(async (t) => { const f = path.join(t, "transcript.html"); await fsp.writeFile(f, X.html(d)); return ui.htmlPdf(f, { paper: "A4", landscape: false, background: true }); });
      else data = await X.FORMATS[format](d);
      const out = await commit(output(), d.name, "." + format, Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8"));
      access.grantFile(out); audit.write({ app: "vox", action: "Save transcript", file: out, result: "success" }); ui.reveal(out); return out;
    },
    // Playback. The page asks for pieces, and only of a file that this employee may open.
    "vox.audio": async ({ id, path: p, at = 0 }) => { const f = access.assertRead(id ? (await get(id)).path : V.absPath(p, "file")), n = 8 << 20; media([f]); const h = await fsp.open(f, "r"); try { const size = (await h.stat()).size; if (size > 2 ** 30) throw fail("This file is too large to play here. Open it with another player."); const b = Buffer.alloc(Math.max(0, Math.min(n, size - V.intRange(at, "position", 0, 2 ** 31 - 1)))); await h.read(b, 0, b.length, at); return { data: b, size, type: { mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", aac: "audio/aac", flac: "audio/flac", webm: "video/webm", mkv: "video/webm" }[path.extname(f).slice(1).toLowerCase()] || "audio/ogg" }; } finally { await h.close(); } },
    "vox.rec.start": async ({ agreed, live = true, language = "" }) => {
      if (agreed !== true) throw fail("Confirm that everybody who is recorded knows about it.");
      await prepare(); if ([...recordings.values()].some((r) => r.owner === who().id)) throw fail("A recording is already running."); output();
      const id = crypto.randomUUID(), args = live && listenId() ? { model: needListen(), language: V.oneOf(language, "language", Object.keys(LANGUAGES)), speakers: false } : null;
      await fsp.mkdir(home(), { recursive: true });
      const r = { id, owner: who().id, at: Date.now(), home: home(), wav: await wavFile(path.join(home(), "rec-" + id + ".wav"), RATE), queue: Promise.resolve(), segments: [], args, behind: 0 };
      recordings.set(id, r); ui.keepAwake?.(true, "vox");
      if (args) { r.session = engines.session("live", args.model, listenBody(args.model, { language: args.language }), (m) => { if (m.segment) { r.segments.push(m.segment); emit("vox-live", { id, segment: m.segment, delay: r.sent - m.segment.end }); } }, (e) => (r.lost = e)); r.session.catch((e) => (r.lost = e)); }
      audit.write({ app: "vox", action: "Start recording", result: "success" });
      return { id, live: !!args };
    },
    "vox.rec.pcm": async ({ id, pcm }) => {
      const r = recording(id); if (!(pcm instanceof Uint8Array) || pcm.length > 4 * RATE * 10 || pcm.length % 4) throw fail("Invalid sound.");
      const b = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength); r.sent = (r.sent || 0) + b.length / 4 / RATE;
      r.queue = r.queue.then(() => r.wav.add(floats(b)));
      if (r.session && !r.lost) r.text = (r.text || Promise.resolve()).then(async () => (await r.session).add(b)).catch((e) => (r.lost = e));
      await r.queue; return { live: !r.lost };
    },
    "vox.rec.stop": async ({ id, discard = false }) => {
      const r = recording(id);
      if (discard && !(await ui.confirm({ message: "Delete this recording?", detail: "It cannot be restored.", action: "Delete" }))) return null;
      recordings.delete(id); ui.keepAwake?.(false, "vox"); await r.queue.catch(() => {}); const seconds = await r.wav.close();
      if (discard) { (await r.session?.catch(() => null))?.drop(); await fsp.rm(path.join(r.home, "rec-" + id + ".wav"), { force: true }); return null; }
      if (r.session && !r.lost) try { await r.text; await (await r.session).end(); } catch (e) { r.lost = e; }
      const out = await publish(id, r.at);
      let doc = null;
      if (r.args && !r.lost && r.segments.length) { doc = fresh(out, r.args, { segments: r.segments, seconds, status: "done", at: r.at }); await write(path.join(r.home, doc.id + ".bin"), doc); }
      changed(); return { file: out, transcript: doc?.id || "", seconds, warning: r.lost ? "The recording is saved. The live text stopped, so transcribe the file to get its text." : "" };
    },
    "vox.rec.recover": async ({ id, keep }) => { const o = (await orphans()).find((x) => x.id === key(id, "recording")); if (!o) throw fail("This recording was not found."); const f = path.join(home(), "rec-" + id + ".wav"); if (!keep) { if (!(await ui.confirm({ message: "Delete this recording?", detail: "It cannot be restored.", action: "Delete" }))) return null; await fsp.rm(f); changed(); return null; } const h = await fsp.open(f, "r+"); await h.write(wavHead(Math.round(o.seconds * RATE), RATE), 0, 44, 0); await h.close(); const out = await publish(id, o.at); changed(); return { file: out }; },
    "vox.formats": formats,
    "vox.preview": async (a) => { const s = await script({ ...a, text: V.str(a.text, "Text", { max: 100000 }).slice(0, 5000) }, 5000), out = []; let n = 0; const list = []; for (const p of s.plan.parts) { list.push(p); n += p.sounds.length; if (n > 160) break; } if (!list.length) throw fail("This text has no words that can be spoken."); let rate = 24000; for (const p of list) { const r = await say(s, p); rate = r.rate; out.push(floats(r.pcm), new Float32Array(Math.round(p.pause * s.pause * rate))); } const all = Buffer.concat(out.map((x) => pcm16(x))); return { wav: Buffer.concat([wavHead(all.length / 2, rate), all]), part: list.length < s.plan.parts.length, guessed: s.plan.guessed.slice(0, 30) }; },
    "vox.speak": async (a) => {
      const s = await script(a, 300000), o = await audioArgs(a), dest = output(), title = V.str(a.name || s.text.split(/\s+/).slice(0, 6).join(" "), "Name", { max: 80 }).trim();
      if (!s.plan.parts.length) throw fail("This text has no words that can be spoken.");
      return jobs.add({ app: "vox", title: "Voice: " + title, owner: who().id, run: (ctx) => { const signal = signalOf(ctx); return turn(ctx, () => temp(async (t) => {
        const f = path.join(t, "voice.wav"), out = path.join(t, "out"), w = await wavFile(f, 24000); let seconds;
        try { for (const [i, p] of s.plan.parts.entries()) { stopped(ctx); ctx.progress({ stage: "Speaking, sentences", done: i, total: s.plan.parts.length }); const r = await say(s, p); await w.add(floats(r.pcm)); await w.add(new Float32Array(Math.round(p.pause * s.pause * r.rate))); } } finally { seconds = await w.close(); }
        ctx.progress({ stage: "Saving", done: undefined, total: undefined });
        await voice.convert({ file: f, out, signal, args: { ...o, tags: { title, artist: "Synthetic voice: " + s.v[1] + " (Kokoro)", comment: "This is a computer voice, made with Vox Studio." } } });
        const saved = await commit(dest, title + " (AI voice)", "." + o.format, out); audit.write({ app: "vox", action: "Create voice", file: saved, result: "success" });
        return { summary: X.clock(seconds, "", 0) + " of speech, voice " + s.v[1], outputs: [saved], notes: ["This is a computer voice. Tell listeners so.", ...(s.plan.guessed.length ? ["Check how these words sound: " + s.plan.guessed.slice(0, 40).join(", ")] : [])] };
      })); } });
    },
    "vox.document": async ({ path: p }) => { const f = access.assertRead(V.absPath(p, "file")); if (!SCRIPTS.includes(path.extname(f).slice(1).toLowerCase())) throw fail("Choose a PDF, Word (.docx), ODT or text file."); const w = open(() => {}); try { const r = await w.ask("contract", { path: f, langs: "eng" }); return { text: r.pages.map((x) => (typeof x === "string" ? x : x.text)).join("\n\n").replace(/(\S)[ \t]*\n(?=\S)/g, "$1 ").slice(0, 300000), scanned: r.scanned }; } finally { w.removeAllListeners("message"); if (w.connected) w.disconnect(); } },
    "vox.convert": async ({ files, ...a }) => {
      const l = media(files), o = await audioArgs(a), dest = output();
      return jobs.add({ app: "vox", title: "Convert " + (l.length === 1 ? path.basename(l[0]) : l.length + " files") + " to " + o.format.toUpperCase(), count: l.length, owner: who().id, run: async (ctx) => { const signal = signalOf(ctx); return each(l, ctx, (f) => temp(async (t) => { const out = path.join(t, "out"); await voice.convert({ file: f, out, args: o, signal }); return commit(dest, path.parse(f).name, "." + o.format, out); }), "Converting files", "Convert audio"); } });
    },
    "vox.clean": async ({ files, strength = 100, level = true, ...a }) => {
      const l = media(files), m = need("denoise", "noise removal"), o = await audioArgs(a), dest = output(), mix = V.intRange(strength, "Strength", 10, 100) / 100;
      return jobs.add({ app: "vox", title: "Clean " + (l.length === 1 ? path.basename(l[0]) : l.length + " files"), count: l.length, owner: who().id, run: (ctx) => { const signal = signalOf(ctx); return turn(ctx, () => each(l, ctx, (f) => temp(async (t) => {
        const raw = path.join(t, "raw"), wav = path.join(t, "clean.wav"), out = path.join(t, "out"), h = await fsp.open(raw, "w"); let sum = 0, n = 0, total = 0, at = 0, queue = Promise.resolve(), lost;
        const s = await engines.session("job", "denoise", { do: "denoise", model: m, mix }, (x) => { const y = floats(x.pcm); for (let i = 0; i + 4800 <= y.length; i += 4800) { let e = 0; for (let k = i; k < i + 4800; k++) e += y[k] * y[k]; if (e / 4800 > 1e-5) { sum += e; n += 4800; } } queue = queue.then(() => h.write(x.pcm)); }, (e) => (lost = e));
        const halt = () => s.drop(); signal.addEventListener("abort", halt, { once: true });
        try { await voice.decode({ file: f, args: { rate: 48000 }, signal, onInfo: (i) => (total = i.seconds), onData: async (b) => { if (lost) throw lost; await s.add(b); at += b.length / 4 / 48000; ctx.progress({ stage: "Removing noise, seconds", file: f, done: Math.min(Math.round(at), Math.ceil(total)), total: Math.ceil(total) }); } }); await s.end(); await queue; } catch (e) { s.drop(); throw lost || e; } finally { signal.removeEventListener("abort", halt); await h.close(); }
        // Speech is brought to an even level. Loud peaks are rounded, not cut.
        const gain = level !== false && n ? Math.min(8, Math.max(0.3, 0.1 / Math.sqrt(sum / n))) : 1, w = await wavFile(wav, 48000);
        for await (const b of fs.createReadStream(raw, { highWaterMark: 1 << 20 })) await w.add(floats(b), gain); await w.close();
        await voice.convert({ file: wav, out, args: { ...o, channels: 0 }, signal }); return commit(dest, path.parse(f).name + " (clean)", "." + o.format, out);
      }), "", "Clean audio")); } });
    },
    "vox.sizes": async ({ job }) => { const j = jobs.get(job); return Promise.all((j.outputs || []).slice(0, 200).map(async (f) => ({ path: f, size: (await fsp.stat(f).catch(() => null))?.size || 0 }))); },
  };
  async function each(l, ctx, fn, stage, action) {
    const outputs = [], items = [], notes = [];
    for (const [i, f] of l.entries()) {
      stopped(ctx); if (stage) ctx.progress({ stage, file: f, done: i, total: l.length });
      try { const out = await fn(f); outputs.push(out); const before = (await fsp.stat(f)).size, after = (await fsp.stat(out)).size; items.push({ name: path.basename(f), out, before, after }); audit.write({ app: "vox", action, file: out, result: "success" }); }
      catch (e) { if (e.code === "CANCELLED" || l.length === 1) throw Object.assign(e, { outputs }); notes.push(path.basename(f) + ": " + e.message); ctx.log(path.basename(f) + ": " + e.message, "error"); }
    }
    if (!outputs.length) throw fail("No file could be processed. See Details.", "MEDIA");
    return { summary: outputs.length + (outputs.length === 1 ? " file" : " files") + " saved" + (notes.length ? ", " + notes.length + " failed" : ""), outputs, items, notes };
  }
  async function narrate(a, signal, progress) {
    await prepare();
    const s = await script(a, 12000);
    if (!s.plan.parts.length) throw fail("Enter a sentence to narrate.");
    const chunks = [];
    let size = 0;
    const cancel = () => engines.kill("studio");
    signal.addEventListener("abort", cancel, { once: true });
    try {
      for (const [i, part] of s.plan.parts.entries()) {
        signal.throwIfAborted();
        const r = await engines.call("studio", "kokoro", {do:"speak", model:s.m, voice:s.v[0], speed:s.speed, sounds:part.sounds});
        const audio = pcm16(floats(r.pcm)), pause = Buffer.alloc(2 * Math.round(part.pause * s.pause * r.rate));
        size += audio.length + pause.length;
        if (size > 24000 * 2 * 300) throw fail("Split narration into passages under five minutes.");
        chunks.push(audio, pause);
        progress({done:i+1,total:s.plan.parts.length,stage:"Narration"});
      }
      return Buffer.concat([wavHead(size/2,24000),...chunks]);
    } finally {signal.removeEventListener("abort", cancel);}
  }
  const countSpeakers = pcm => engines.call("studio","speakers",{do:"countSpeakers",model:models.paths("speakers"),pcm});
  const studio = require("../vox-studio/studio.cjs").createStudio({home,protect,read,write,models,ops,audit,who,ui,access,narrate,countSpeakers});
  ops["vox_studio.call"] = studio.call;
  return {
    studio,
    ops: Object.fromEntries(Object.entries(ops).map(([k, f]) => [k, ["vox", f]])), flow, models, engines,
    /** Voice typing works from the start of the application, if the employee turned it on. */
    async listen() { await prepare(); if (voice && set.typing && !flow.on && listenId()) flow.turn(true); },
    recording: () => recordings.size > 0, tray: () => !!flow?.on && set.tray,
    /** The window closed or the employee signed out. */
    reset() { studio.stop(); flow?.turn(false); owner = ""; set = { ...DEFAULTS }; for (const r of recordings.values()) r.wav.close().catch(() => {}); recordings.clear(); ui.keepAwake?.(false, "vox"); engines.stop(); voice?.close(); },
  };
}
module.exports = { createVox, MEDIA, SCRIPTS, DEFAULTS, wavHead, pcm16 };
