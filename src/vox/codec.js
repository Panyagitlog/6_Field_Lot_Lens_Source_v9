// Reads and writes sound formats with the decoders of the application. Data arrives in pieces, so a long video needs little memory.
import { ALL_FORMATS, AudioBufferSink, Conversion, CustomSource, FlacOutputFormat, Input, Mp3OutputFormat, Mp4OutputFormat, OggOutputFormat, Output, StreamTarget, WavOutputFormat, canEncodeAudio } from "mediabunny";
import { registerMp3Encoder } from "@mediabunny/mp3-encoder";
import { registerFlacEncoder } from "@mediabunny/flac-encoder";
import { createResampler } from "./sound.js";
const io = window.voxio.io, stopped = new Set();
registerMp3Encoder();
registerFlacEncoder();
const FORMATS = { mp3: ["mp3", () => new Mp3OutputFormat()], wav: ["pcm-s16", () => new WavOutputFormat()], flac: ["flac", () => new FlacOutputFormat()], ogg: ["opus", () => new OggOutputFormat()], m4a: ["aac", () => new Mp4OutputFormat({ fastStart: false })] };
const source = (id, size) => new Input({ formats: ALL_FORMATS, source: new CustomSource({ getSize: () => size, read: async (a, b) => new Uint8Array(await io({ id, read: [a, b] })), prefetchProfile: "fileSystem" }) });
async function track(input) {
  let t;
  try { t = await input.getPrimaryAudioTrack(); } catch { throw Error("This file could not be read. It may be damaged, or its type is not supported."); }
  if (!t) throw Error("This file has no sound.");
  if (!(await t.canDecode())) throw Error("The sound of this file has a type that cannot be read here.");
  return t;
}
const mono = (b) => { const n = b.numberOfChannels, out = new Float32Array(b.length); for (let c = 0; c < n; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / n; } return out; };
const actions = {
  async formats() { const list = []; for (const [k, [codec]] of Object.entries(FORMATS)) if (await canEncodeAudio(codec).catch(() => false)) list.push(k); return { list }; },
  async decode(id, size, { rate, from = 0, piece = 4 }) {
    const input = source(id, size);
    try {
      const t = await track(input), seconds = await t.computeDuration();
      await io({ id, info: { seconds } });
      let change = null, inRate = 0, parts = [], length = 0, next = from;
      const push = async (x, end) => {
        if (x.length) { parts.push(x); length += x.length; }
        if (!length || (!end && length < rate * piece)) return;
        const all = new Float32Array(length); let o = 0;
        for (const p of parts) { all.set(p, o); o += p.length; }
        parts = []; length = 0;
        await io({ id, data: new Uint8Array(all.buffer) });
      };
      for await (const { buffer, timestamp } of new AudioBufferSink(t).buffers(from)) {
        if (stopped.has(id)) return {};
        if (inRate !== buffer.sampleRate) { if (change) await push(change.end()); inRate = buffer.sampleRate; change = createResampler(inRate, rate); }
        // Holes in the recording stay silent, so the times of the text stay correct.
        const hole = timestamp - next;
        if (hole > 0.05) for (let left = Math.round(Math.min(hole, 6 * 3600) * inRate); left > 0; left -= inRate) await push(change.add(new Float32Array(Math.min(left, inRate))));
        next = timestamp + buffer.duration;
        await push(change.add(mono(buffer)));
      }
      await push(change ? change.end() : new Float32Array(0), true);
      return { seconds };
    } finally { input.dispose(); }
  },
  async convert(id, size, { format, kbps, rate, channels, tags }) {
    const input = source(id, size), [codec, make] = FORMATS[format];
    try {
      await track(input);
      const output = new Output({ format: make(), target: new StreamTarget(new window.WritableStream({ write: ({ data, position }) => io({ id, write: data, at: position }) }), { chunked: true, chunkSize: 1 << 20 }) });
      const c = await Conversion.init({ input, output, showWarnings: false, video: { discard: true }, audio: { codec, forceTranscode: true, ...(rate ? { sampleRate: rate } : {}), ...(channels ? { numberOfChannels: channels } : {}), ...(kbps && ["mp3", "ogg", "m4a"].includes(format) ? { bitrate: kbps * 1000 } : {}) }, ...(tags ? { tags: (t) => ({ ...t, ...tags }) } : {}) });
      if (!c.isValid) throw Error("This sound cannot be saved in the chosen format.");
      c.onProgress = (p) => { if (stopped.has(id)) c.cancel(); else io({ id, progress: p }).catch(() => c.cancel()); };
      await c.execute();
      return {};
    } finally { input.dispose(); }
  },
};
window.voxio.on(async ({ id, op, size, args, stop }) => {
  if (stop) return void stopped.add(id);
  try { await io({ id, done: await actions[op](id, size, args) }); }
  catch (e) { if (!stopped.has(id)) io({ id, error: /[.]$/.test(e.message) && e.message.length < 140 ? e.message : "This file could not be processed. It may be damaged." }).catch(() => {}); }
  finally { stopped.delete(id); }
});
io({ ready: true });
