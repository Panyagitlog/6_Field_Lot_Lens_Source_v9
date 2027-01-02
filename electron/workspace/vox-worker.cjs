"use strict";
// The voice engine. It runs in its own process with one model, so a lack of memory cannot close the application. It opens no network connection.
const os = require("node:os"), fs = require("node:fs");
const S = require("sherpa-onnx-node");
const send = (m) => process.connected && process.send(m), threads = Math.max(1, Math.min(4, os.cpus().length));
const floats = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
// The engine stops after 6 tokens for each second of sound unless it is told otherwise. Hindi and Marathi need up to 13, so their sentences would be cut.
const TOKENS = 20, MOST = 224;
const RATE = 16000, engines = new Map();
const once = (key, make) => { if (!engines.has(key)) engines.set(key, make()); return engines.get(key); };
const listener = (m, language) => once("listen" + language, () => { for (const k of engines.keys()) if (k.startsWith("listen")) engines.delete(k); return new S.OfflineRecognizer({ modelConfig: { whisper: { encoder: m.encoder, decoder: m.decoder, language, task: "transcribe", tailPaddings: -1 }, tokens: m.tokens, numThreads: threads, provider: "cpu" } }); });
const speaker = (m) => once("speak", () => new S.OfflineTts({ model: { kokoro: { model: m.model, voices: m.voices, tokens: m.tokens, lexicon: m.lexicon }, numThreads: threads, provider: "cpu" }, maxNumSentences: 1 }));
/** Repeated words are a known fault of the model on noise. Such text is marked, and never repaired in secret. */
function doubtful(text, seconds) {
  const w = text.toLowerCase().split(/\s+/);
  for (let n = 1; n <= 6; n++) for (let i = 0; i + n * 4 <= w.length; i++) { const a = w.slice(i, i + n).join(" "); if ([1, 2, 3].every((k) => w.slice(i + n * k, i + n * (k + 1)).join(" ") === a)) return true; }
  return text.length / Math.max(seconds, 0.4) > 38;
}
class Listen {
  constructor({ id, model, vad, language = "", from = 0, speakers, silence = 0.45 }) {
    Object.assign(this, { id, language, from, n: 0, rest: [], restLength: 0, all: speakers ? [] : null, speakers });
    this.engine = listener(model, language);
    this.vad = new S.Vad({ sileroVad: { model: vad, threshold: 0.45, minSpeechDuration: 0.2, minSilenceDuration: silence, windowSize: 512, maxSpeechDuration: 14 }, sampleRate: RATE, numThreads: 1 }, 60);
  }
  add(x) {
    this.all?.push(x);
    this.rest.push(x); this.restLength += x.length;
    if (this.restLength < 512) return;
    const all = this.rest.length === 1 ? x : new Float32Array(this.restLength);
    if (all !== x) { let o = 0; for (const r of this.rest) { all.set(r, o); o += r.length; } }
    let i = 0;
    for (; i + 512 <= all.length; i += 512) { this.vad.acceptWaveform(all.slice(i, i + 512)); this.take(); }
    this.rest = [all.slice(i)]; this.restLength = all.length - i; this.n += i;
  }
  take() {
    while (!this.vad.isEmpty()) {
      const p = this.vad.front(false), start = p.start / RATE, seconds = p.samples.length / RATE;
      this.vad.pop();
      const s = this.engine.createStream();
      s.setOption("max_tokens_per_second", String(TOKENS));
      s.setOption("max_context_tokens", String(MOST));
      s.acceptWaveform({ sampleRate: RATE, samples: p.samples });
      this.engine.decode(s);
      const r = this.engine.getResult(s), text = r.text.trim(), cut = r.tokens.length >= Math.min(MOST - 4, Math.floor(TOKENS * seconds) - 1);
      if (/[\p{L}\p{N}]/u.test(text)) send({ id: this.id, segment: { start: +(this.from + start).toFixed(2), end: +(this.from + start + seconds).toFixed(2), text, lang: (r.lang || this.language).replace(/[<|>]/g, ""), ...(cut || doubtful(text, seconds) ? { check: true } : {}) } });
    }
  }
  end() {
    if (this.restLength) { const pad = new Float32Array(512); pad.set(this.rest[0].subarray(0, 512)); this.vad.acceptWaveform(pad); }
    this.vad.flush(); this.take();
    const seconds = this.from + (this.n + this.restLength) / RATE;
    if (!this.all) return { seconds };
    send({ id: this.id, stage: "Finding the speakers" });
    const n = this.all.reduce((a, x) => a + x.length, 0), all = new Float32Array(n);
    let o = 0;
    for (const x of this.all) { all.set(x, o); o += x.length; }
    this.all = null;
    if (n < RATE) return { seconds, turns: [] };
    const d = new S.OfflineSpeakerDiarization({ segmentation: { pyannote: { model: this.speakers.segment }, numThreads: threads }, embedding: { model: this.speakers.voice, numThreads: threads }, clustering: { numClusters: this.speakers.count || -1, threshold: 0.6 }, minDurationOn: 0.2, minDurationOff: 0.5 });
    return { seconds, turns: d.process(all).map((t) => ({ start: this.from + t.start, end: this.from + t.end, speaker: t.speaker })) };
  }
}
class Denoise {
  constructor({ id, model, mix = 1 }) { this.id = id; this.mix = mix; this.dry = []; this.engine = new S.OnlineSpeechDenoiser({ model: { dpdfnet: { model: model.model }, numThreads: Math.min(2, threads), provider: "cpu" } }); if (this.engine.sampleRate !== 48000) throw Error("Unexpected model."); }
  out(y) {
    // The original sound that belongs to these samples is mixed in, if the employee chose less than full strength.
    if (this.mix < 1) for (let i = 0; i < y.length; i++) { while (this.dry.length && this.at >= this.dry[0].length) { this.dry.shift(); this.at = 0; } y[i] = y[i] * this.mix + (this.dry[0]?.[this.at++] || 0) * (1 - this.mix); }
    if (y.length) send({ id: this.id, pcm: Buffer.from(y.buffer, y.byteOffset, y.byteLength) });
  }
  add(x) { if (this.mix < 1) { this.dry.push(x); this.at ||= 0; } this.out(this.engine.run({ samples: x, sampleRate: 48000, enableExternalBuffer: false }).samples); }
  end() { this.out(this.engine.flush(false).samples); return {}; }
}
const sessions = new Map();
const actions = {
  listen: (m) => { sessions.set(m.id, new Listen(m)); return true; },
  denoise: (m) => { sessions.set(m.id, new Denoise(m)); return true; },
  countSpeakers: ({model,pcm}) => {
    const d = new S.OfflineSpeakerDiarization({
      segmentation:{pyannote:{model:model.segment},numThreads:threads},
      embedding:{model:model.voice,numThreads:threads},
      clustering:{numClusters:-1,threshold:0.6},minDurationOn:0.2,minDurationOff:0.5,
    });
    return new Set(d.process(floats(pcm)).map(t=>t.speaker)).size;
  },
  warm: (m) => { m.speak ? speaker(m.speak) : listener(m.model, m.language || ""); return true; },
  pcm: (m) => { sessions.get(m.id)?.add(floats(m.pcm)); return true; },
  end: (m) => { const s = sessions.get(m.id); sessions.delete(m.id); return s ? s.end() : {}; },
  drop: (m) => sessions.delete(m.id),
  speak: (m) => {
    const a = speaker(m.model).generate({ text: "", enableExternalBuffer: false, generationConfig: { sid: m.voice, speed: m.speed, phonemeCodepoints: [[...m.sounds].map((c) => c.codePointAt(0))] } });
    return { pcm: Buffer.from(a.samples.buffer, a.samples.byteOffset, a.samples.byteLength), rate: a.sampleRate };
  },
};
process.on("message", (m) => {
  try { send({ call: m.call, result: actions[m.do](m) }); }
  catch (e) { if (process.env.LL_ENGINE_DEBUG) console.error(e); send({ call: m.call, error: fs.existsSync(m.model?.encoder || m.model?.model || process.execPath) ? "The voice engine could not work. Close other programs, or download the model again." : "A model file is missing. Download it again in Models." }); }
});
process.on("disconnect", () => process.exit(0));
