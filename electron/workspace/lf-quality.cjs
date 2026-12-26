"use strict";
// LectureFlow recording quality. Pure functions: bitrates for a size limit, and FFmpeg arguments for the final file.
//
// A size limit is a bitrate: 500 MB for one hour is about 1.07 Mbit/s for picture and sound together. The live
// recorder of Chromium writes H.264, which needs far more than that for a sharp picture, so with FFmpeg present the
// lecture is first recorded at a higher "master" quality and then encoded once more (HEVC or H.264, two passes) to
// fit the limit. Without FFmpeg the live recording itself is capped at the limit.
const RES = { "720p": [1280, 720], "1080p": [1920, 1080], "1440p": [2560, 1440], "2160p": [3840, 2160] };
const AUDIO_BPS = 96000;
const MARGIN = 0.95; // MP4 overhead and encoder drift stay inside the limit.

/** Bits per second for picture and sound so that `seconds` of recording stay under `mb` megabytes (1 MB = 1,000,000 bytes). */
function budget(mb, seconds) {
  if (!(mb > 0) || !(seconds > 0)) throw Error("A size limit and a duration are needed.");
  const total = Math.floor((mb * 1e6 * 8 * MARGIN) / seconds);
  const audio = Math.min(AUDIO_BPS, Math.floor(total * 0.15));
  return { total, audio, video: total - audio };
}
/** Expected size in bytes of `seconds` at `bps`. */
const size = (bps, seconds) => Math.round((bps * seconds) / 8);

/**
 * The plan for one recording.
 * o: { resolution, fps, limitMB (per hour, 0 = no limit), bitrateKbps (fixed live bitrate when no limit), ffmpeg (bool) }
 * Returns live recorder settings and, with a limit and FFmpeg, the final encode.
 */
function plan(o, seconds) {
  const [w, h] = RES[o.resolution] || RES["1080p"];
  const fps = Math.min(60, Math.max(5, Math.round(o.fps || 30)));
  const notes = [];
  if (h > 1080) notes.push("Google Meet sends a presentation at 1080p at most, and the recording captures the meeting view at its size on screen. A 4K file mostly holds enlarged pixels, not more detail.");
  if (!o.limitMB) {
    const v = Math.max(500, Math.round(o.bitrateKbps || (h > 1080 ? 12000 : h > 720 ? 5000 : 2500))) * 1000;
    return { width: w, height: h, fps, live: { video: v, audio: 128000 }, final: null, expected: size(v + 128000, seconds), notes };
  }
  const perHour = budget(o.limitMB, 3600);
  const b = { ...perHour, total: perHour.total };
  const lowFor = { 720: 400000, 1080: 700000, 1440: 1200000, 2160: 2500000 }[h] || 700000;
  if (b.video < lowFor) notes.push("This size limit is very low for " + o.resolution + ". Expect a soft picture in fast motion. 1080p gives the best real quality for this size.");
  if (o.ffmpeg) {
    // Master: enough for a clean source; the final encode removes the excess.
    const master = Math.min(h > 1080 ? 16000000 : 8000000, Math.max(4000000, b.video * 4));
    return { width: w, height: h, fps, live: { video: master, audio: 128000 }, final: { video: b.video, audio: b.audio, limitBytes: Math.max(1e6, Math.floor((o.limitMB * 1e6 * seconds) / 3600)) }, expected: size(b.total, seconds), notes };
  }
  notes.push("FFmpeg was not found, so the live recording itself is capped at the size limit. Install FFmpeg for a sharper picture at the same size.");
  return { width: w, height: h, fps, live: { video: b.video, audio: b.audio }, final: null, expected: size(b.total, seconds), notes };
}
/** Order of preference for the final encode. Hardware encoders first: they keep the processor free. */
const ENCODERS = {
  hevc: ["hevc_qsv", "hevc_nvenc", "hevc_amf", "libx265"],
  h264: ["h264_qsv", "h264_nvenc", "h264_amf", "libx264"],
};
/**
 * FFmpeg argument lists for the final encode. Software encoders use two passes for an exact size; hardware encoders
 * use one pass with a capped bitrate, and the caller checks the size afterwards.
 */
function encodeArgs({ input, output, encoder, video, audio, width, height, fps, passlog, preset = "faster" }) {
  const vf = ["scale=w=" + width + ":h=" + height + ":force_original_aspect_ratio=decrease:flags=lanczos", "pad=" + width + ":" + height + ":(ow-iw)/2:(oh-ih)/2", "fps=" + fps].join(",");
  const k = (n) => Math.round(n / 1000) + "k";
  const common = ["-hide_banner", "-nostdin", "-y", "-i", input, "-vf", vf, "-pix_fmt", encoder.endsWith("_qsv") ? "nv12" : "yuv420p"];
  const hevcTag = encoder.startsWith("hevc") || encoder === "libx265" ? ["-tag:v", "hvc1"] : [];
  const out = ["-c:a", "aac", "-b:a", k(audio), "-ac", "2", "-movflags", "+faststart", output];
  if (encoder === "libx265" || encoder === "libx264") {
    const p = (n) => encoder === "libx265" ? ["-x265-params", "pass=" + n + ":stats=" + passlog.replace(/\\/g, "/").replace(/:/g, "\\:") + ":log-level=error"] : ["-pass", String(n), "-passlogfile", passlog];
    return [
      [...common, "-c:v", encoder, "-preset", preset, "-b:v", k(video), ...p(1), "-an", "-f", "null", process.platform === "win32" ? "NUL" : "/dev/null"],
      [...common, "-c:v", encoder, "-preset", preset, "-b:v", k(video), ...p(2), ...hevcTag, ...out],
    ];
  }
  return [[...common, "-c:v", encoder, "-b:v", k(video), "-maxrate", k(video * 1.5), "-bufsize", k(video * 2), ...hevcTag, ...out]];
}
/** Live recorder container types, best first. MP4 avoids a conversion; WebM is the fallback of older engines. */
const LIVE_TYPES = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1,opus", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
module.exports = { RES, budget, size, plan, encodeArgs, ENCODERS, LIVE_TYPES, AUDIO_BPS };
