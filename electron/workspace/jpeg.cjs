"use strict";
// Lossless JPEG optimisation. Baseline Huffman data is re-coded with optimal tables (the jpegtran -optimize
// approach). Quantised coefficients are copied symbol for symbol, so decoded pixels are identical and all
// metadata segments stay in place. Progressive and arithmetic files return null and are left unchanged.
function readTables(b, p, end, tables) {
  while (p < end) {
    const id = b[p++],
      counts = b.subarray(p, p + 16);
    p += 16;
    const lut = new Uint16Array(65536);
    let code = 0,
      k = p;
    for (let len = 1; len <= 16; len++) {
      for (let i = 0; i < counts[len - 1]; i++) {
        const from = code << (16 - len);
        lut.fill((len << 8) | b[k++], from, from + (1 << (16 - len)));
        code++;
      }
      code <<= 1;
    }
    tables[id] = lut;
    p = k;
  }
}
// JPEG Annex K.2: optimal code lengths limited to 16 bits, reserving the all-ones code.
function optimalTable(freqIn) {
  const freq = new Float64Array(257);
  freq.set(freqIn);
  freq[256] = 1;
  const size = new Int32Array(257),
    others = new Int32Array(257).fill(-1);
  for (;;) {
    let a = -1,
      c = -1;
    for (let i = 0; i <= 256; i++) if (freq[i] && (a < 0 || freq[i] <= freq[a])) a = i;
    for (let i = 0; i <= 256; i++) if (freq[i] && i !== a && (c < 0 || freq[i] <= freq[c])) c = i;
    if (c < 0) break;
    freq[a] += freq[c];
    freq[c] = 0;
    for (size[a]++; others[a] >= 0; ) size[(a = others[a])]++;
    others[a] = c;
    for (size[c]++; others[c] >= 0; ) size[(c = others[c])]++;
  }
  const bits = new Int32Array(258);
  for (let i = 0; i <= 256; i++) if (size[i]) bits[size[i]]++;
  for (let i = 257; i > 16; i--)
    while (bits[i] > 0) {
      let j = i - 2;
      while (!bits[j]) j--;
      bits[i] -= 2;
      bits[i - 1]++;
      bits[j + 1] += 2;
      bits[j]--;
    }
  let i = 16;
  while (i && !bits[i]) i--;
  bits[i]--;
  const values = [];
  for (let len = 1; len <= 257; len++) for (let s = 0; s < 256; s++) if (size[s] === len) values.push(s);
  const codes = new Uint32Array(256),
    lens = new Uint8Array(256);
  let code = 0,
    k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let n = 0; n < bits[len]; n++) {
      codes[values[k]] = code++;
      lens[values[k++]] = len;
    }
    code <<= 1;
  }
  return { bits: Array.from(bits.subarray(1, 17)), values, codes, lens };
}
class Reader {
  constructor(b, p) {
    this.b = b;
    this.p = p;
    this.acc = 0;
    this.n = 0;
    this.pad = 0;
  }
  fill() {
    while (this.n <= 16) {
      let v = this.b[this.p];
      if (v === undefined) v = this.pad = 0;
      else if (v === 0xff) {
        if (this.b[this.p + 1] === 0) this.p += 2;
        else {
          this.pad += 8;
          if (this.pad > 64) throw Error("Truncated JPEG data.");
          this.acc = ((this.acc << 8) | 0xff) >>> 0;
          this.n += 8;
          continue;
        }
      } else this.p++;
      this.acc = ((this.acc << 8) | v) >>> 0;
      this.n += 8;
    }
  }
  symbol(lut) {
    this.fill();
    const e = lut[(this.acc >>> (this.n - 16)) & 0xffff];
    if (!e) throw Error("Invalid JPEG code.");
    this.n -= e >> 8;
    return e & 255;
  }
  bits(k) {
    if (!k) return 0;
    this.fill();
    this.n -= k;
    return (this.acc >>> this.n) & ((1 << k) - 1);
  }
  restart() {
    this.acc = this.n = this.pad = 0;
    while (this.b[this.p] === 0xff && this.b[this.p + 1] === 0xff) this.p++;
    if (this.b[this.p] !== 0xff || (this.b[this.p + 1] & 0xf8) !== 0xd0) throw Error("Missing JPEG restart marker.");
    this.p += 2;
  }
}
class Writer {
  constructor(size) {
    this.b = Buffer.allocUnsafe(size);
    this.p = 0;
    this.acc = 0;
    this.n = 0;
  }
  room() {
    if (this.p + 16 < this.b.length) return;
    const next = Buffer.allocUnsafe(this.b.length * 2);
    this.b.copy(next, 0, 0, this.p);
    this.b = next;
  }
  put(v, k) {
    if (!k) return;
    this.acc = ((this.acc << k) | v) >>> 0;
    this.n += k;
    this.room();
    while (this.n >= 8) {
      const x = (this.acc >>> (this.n - 8)) & 255;
      this.b[this.p++] = x;
      if (x === 255) this.b[this.p++] = 0;
      this.n -= 8;
    }
    this.acc &= (1 << this.n) - 1;
  }
  align() {
    if (this.n) this.put((1 << (8 - this.n)) - 1, 8 - this.n);
  }
  raw(...v) {
    this.room();
    for (const x of v) this.b[this.p++] = x;
  }
}
function walk(b, start, scan, frame, dri, tables, onSymbol, onRestart) {
  const r = new Reader(b, start);
  const block = (c) => {
    let s = r.symbol(tables[c.td]);
    if (s > 11) throw Error("Unsupported JPEG precision.");
    onSymbol(c.td, s, r.bits(s), s);
    for (let k = 1; k < 64; ) {
      s = r.symbol(tables[16 + c.ta]);
      const size = s & 15,
        run = s >> 4;
      onSymbol(16 + c.ta, s, r.bits(size), size);
      if (!size) {
        if (run !== 15) break;
        k += 16;
      } else k += run + 1;
      if (k > 64) throw Error("Invalid JPEG block.");
    }
  };
  let units, each;
  if (scan.length === 1) {
    const c = scan[0];
    units = Math.ceil(Math.ceil((frame.w * c.h) / frame.hmax) / 8) * Math.ceil(Math.ceil((frame.h * c.v) / frame.vmax) / 8);
    each = () => block(c);
  } else {
    units = Math.ceil(frame.w / (8 * frame.hmax)) * Math.ceil(frame.h / (8 * frame.vmax));
    each = () => {
      for (const c of scan) for (let i = c.h * c.v; i > 0; i--) block(c);
    };
  }
  for (let i = 0; i < units; i++) {
    if (dri && i && i % dri === 0) {
      r.restart();
      onRestart((i / dri - 1) & 7);
    }
    each();
  }
  while (!(b[r.p] === 0xff && b[r.p + 1] && b[r.p + 1] !== 0xff)) {
    if (r.p >= b.length) throw Error("Missing JPEG end marker.");
    r.p++;
  }
  return r.p;
}
function optimiseJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [b.subarray(0, 2)],
    tables = {};
  let p = 2,
    frame = null,
    dri = 0;
  for (;;) {
    while (b[p] === 0xff && b[p + 1] === 0xff) p++;
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xd9) {
      out.push(b.subarray(p)); // Keep EOI and any trailing bytes.
      break;
    }
    const len = b.readUInt16BE(p + 2),
      body = p + 4,
      end = p + 2 + len;
    if (end > b.length) return null;
    if (m === 0xc4) readTables(b, body, end, tables);
    else if (m === 0xc0 || m === 0xc1) {
      if (b[body] !== 8) return null;
      frame = { h: b.readUInt16BE(body + 1), w: b.readUInt16BE(body + 3), comps: {} };
      if (!frame.h) return null;
      for (let i = 0; i < b[body + 5]; i++) {
        const q = body + 6 + i * 3;
        frame.comps[b[q]] = { h: b[q + 1] >> 4, v: b[q + 1] & 15 };
      }
      const all = Object.values(frame.comps);
      frame.hmax = Math.max(...all.map((c) => c.h));
      frame.vmax = Math.max(...all.map((c) => c.v));
      out.push(b.subarray(p, end));
    } else if (m >= 0xc2 && m <= 0xcf && m !== 0xc8 && m !== 0xcc) return null;
    else if (m === 0xcc) return null;
    else if (m === 0xda) {
      if (!frame) return null;
      const n = b[body],
        scan = [];
      for (let i = 0; i < n; i++) {
        const c = frame.comps[b[body + 1 + i * 2]],
          t = b[body + 2 + i * 2];
        if (!c || !tables[t >> 4] || !tables[16 + (t & 15)]) return null;
        scan.push({ ...c, td: t >> 4, ta: t & 15 });
      }
      const freq = {};
      for (const c of scan) {
        freq[c.td] ??= new Float64Array(256);
        freq[16 + c.ta] ??= new Float64Array(256);
      }
      const next = walk(b, end, scan, frame, dri, tables, (t, s) => freq[t][s]++, () => {});
      const best = {},
        dht = [];
      for (const [id, f] of Object.entries(freq)) {
        const t = (best[id] = optimalTable(f));
        dht.push(+id, ...t.bits, ...t.values);
      }
      const seg = Buffer.from([0xff, 0xc4, 0, 0, ...dht]);
      seg.writeUInt16BE(dht.length + 2, 2);
      out.push(seg, b.subarray(p, end));
      const w = new Writer(Math.max(1024, next - end));
      walk(b, end, scan, frame, dri, tables, (t, s, extra, k) => {
          const x = best[t];
          w.put(x.codes[s], x.lens[s]);
          w.put(extra, k);
        }, (i) => {
          w.align();
          w.raw(0xff, 0xd0 + i);
        });
      w.align();
      out.push(w.b.subarray(0, w.p));
      p = next;
      continue;
    } else {
      if (m === 0xdd) dri = b.readUInt16BE(body);
      out.push(b.subarray(p, end));
    }
    p = end;
  }
  const result = Buffer.concat(out);
  return result.length < b.length ? result : null;
}
module.exports = { optimiseJpeg };
