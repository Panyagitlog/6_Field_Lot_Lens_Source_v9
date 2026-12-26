// Collects microphone samples in pieces of a tenth of a second.
class VoxMic extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(1600); this.n = 0; this.port.onmessage = () => { this.flush(); this.port.postMessage({ end: true }); this.over = true; }; }
  flush() { if (this.n) this.port.postMessage({ samples: this.buffer.slice(0, this.n) }); this.n = 0; }
  process([input]) { const x = input[0]; if (x) for (let i = 0; i < x.length; i++) { this.buffer[this.n++] = x[i]; if (this.n === 1600) this.flush(); } return !this.over; }
}
registerProcessor("vox-mic", VoxMic);
