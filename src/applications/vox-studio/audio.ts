export function encode(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(Error("Could not read audio."));
    reader.readAsDataURL(blob);
  });
}
export function samples(audio: string) {
  const bytes = Uint8Array.from(atob(audio), (c) => c.charCodeAt(0));
  return new Int16Array(bytes.buffer, 44);
}
export async function edit(
  audio: string,
  from: number,
  to: number,
  kind: string,
  gain: number,
  extra?: string,
) {
  const data = samples(audio),
    start = Math.round(from * 22050),
    end = Math.min(data.length, Math.round(to * 22050));
  if (end <= start) throw Error("Select part of the waveform first.");
  const section = data.subarray(start, end);
  let output = data;
  if (kind === "Trim") output = section;
  else if (kind === "Delete") {
    output = new Int16Array(data.length - section.length);
    output.set(data.subarray(0, start));
    output.set(data.subarray(end), start);
  } else if (kind === "Merge" && extra) {
    const tail = samples(extra);
    output = new Int16Array(data.length + tail.length);
    output.set(data);
    output.set(tail, data.length);
  } else if (kind === "Remove silence") {
    const kept = new Int16Array(data.length);
    let n = 0;
    for (let i = 0; i < data.length; i += 441) {
      const frame = data.subarray(i, i + 441);
      if (i < start || i >= end || frame.some((x) => Math.abs(x) > 350)) {
        kept.set(frame, n);
        n += frame.length;
      }
    }
    output = kept.slice(0, n);
  } else {
    const scale =
      kind === "Normalize"
        ? 30000 / section.reduce((p, v) => Math.max(p, Math.abs(v)), 1)
        : gain;
    section.forEach((v, i) => {
      const f = i / Math.max(1, section.length - 1);
      section[i] = Math.max(
        -32768,
        Math.min(
          32767,
          v * (kind === "Fade in" ? f : kind === "Fade out" ? 1 - f : scale),
        ),
      );
    });
  }
  if (output.length < 5513 || output.length > 22050 * 300)
    throw Error("Keep between 0.25 and 300 seconds.");
  const header = data.buffer.slice(0, 44),
    view = new DataView(header);
  view.setUint32(4, 36 + output.byteLength, true);
  view.setUint32(40, output.byteLength, true);
  return encode(new Blob([header, output], { type: "audio/wav" }));
}
