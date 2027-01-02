"use strict";
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const V = require("../validators.cjs");
const root = path.resolve(__dirname, "../..");
const script = path
  .join(__dirname, "engine.py")
  .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
const installedPython = path.join(
  process.env.LOCALAPPDATA || os.homedir(),
  "VoxStudio",
  "runtime",
  "Scripts",
  "python.exe",
);
const developmentPython = path.join(
  path.parse(root).root,
  "VoxStudio/runtime/Scripts/python.exe",
);
const python =
  !root.includes("app.asar") && fs.existsSync(developmentPython)
    ? developmentPython
    : installedPython;

function execute(request, signal, progress) {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) =>
        /^(SystemRoot|ComSpec|TEMP|TMP|LOCALAPPDATA|USERPROFILE|WINDIR|PROGRAMDATA|NUMBER_OF_PROCESSORS)$/i.test(
          k,
        ),
      ),
    );
    const proc = spawn(python, ["-I", "-B", script], {
      env,
      windowsHide: true,
      signal,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const fail = () =>
      reject(
        Error(
          signal.aborted
            ? "Processing cancelled."
            : "Vox runtime unavailable. Run the Windows setup script and check available memory.",
        ),
      );
    proc.on("error", fail);
    proc.stdin.on("error", fail);
    let pending = "",
      result;
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      pending += chunk;
      let i;
      while ((i = pending.indexOf("\n")) >= 0) {
        try {
          const msg = JSON.parse(pending.slice(0, i));
          if (msg.error) reject(Error(msg.error));
          else if (msg.result) result = msg.result;
          else progress(msg);
        } catch {
          proc.kill();
          fail();
        }
        pending = pending.slice(i + 1);
      }
    });
    proc.on("close", (code) =>
      code === 0 && result && !signal.aborted ? resolve(result) : fail(),
    );
    proc.stdin.end(JSON.stringify(request));
  });
}

function createStudio({
  home,
  protect,
  read,
  write,
  models,
  ops,
  audit,
  who,
  ui,
  access,
  narrate,
  countSpeakers,
}) {
  let current,
    epoch = 0;
  const stop = () => {
    epoch++;
    current?.abort();
  };
  const call = async (a) => {
    const user = who(),
      generation = epoch;
    if (
      user.role !== "SUPER_ADMIN" &&
      ((user.allowedApps !== null &&
        !user.allowedApps?.includes("vox_studio")) ||
        user.surpriseApps?.includes("vox_studio"))
    )
      throw Error("Vox Studio access is not enabled for this account.");
    if (!protect)
      throw Error(
        "Windows secure storage is unavailable. No voice data was saved.",
      );
    const file = path.join(home(), "studio.voxproj");
    const timeline = path.join(home(), "timeline.bin");
    const assertCurrent = () => {
      if (epoch !== generation || who().id !== user.id)
        throw Error("Session ended.");
    };
    if (a.action === "cancel") {
      stop();
      return true;
    }
    if (a.action === "progress") return current?.progress || null;
    if (a.action === "timeline") {
      if (
        !Array.isArray(a.clips) ||
        a.clips.length > 6 ||
        a.clips.some(
          (s) =>
            typeof s !== "string" ||
            !s.startsWith("UklGR") ||
            s.length > 18000000,
        )
      )
        throw Error("Invalid audio history.");
      if (a.clips.reduce((n, s) => n + s.length, 0) > 38000000)
        throw Error("Timeline exceeds the recovery limit.");
      await write(timeline, {
        owner: user.id,
        clips: a.clips,
        pos: V.intRange(a.pos, "position", -1, a.clips.length - 1),
      });
      return true;
    }
    if (a.action === "restore") {
      if (!fs.existsSync(timeline)) return null;
      const data = await read(timeline);
      assertCurrent();
      if (data.owner !== user.id) throw Error("Project owner mismatch.");
      return data;
    }
    if (a.action === "check")
      return execute(
        { action: "check" },
        new AbortController().signal,
        () => {},
      );
    if (current) throw Error("Wait for the current Vox job or cancel it.");
    const controller = (current = new AbortController());
    try {
      const db = fs.existsSync(file)
        ? await read(file)
        : { version: 1, profiles: [], project: {} };
      assertCurrent();
      if (db.profiles.some((p) => p.owner !== user.id))
        throw Error("Profile owner mismatch.");
      const profile = db.profiles.find((p) => p.id === a.id);
      const save = async () => {
        assertCurrent();
        await write(file, db);
      };
      if (a.action === "state") {
        const disk = await fs.promises.statfs(
          path.parse(models.paths("kokoro").model).root ||
            path.parse(home()).root,
        );
        return {
          profiles: db.profiles.map(({ embedding, preview, ...p }) => ({
            ...p,
            bytes: Buffer.byteLength(
              JSON.stringify({ embedding, preview, ...p }),
            ),
          })),
          project: db.project,
          models: models.view(),
          cpu: os.cpus()[0].model,
          ram: os.freemem(),
          free: disk.bavail * disk.bsize,
          runtime: fs.existsSync(python),
          folder: path.dirname(path.dirname(models.paths("kokoro").model)),
        };
      }
      if (a.action === "project") {
        const text = JSON.stringify(a.project);
        if (!text || text.length > 400000 || !V.isPlainObject(a.project))
          throw Error("Invalid project.");
        db.project = a.project;
        await save();
        return true;
      }
      if (a.action === "model") {
        const op = V.oneOf(a.op, "operation", ["download", "forget", "folder"]);
        return ops["vox." + op]({ id: a.model });
      }
      if (a.action === "document") {
        const [p] = await ui.pick({
          title: "Import script",
          kind: "script",
          extensions: ["txt", "pdf", "docx"],
          multiple: false,
        });
        if (!p) return null;
        access.grantFile(p);
        return ops["vox.document"]({ path: p });
      }
      if (a.action === "export") {
        const format = V.oneOf(a.format, "format", [
          "wav",
          "wav24",
          "mp3",
          "flac",
          "m4a",
          "ogg",
          "mp4",
        ]);
        const name = V.str(a.name, "name", { max: 80, allowEmpty: false });
        if (/[\\/:*?"<>|\x00-\x1f]/.test(name))
          throw Error("Choose a valid filename.");
        if (typeof a.audio !== "string" || a.audio.length > 48000000)
          throw Error("Choose a shorter clip.");
        let video;
        if (format === "mp4") {
          if (a.authorized !== true)
            throw Error(
              "Confirm permission to replace this video’s narration.",
            );
          [video] = await ui.pick({
            title: "Select an authorized MP4 video",
            kind: "media",
            extensions: ["mp4"],
            multiple: false,
          });
          if (!video) return null;
          assertCurrent();
          if (
            path.extname(video).toLowerCase() !== ".mp4" ||
            access.isRestricted(video) ||
            (await fs.promises.stat(video)).size > 36 * 1024 * 1024
          )
            throw Error("Use a local MP4 under 36 MB.");
        }
        const [folder] = await ui.pick({
          title: "Export audio",
          kind: "output",
          folder: true,
          create: true,
        });
        if (!folder) return null;
        if (access.isRestricted(folder))
          throw Error("Choose a personal export folder.");
        const out = path.join(
          folder,
          "Vox-AI-" + name + "." + (format === "wav24" ? "wav" : format),
        );
        const result = await execute(
          {
            action: "export",
            video,
            audio: a.audio,
            format,
            rate: V.oneOf(a.rate, "rate", [16000, 22050, 44100, 48000]),
            channels: V.oneOf(a.channels, "channels", [1, 2]),
            kbps: V.intRange(a.kbps, "bitrate", 64, 320),
          },
          controller.signal,
          () => {},
        );
        assertCurrent();
        await fs.promises.writeFile(out, Buffer.from(result.audio, "base64"), {
          flag: "wx",
        });
        audit.write({
          app: "vox_studio",
          action: "Audio export: " + format,
          result: "success",
        });
        return out;
      }
      if (
        [
          "preview",
          "favorite",
          "rename",
          "delete",
          "duplicate",
          "morph",
          "speak",
        ].includes(a.action) &&
        !profile?.authorizedAt
      )
        throw Error("Select an authorized voice first.");
      if (a.action === "preview") return profile.preview;
      if (a.action === "favorite") profile.favorite = !profile.favorite;
      else if (a.action === "rename")
        profile.name = V.str(a.name, "name", { max: 64, allowEmpty: false });
      else if (a.action === "duplicate")
        db.profiles.push({
          ...profile,
          id: randomUUID(),
          name: profile.name.slice(0, 55) + " copy",
        });
      else if (a.action === "delete")
        db.profiles = db.profiles.filter((p) => p !== profile);
      else {
        const action = V.oneOf(a.action, "operation", [
          "decode",
          "profile",
          "morph",
          "speak",
        ]);
        if (action === "profile" && a.authorized !== true)
          throw Error("Confirm speaker permission first.");
        if (action !== "decode" && !models.installed("openvoice"))
          throw Error("Install OpenVoice V2 in Models first.");
        let audio = a.audio;
        if (action === "speak") {
          const r = await narrate(
            {
              text: a.text,
              language: a.lang,
              voice: a.lang === "en" ? 3 : 31,
              speed: a.speed,
              pause: a.pause,
            },
            controller.signal,
            (p) => {
              controller.progress = p;
            },
          );
          audio = r.toString("base64");
        }
        assertCurrent();
        if (
          typeof audio !== "string" ||
          !audio.length ||
          audio.length > 48 * 1024 * 1024
        )
          throw Error("Choose audio under 36 MB.");
        const result = await execute(
          {
            action: action === "speak" ? "morph" : action,
            audio,
            clean: a.clean === true,
            mode: V.oneOf(a.mode || "Balanced", "mode", [
              "Eco",
              "Balanced",
              "Studio",
            ]),
            strength: V.intRange(a.strength ?? 100, "strength", 1, 100) / 100,
            paths: models.paths("openvoice"),
            embedding: profile?.embedding,
            checkSpeakers:
              (action === "decode" || action === "profile") &&
              models.installed("speakers"),
          },
          controller.signal,
          (p) => {
            controller.progress = p;
          },
        );
        assertCurrent();
        if (result.speakerAudio) {
          const count = await countSpeakers(
            Buffer.from(result.speakerAudio, "base64"),
          );
          delete result.speakerAudio;
          assertCurrent();
          if (count > 1) {
            if (action === "profile")
              throw Error(
                "Multiple speakers detected. Trim to one speaker before saving.",
              );
            result.stats.warnings.push(
              "Multiple speakers detected. Trim to one speaker.",
            );
          }
        }
        if (action === "decode") return result;
        if (action === "profile") {
          const id = randomUUID();
          db.profiles.push({
            ...result,
            id,
            name: V.str(a.name, "name", { max: 64, allowEmpty: false }),
            authorizedAt: Date.now(),
            owner: user.id,
          });
          await save();
          audit.write({
            app: "vox_studio",
            action: "Authorized voice profile created",
            result: "success",
          });
          return { id };
        }
        profile.lastUsed = Date.now();
        await save();
        return result;
      }
      await save();
      return true;
    } finally {
      if (current === controller) current = null;
    }
  };
  return { call, stop, busy: () => !!current };
}
module.exports = { createStudio, execute };
