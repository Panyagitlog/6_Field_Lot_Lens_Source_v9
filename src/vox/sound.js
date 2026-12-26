/** Changes the sample rate of a stream. A windowed sinc filter removes the frequencies that the new rate cannot hold. */
export function createResampler(from, to, taps = 16) {
  if (from === to) return { add: (x) => x, end: () => new Float32Array(0) };
  const gcd = (a, b) => (b ? gcd(b, a % b) : a), g = gcd(from, to), L = to / g, M = from / g, cut = Math.min(1, to / from) * 0.94, half = Math.ceil(taps / cut), size = half * 2;
  const table = new Map();
  const phase = (p) => {
    if (table.has(p)) return table.get(p);
    const t = new Float32Array(size), f = p / L;
    let sum = 0;
    for (let i = 0; i < size; i++) { const x = i - half + 1 - f, a = Math.PI * x * cut, w = 0.5 + 0.5 * Math.cos((Math.PI * x) / half); t[i] = Math.abs(x) >= half ? 0 : (x === 0 ? 1 : Math.sin(a) / a) * w; sum += t[i]; }
    for (let i = 0; i < size; i++) t[i] /= sum;
    table.set(p, t);
    return t;
  };
  let old = new Float32Array(half - 1), at = 0; // `at` counts in steps of 1/L of an input sample.
  function add(x, last) {
    const all = new Float32Array(old.length + x.length + (last ? half : 0));
    all.set(old); all.set(x, old.length);
    const out = new Float32Array(Math.max(0, Math.ceil(((all.length - size + 1) * L - at) / M)));
    let n = 0;
    for (;;) { const i = Math.floor(at / L); if (i + size > all.length) break; const t = phase(at - i * L); let s = 0; for (let k = 0; k < size; k++) s += all[i + k] * t[k]; out[n++] = s; at += M; }
    const used = Math.min(Math.floor(at / L), all.length);
    at -= used * L;
    old = all.slice(used);
    return out.subarray(0, n).slice();
  }
  return { add: (x) => add(x), end: () => add(new Float32Array(0), true) };
}
/** The microphone as 16 kHz mono pieces with a level from 0 to 1. Nothing is recorded before `start` and after `stop`. */
export async function openMicrophone({ device, onData, onLevel, onLost }) {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true, ...(device ? { deviceId: { exact: device } } : {}) } }); }
  catch (e) { throw Error(e.name === "NotFoundError" || e.name === "OverconstrainedError" ? "No microphone was found. Connect one, or choose another microphone." : e.name === "NotAllowedError" ? "Windows does not allow the microphone. Turn it on in Windows Settings, Privacy, Microphone." : "The microphone could not be started. Another program may be using it."); }
  const audio = new window.AudioContext({ sampleRate: 16000, latencyHint: "interactive" });
  try { await audio.audioWorklet.addModule("./vox-mic.js"); } catch (e) { stream.getTracks().forEach((t) => t.stop()); audio.close(); throw e; }
  const input = audio.createMediaStreamSource(stream), node = new window.AudioWorkletNode(audio, "vox-mic", { numberOfOutputs: 1 }), quiet = audio.createGain();
  quiet.gain.value = 0;
  input.connect(node).connect(quiet).connect(audio.destination);
  let on = true, flushed;
  node.port.onmessage = ({ data }) => { if (data.end) return flushed?.(); let s = 0; for (const v of data.samples) s += v * v; onLevel?.(Math.min(1, Math.sqrt(s / Math.max(1, data.samples.length)) * 7)); onData(data.samples); };
  stream.getAudioTracks()[0].addEventListener("ended", () => on && onLost?.());
  return { label: stream.getAudioTracks()[0].label, async stop() { if (!on) return; on = false; await new Promise((ok) => { flushed = ok; node.port.postMessage("end"); setTimeout(ok, 400); }); stream.getTracks().forEach((t) => t.stop()); await audio.close().catch(() => {}); } };
}
export const minutes = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), p = (n) => String(n).padStart(2, "0"); return (h ? h + ":" + p(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ":" + p(s % 60); };
