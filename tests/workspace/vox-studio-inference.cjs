const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { createVox } = require("../../electron/workspace/vox.cjs");
const { execute } = require("../../electron/vox-studio/studio.cjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vox-smoke-"));
const local =
  process.argv[2] || path.join(process.env.LOCALAPPDATA, "6 Field Lot Lens");
const out = path.resolve(process.argv[3] || "test-output/vox-studio");
fs.mkdirSync(out, { recursive: true });
const v = createVox({
  dir,
  ui: { local },
  who: () => ({ id: "offline-test", role: "SUPER_ADMIN" }),
  audit: { write() {} },
  emit() {},
});
const run = (a) => execute(a, new AbortController().signal, () => {});
(async () => {
  try {
    const check = await run({ action: "check" });
    console.log(check);
    const speech = (text, language, voice) =>
      v.ops["vox.preview"][1]({ text, language, voice, speed: 1, pause: 1 });
    const reference = await speech(
      "This is a synthetic test voice for local testing. Please check the microphone and read the next line clearly.",
      "en",
      16,
    );
    let embedding;
    if (v.models.installed("openvoice")) {
      const r = await run({
        action: "profile",
        paths: v.models.paths("openvoice"),
        audio: reference.wav.toString("base64"),
        mode: "Balanced",
      });
      assert.equal(r.embedding.length, 256);
      embedding = r.embedding;
    } else console.log("SKIP conversion: OpenVoice not installed");
    for (const [lang, text] of [
      ["en", "Welcome to our audio studio. We are testing the sound today."],
      ["hi", "नमस्ते, आज हम अपनी आवाज़ की जाँच कर रहे हैं।"],
      ["mr", "नमस्कार, आज आपण आवाजाची चाचणी करत आहोत."],
    ]) {
      const s = await speech(text, lang, lang === "en" ? 3 : 31);
      assert.ok(s.wav.length > 24000);
      const original = await run({
        action: "decode",
        audio: s.wav.toString("base64"),
      });
      console.log(lang, original.stats);
      assert.ok(original.stats.active > 0.3);
      fs.writeFileSync(path.join(out, lang + "-base.wav"), s.wav);
      if (embedding) {
        const converted = await run({
          action: "morph",
          audio: original.audio,
          mode: "Balanced",
          paths: v.models.paths("openvoice"),
          embedding,
          strength: 1,
        });
        assert.notEqual(converted.audio, original.audio);
        assert.equal(converted.audio.length, original.audio.length);
        fs.writeFileSync(
          path.join(out, lang + "-AI.wav"),
          Buffer.from(converted.audio, "base64"),
        );
      }
      if (lang === "en")
        for (const format of ["wav", "wav24", "flac", "mp3", "ogg", "m4a"]) {
          const r = await run({
            action: "export",
            format,
            audio: original.audio,
            rate: 44100,
            channels: 1,
            kbps: 128,
          });
          const decoded = await run({ action: "decode", audio: r.audio });
          assert.ok(
            Math.abs(decoded.stats.seconds - original.stats.seconds) < 0.25,
          );
          console.log(format, "round trip OK");
        }
    }
  } finally {
    v.reset();
    fs.rmSync(dir, { force: true, recursive: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
