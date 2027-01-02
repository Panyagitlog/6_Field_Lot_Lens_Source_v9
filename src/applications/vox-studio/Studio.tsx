import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Mic,
  Square,
  Upload,
  Boxes,
  Star,
  Headphones,
  CircleHelp,
  Trash2,
} from "lucide-react";
import { ws, useWorkspace, isActive } from "../../workspace/ws.js";
import { useShell, Progress } from "../../workspace/parts.jsx";
import { encode, samples, edit } from "./audio";
import "./studio.css";
const tabs = [
  "Voice Lab",
  "Voice Morph",
  "Script Studio",
  "Live Voice",
  "Audio Studio",
  "Voice Library",
];
const call = (action: string, args: Record<string, unknown> = {}) =>
  ws("vox_studio.call", { action, ...args });
type Profile = {
  bytes: number;
  id: string;
  name: string;
  authorizedAt: number;
  lastUsed?: number;
  favorite?: boolean;
  stats: { seconds: number };
};
type Model = {
  id: string;
  name: string;
  installed: boolean;
  license: string;
  by: string;
  for: string;
  disk: number;
  size: number;
  kept: number;
  languages: string;
};
type State = {
  free: number;
  models: Model[];
  profiles: Profile[];
  project: typeof initial;
  ram: number;
  cpu: string;
  folder: string;
};
const initial = {
  id: "",
  text: "",
  lang: "en",
  mode: "Balanced",
  speed: 1,
  pause: 1,
  strength: 100,
  dictionary: "",
};

const mb = (v: number) => Math.round(v / 1e6) + " MB";
export default function Studio({ light }: { light: boolean }) {
  const [workspace] = useWorkspace(),
    { open } = useShell();
  const [state, setState] = useState<State>(),
    [project, set] = useState(initial),
    [tab, go] = useState(0),
    [name, rename] = useState(""),
    [consent, agree] = useState(false);
  const [clips, history] = useState<string[]>([]),
    [pos, seek] = useState(-1),
    [result, render] = useState(""),
    [after, compare] = useState(false);
  const [stats, report] = useState<{
      warnings: string[];
      sourceRate?: number;
      channels?: string;
      level: number;
      floor: number;
      seconds: number;
    }>(),
    [message, note] = useState(""),
    [busy, work] = useState(""),
    [progress, percent] = useState(0);
  const [devices, inputs] = useState<MediaDeviceInfo[]>([]),
    [mic, pick] = useState(""),
    [sink, output] = useState(""),
    [live, recording] = useState(false),
    [elapsed, time] = useState(0);
  const [start, left] = useState(0),
    [end, right] = useState(0),
    [gain, volume] = useState(1),
    [zoom, scale] = useState(1),
    [query, search] = useState(""),
    [fav, filter] = useState(false);
  const [format, codec] = useState("wav"),
    [filename, title] = useState("Take-01"),
    [rate, hz] = useState(22050),
    [channels, ch] = useState(1),
    [kbps, quality] = useState(128),
    [ready, engine] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null),
    player = useRef<HTMLAudioElement>(null),
    stop = useRef<() => void>(() => {}),
    alive = useRef(true),
    [level, meter] = useState(0);
  const clip = clips[pos] || "",
    audio = after ? result : clip,
    pcm = useMemo(() => (audio ? samples(audio) : null), [audio]),
    duration = (pcm?.length || 0) / 22050;
  const sound = useMemo(
    () =>
      pcm
        ? URL.createObjectURL(new Blob([pcm.buffer], { type: "audio/wav" }))
        : "",
    [pcm],
  );
  useEffect(
    () => () => {
      if (sound) URL.revokeObjectURL(sound);
    },
    [sound],
  );
  const update = (v: Partial<typeof initial>) => set((p) => ({ ...p, ...v }));
  const [restored, finishRestore] = useState(false);
  const [queue, setQueue] = useState<File[]>([]);
  const [takes, setTakes] = useState<{ name: string; audio: string }[]>([]);
  const cancelled = useRef(false);
  const error = (e: Error) => note(e.message);
  async function refresh(init = false) {
    const s = await call("state");
    setState(s);
    if (init) set({ ...initial, ...s.project });
  }
  useEffect(() => {
    alive.current = true;
    refresh(true)
      .then(() => call("restore"))
      .then((saved) => {
        if (saved?.clips.length) {
          history(saved.clips);
          seek(saved.pos);
        }
        finishRestore(true);
      })
      .then(() => call("check"))
      .then((r) => engine(r.runtime))
      .catch(error);
    navigator.mediaDevices?.enumerateDevices().then(inputs).catch(error);
    return () => {
      alive.current = false;
      stop.current();
    };
  }, []);
  useEffect(() => {
    if (!restored) return;
    const kept = clips.slice(0, pos + 1);
    while (
      kept.length > 1 &&
      kept.reduce((sum, s) => sum + s.length, 0) > 38000000
    )
      kept.shift();
    call("timeline", { clips: kept, pos: kept.length - 1 }).catch(error);
  }, [clips, pos, restored]);
  const ended = workspace.jobs.filter(
    (j: { app: string }) => j.app === "vox" && !isActive(j),
  ).length;
  useEffect(() => {
    if (state) refresh().catch(error);
  }, [ended]);
  useEffect(() => {
    if (!state || busy) return;
    const t = setTimeout(() => call("project", { project }).catch(error), 600);
    return () => clearTimeout(t);
  }, [project, !!state, busy]);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(
      () =>
        call("progress")
          .then((p) => {
            if (p?.total) percent(Math.floor((p.done * 100) / p.total));
          })
          .catch(() => {}),
      800,
    );
    return () => clearInterval(t);
  }, [busy]);
  useEffect(() => {
    left(0);
    right(duration);
  }, [audio]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || live) return;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, c.width, c.height);
    if (!pcm) return;
    for (let x = 0; x < c.width; x += 4) {
      let peak = 0;
      for (
        let i = Math.floor((x * pcm.length) / c.width);
        i < ((x + 4) * pcm.length) / c.width;
        i += 3
      )
        peak = Math.max(peak, Math.abs(pcm[i] || 0));
      const h = Math.max(2, (peak / 32768) * 154);
      g.fillStyle =
        (x / c.width) * duration >= start && (x / c.width) * duration <= end
          ? "#aaffaa"
          : "#547970";
      g.fillRect(x, 82 - h / 2, 2, h);
    }
  }, [pcm, start, end, zoom, live, tab]);
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    cancelled.current = false;
    work(label);
    percent(0);
    note("");
    try {
      await fn();
    } catch (e) {
      error(e as Error);
    } finally {
      work("");
    }
  }
  async function load(blob: Blob, merge = false) {
    if (blob.size > 36 * 1024 * 1024)
      throw Error("Choose a file smaller than 36 MB.");
    const r = await call("decode", { audio: await encode(blob) });
    if (merge) await change("Merge", r.audio);
    else {
      history([r.audio]);
      seek(0);
      report(r.stats);
      rename("");
      agree(false);
      compare(false);
      render("");
    }
  }
  async function change(kind: string, extra?: string) {
    const next =
      kind === "Reduce noise"
        ? (await call("decode", { audio: clip, clean: true })).audio
        : await edit(clip, start, end, kind, gain, extra);
    const list = [...clips.slice(0, pos + 1), next].slice(-6);
    history(list);
    seek(list.length - 1);
    render("");
    compare(false);
    report(undefined);
    agree(false);
  }
  async function record() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: mic ? { deviceId: { exact: mic } } : true,
    });
    if (!alive.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const ctx = new AudioContext(),
      an = ctx.createAnalyser(),
      src = ctx.createMediaStreamSource(stream),
      rec = new MediaRecorder(stream),
      chunks: Blob[] = [];
    src.connect(an);
    an.fftSize = 1024;
    const data = new Uint8Array(an.fftSize),
      t = performance.now();
    const monitor = new Audio();
    monitor.srcObject = stream;
    const timer = setInterval(() => {
      const seconds = (performance.now() - t) / 1000;
      time(seconds);
      if (seconds >= 299) stop.current();
      an.getByteTimeDomainData(data);
      meter(Math.max(...data.map((v) => Math.abs(v - 128))) / 128);
      const g = canvas.current?.getContext("2d");
      if (!g) return;
      g.clearRect(0, 0, 1024, 164);
      g.strokeStyle = "#39D5E5";
      g.beginPath();
      data.forEach((v, i) => g.lineTo(i, v * 0.64));
      g.stroke();
    }, 65);
    stop.current = () => {
      clearInterval(timer);
      monitor.pause();
      monitor.srcObject = null;
      if (rec.state !== "inactive") rec.stop();
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
      recording(false);
      stop.current = () => {};
    };
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = () => {
      if (alive.current)
        run("Analysing recording", () => load(new Blob(chunks)));
    };
    try {
      if (tab === 3) {
        if (sink) await monitor.setSinkId(sink);
        await monitor.play();
      }
      rec.start(1000);
      recording(true);
      inputs(await navigator.mediaDevices.enumerateDevices());
    } catch (e) {
      stop.current();
      throw e;
    }
  }
  const select = (
    <select
      aria-label="Target voice"
      value={project.id}
      onChange={(e) => update({ id: e.target.value })}
    >
      <option value="">Select authorized voice</option>
      {state?.profiles.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
  const upload = (merge = false) => (
    <label className="vs-btn">
      <Upload size={16} />
      {merge ? "Append clip" : "Import audio or video"}
      <input
        hidden
        type="file"
        accept="audio/*,video/*"
        disabled={live || !!busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run("Reading audio", () => load(f, merge));
          e.target.value = "";
        }}
      />
    </label>
  );
  const morph = (passage?: string, voice = project.id) =>
    run("Converting speech", async () => {
      let text = passage ?? project.text;
      for (const row of project.dictionary.split("\n")) {
        const [a, b] = row.split("=");
        if (a && b) text = text.replaceAll(a, b);
      }
      const r = await call(tab === 2 ? "speak" : "morph", {
        ...project,
        id: voice,
        lang:
          project.lang === "auto"
            ? /[ळऱ]|आहे|आणि|माझ/.test(text)
              ? "mr"
              : /[\u0900-\u097f]/.test(text)
                ? "hi"
                : "en"
            : project.lang,
        text,
        audio: tab === 2 ? undefined : clip,
      });
      render(r.audio);
      compare(true);
      await refresh();
    });
  const [editing, editName] = useState<Profile | null>(null);
  const profileAction = (action: string, p: Profile) =>
    run(action, async () => {
      if (
        action === "delete" &&
        !confirm("Delete this profile and its voice sample?")
      )
        return;
      const next = action === "rename" ? editing?.name.trim() : p.name;
      if (!next) return;
      const r = await call(action, { id: p.id, name: next });
      editName(null);
      if (action === "delete") {
        if (project.id === p.id) update({ id: "" });
        render("");
        compare(false);
      }
      if (action === "preview") {
        render(r);
        compare(true);
        note("Reference preview • original speaker audio");
      } else await refresh();
    });
  const microphone = (
    <select
      aria-label="Microphone"
      disabled={live}
      value={mic}
      onChange={(e) => pick(e.target.value)}
    >
      <option value="">Default microphone</option>
      {devices
        .filter((d) => d.kind === "audioinput")
        .map((d, i) => (
          <option key={i} value={d.deviceId}>
            {d.label || "Microphone " + (i + 1)}
          </option>
        ))}
    </select>
  );
  return (
    <main className={"vs " + (light ? "" : "vs-dark")}>
      <header>
        <div>
          <b>
            <AudioLines /> Vox Studio
          </b>
          <small>Your Voice. Infinite Possibilities.</small>
        </div>
        <span>{ready ? "CPU · ONNX " + ready : "Runtime not verified"}</span>
        <select
          aria-label="Performance"
          value={project.mode}
          onChange={(e) => update({ mode: e.target.value })}
        >
          {["Eco", "Balanced", "Studio"].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <button onClick={() => go(6)}>
          <Boxes size={16} /> Models
        </button>
        <button
          title="Help"
          onClick={() =>
            note(
              "Use only authorized voices. Record 6–30 seconds of one speaker, save a profile, then load different speech in Voice Morph. Never use synthetic speech for authentication or impersonation.",
            )
          }
        >
          <CircleHelp size={18} />
        </button>
      </header>
      <nav>
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-pressed={tab === i}
            disabled={live}
            onClick={() => go(i)}
          >
            {t}
          </button>
        ))}
      </nav>
      {message && (
        <div role="status">
          {message}
          <button onClick={() => note("")}>Dismiss</button>
        </div>
      )}
      {busy && (
        <aside>
          {busy} {progress > 0 && progress + "%"}{" "}
          <button
            onClick={() => {
              cancelled.current = true;
              call("cancel").catch(error);
            }}
          >
            Cancel
          </button>
        </aside>
      )}
      {tab < 5 && (
        <section className="vs-stage">
          <div className="vs-line">
            <span>
              {live
                ? "● RECORDING   " + elapsed.toFixed(1) + " s"
                : audio
                  ? (after ? "OUTPUT" : "SOURCE") + "   /   22.05 kHz · Mono"
                  : "01   /   Start with a recording"}
            </span>
            {live ? (
              <meter value={level} />
            ) : (
              <span>{duration.toFixed(2)} s</span>
            )}
          </div>
          <div className="vs-scroll">
            <canvas
              width="1024"
              height="164"
              ref={canvas}
              style={{ width: zoom * 100 + "%" }}
              onClick={(e) => {
                if (player.current && duration)
                  player.current.currentTime =
                    (e.nativeEvent.offsetX / e.currentTarget.clientWidth) *
                    duration;
              }}
            />
          </div>
          {!audio && !live && (
            <p>Speak into your microphone or choose a local file.</p>
          )}
          <div className="vs-line">
            {microphone}
            <button
              className="record"
              disabled={!!busy}
              onClick={() =>
                live ? stop.current() : run("Opening microphone", record)
              }
            >
              {live ? (
                <>
                  <Square />
                  Stop
                </>
              ) : (
                <>
                  <Mic /> {tab === 3 ? "Monitor & record" : "Record"}
                </>
              )}
            </button>
            {upload()}
          </div>
        </section>
      )}
      {stats && tab < 5 && (
        <small>
          Source • {stats.seconds}s{" "}
          {stats.sourceRate &&
            "· " + stats.sourceRate + " Hz · " + stats.channels}{" "}
          · Speech level {stats.level} dBFS · Noise estimate {stats.floor} dBFS.{" "}
          {stats.warnings.join(" ")}
        </small>
      )}
      {tab === 0 && (
        <>
          <div className="vs-line">
            {[
              "Clone a Voice",
              "Convert My Voice",
              "Generate Narration",
              "Enhance Audio",
            ].map((t, i) => (
              <button key={t} onClick={() => go([0, 1, 2, 4][i])}>
                {t}
              </button>
            ))}
          </div>
          <article>
            <h2>Create an authorized voice</h2>
            <p>
              Use one speaker, 3–60 seconds. Check for other speakers before
              saving. The reference preview and voice embedding are encrypted on
              this PC.
            </p>
            <input
              placeholder="Voice name"
              value={name}
              maxLength={64}
              onChange={(e) => rename(e.target.value)}
            />
            <label>
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => agree(e.target.checked)}
              />{" "}
              I own this voice or have the speaker’s permission to clone it.
            </label>
            <button
              className="primary"
              disabled={!clip || !consent || !name.trim() || !!busy || after}
              onClick={() =>
                run("Extracting speaker characteristics", async () => {
                  const r = await call("profile", {
                    name,
                    authorized: consent,
                    audio: clip,
                    mode: project.mode,
                  });
                  await refresh();
                  update({ id: r.id });
                  agree(false);
                  go(5);
                })
              }
            >
              Save voice profile
            </button>
          </article>
        </>
      )}
      {(tab === 1 || tab === 2) && (
        <article>
          <h2>{tabs[tab]}</h2>
          {select}
          {tab === 1 && (
            <>
              <label>
                Batch · up to 10 clips
                <input
                  type="file"
                  multiple
                  accept="audio/*,video/*"
                  disabled={!!busy}
                  onChange={(e) => setQueue(Array.from(e.target.files || []))}
                />
              </label>
              <button
                disabled={
                  !project.id || !!busy || !queue.length || queue.length > 10
                }
                onClick={() =>
                  run("Batch", async () => {
                    setTakes([]);
                    let bytes = 0;
                    for (const [i, f] of queue.entries()) {
                      if (cancelled.current) break;
                      if (f.size > 36 * 1024 * 1024)
                        throw Error("Choose files smaller than 36 MB.");
                      work("Converting " + (i + 1) + " / " + queue.length);
                      percent(0);
                      const source = await encode(f);
                      if (cancelled.current) break;
                      const r = await call("morph", {
                        ...project,
                        audio: source,
                      });
                      bytes += r.audio.length;
                      if (bytes > 96000000)
                        throw Error(
                          "Export completed takes before starting a smaller batch.",
                        );
                      setTakes((t) => [...t, { name: f.name, audio: r.audio }]);
                    }
                  })
                }
              >
                Convert batch
              </button>
              {takes.map((t, i) => (
                <button
                  key={i}
                  onClick={() => {
                    render(t.audio);
                    compare(true);
                    title(t.name.replace(/\.[^.]+$/, "") + "-" + (i + 1));
                  }}
                >
                  AI · {t.name}
                </button>
              ))}
            </>
          )}
          {tab === 2 && (
            <>
              <textarea
                rows={6}
                placeholder="Enter narration here…"
                maxLength={12000}
                value={project.text}
                onChange={(e) => update({ text: e.target.value })}
              />
              <button
                onClick={() =>
                  run("Importing script", async () => {
                    const r = await call("document");
                    if (r) update({ text: r.text });
                  })
                }
              >
                Import TXT, DOCX or PDF
              </button>
              <select
                value={project.lang}
                onChange={(e) => update({ lang: e.target.value })}
              >
                <option value="auto">Auto · script and word hints</option>
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="mr">Marathi · Hindi base voice</option>
              </select>
              <label>
                Speed {project.speed}×{" "}
                <input
                  type="range"
                  min=".5"
                  max="2"
                  step=".1"
                  value={project.speed}
                  onChange={(e) => update({ speed: +e.target.value })}
                />
              </label>
              <label>
                Pause scale {project.pause}×{" "}
                <input
                  type="range"
                  min="0"
                  max="3"
                  step=".1"
                  value={project.pause}
                  onChange={(e) => update({ pause: +e.target.value })}
                />
              </label>
              <textarea
                placeholder="Pronunciation dictionary: word=replacement, one per line"
                value={project.dictionary}
                onChange={(e) => update({ dictionary: e.target.value })}
              />
              <details style={{ width: "100%" }}>
                <summary>
                  Generate individual lines · choose a voice for each
                </summary>
                {project.text
                  .split(/\n+|(?<=[.!?।])\s+/)
                  .filter((s) => s.trim())
                  .map((line, i) => (
                    <form
                      key={i}
                      className="vs-line"
                      onSubmit={(e) => {
                        e.preventDefault();
                        morph(
                          line,
                          String(new FormData(e.currentTarget).get("voice")),
                        );
                      }}
                    >
                      <span
                        style={{ flex: "1 1 260px", overflowWrap: "anywhere" }}
                      >
                        {line}
                      </span>
                      <select
                        name="voice"
                        aria-label={"Speaker " + (i + 1)}
                        required
                        defaultValue={project.id}
                      >
                        <option value="">Select voice</option>
                        {state?.profiles.map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <button disabled={!!busy}>Generate line {i + 1}</button>
                    </form>
                  ))}
              </details>
            </>
          )}
          <label>
            Voice blend {project.strength}%{" "}
            <input
              type="range"
              min="1"
              max="100"
              value={project.strength}
              onChange={(e) => update({ strength: +e.target.value })}
            />
          </label>
          <button
            className="primary"
            disabled={
              !project.id || !!busy || !(tab === 2 ? project.text.trim() : clip)
            }
            onClick={() => morph()}
          >
            {tab === 2 ? "Generate AI narration" : "Convert speech"}
          </button>
          <small>
            Synthetic audio · Tell listeners that the voice is AI-generated.
          </small>
        </article>
      )}
      {tab === 3 && (
        <article>
          <h2>
            <Headphones /> Original monitoring
          </h2>
          <p>
            Use headphones to avoid feedback. Live AI conversion is unavailable
            on the offline CPU engine.
          </p>
          <select
            disabled={live}
            value={sink}
            onChange={(e) => output(e.target.value)}
          >
            <option value="">Default output</option>
            {devices
              .filter((d) => d.kind === "audiooutput")
              .map((d, i) => (
                <option key={i} value={d.deviceId}>
                  {d.label || "Output " + (i + 1)}
                </option>
              ))}
          </select>
        </article>
      )}
      {tab === 4 && (
        <article>
          <h2>Edit source</h2>
          <label>
            Zoom{" "}
            <input
              type="range"
              min="1"
              max="8"
              value={zoom}
              onChange={(e) => scale(+e.target.value)}
            />
          </label>
          <label>
            Start {start.toFixed(2)}s
            <input
              type="range"
              max={duration}
              step=".01"
              value={start}
              onChange={(e) => left(+e.target.value)}
            />
          </label>
          <label>
            End {end.toFixed(2)}s
            <input
              type="range"
              max={duration}
              step=".01"
              value={end}
              onChange={(e) => right(+e.target.value)}
            />
          </label>
          <label>
            Gain {gain}×
            <input
              type="range"
              min="0"
              max="3"
              step=".1"
              value={gain}
              onChange={(e) => volume(+e.target.value)}
            />
          </label>
          {[
            "Trim",
            "Delete",
            "Fade in",
            "Fade out",
            "Gain",
            "Normalize",
            "Remove silence",
            "Reduce noise",
          ].map((k) => (
            <button
              key={k}
              disabled={after || !clip || !!busy}
              onClick={() => run(k, () => change(k))}
            >
              {k}
            </button>
          ))}
          {clip && !after && upload(true)}
          <button disabled={pos < 1 || after} onClick={() => seek(pos - 1)}>
            Undo
          </button>
          <button
            disabled={pos >= clips.length - 1 || after}
            onClick={() => seek(pos + 1)}
          >
            Redo
          </button>
          <button onClick={() => open("vox", { tab: "transcribe" })}>
            Transcription & subtitles
          </button>
        </article>
      )}
      {(tab === 5 || tab === 0) && (
        <article>
          <h2>{tab === 5 ? "Voice Library" : "Recent voices"}</h2>
          {tab === 5 && (
            <>
              <input
                placeholder="Search voices"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <button aria-pressed={fav} onClick={() => filter(!fav)}>
                Favourites
              </button>
            </>
          )}
          {!state?.profiles.length && (
            <p>No voices saved yet. Start in Voice Lab.</p>
          )}
          {state?.profiles
            .filter(
              (p) =>
                tab === 0 ||
                ((!fav || p.favorite) &&
                  p.name.toLowerCase().includes(query.toLowerCase())),
            )
            .sort(
              (a, b) =>
                (b.lastUsed || b.authorizedAt) - (a.lastUsed || a.authorizedAt),
            )
            .slice(0, tab === 0 ? 3 : undefined)
            .map((p) => (
              <div key={p.id} className="vs-line">
                <AudioLines />
                {editing?.id === p.id ? (
                  <>
                    <input
                      aria-label="New voice name"
                      value={editing.name}
                      maxLength={64}
                      onChange={(e) => editName({ ...p, name: e.target.value })}
                    />
                    <button onClick={() => profileAction("rename", p)}>
                      Save name
                    </button>
                    <button onClick={() => editName(null)}>Cancel</button>
                  </>
                ) : (
                  <b>{p.name}</b>
                )}
                <small>
                  {p.stats.seconds}s · {Math.round(p.bytes / 1024)} KB ·
                  Multilingual · Created{" "}
                  {new Date(p.authorizedAt).toLocaleDateString()}{" "}
                  {p.lastUsed &&
                    " · Used " + new Date(p.lastUsed).toLocaleDateString()}
                </small>
                <button
                  onClick={() => {
                    update({ id: p.id });
                    go(1);
                  }}
                >
                  Use voice
                </button>
                {["preview", "favorite", "rename", "duplicate", "delete"].map(
                  (a) => (
                    <button
                      key={a}
                      title={a}
                      onClick={() =>
                        a === "rename" ? editName(p) : profileAction(a, p)
                      }
                    >
                      {a === "favorite" ? (
                        <Star
                          size={16}
                          fill={p.favorite ? "currentColor" : "none"}
                        />
                      ) : a === "delete" ? (
                        <Trash2 size={16} />
                      ) : (
                        a
                      )}
                    </button>
                  ),
                )}
              </div>
            ))}
        </article>
      )}
      {tab === 6 && (
        <article>
          <h2>Vox Engine · Models</h2>
          <p>
            {state?.cpu} · {mb(state?.ram || 0)} available RAM ·{" "}
            {mb(state?.free || 0)} free disk · {state?.folder}
          </p>
          <button
            onClick={() =>
              run("Selecting storage", async () => {
                await call("model", { op: "folder" });
              })
            }
          >
            Change storage
          </button>
          {state?.models.map((m) => {
            const job = workspace.jobs.find(
              (j: { title: string }) =>
                j.title === "Download " + m.name && isActive(j),
            );
            return (
              <div key={m.id} className="vs-line">
                <b>{m.name}</b>
                <span>{m.for}</span>
                <small>
                  {m.languages} · {m.license} · {m.by} · {mb(m.disk || m.size)}
                </small>
                {job ? (
                  <>
                    <Progress p={job.progress} live />
                    <button
                      onClick={() =>
                        ws("jobs.cancel", { id: job.id }).catch(error)
                      }
                    >
                      Pause
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() =>
                      run("Updating models", async () => {
                        if (m.installed && !confirm("Remove " + m.name + "?"))
                          return;
                        await call("model", {
                          op: m.installed ? "forget" : "download",
                          model: m.id,
                        });
                        await refresh();
                      })
                    }
                  >
                    {m.installed ? "Remove" : m.kept ? "Resume" : "Download"}
                  </button>
                )}
              </div>
            );
          })}
        </article>
      )}
      <footer>
        <button
          disabled={!clip}
          aria-pressed={!after}
          onClick={() => compare(false)}
        >
          Original
        </button>
        <button
          disabled={!result}
          aria-pressed={after}
          onClick={() => compare(true)}
        >
          Output
        </button>
        <audio ref={player} controls src={sound || undefined} />
        <button
          disabled={!audio}
          onClick={() => {
            history([]);
            setTakes([]);
            setQueue([]);
            seek(-1);
            render("");
            compare(false);
            report(undefined);
            agree(false);
          }}
        >
          Clear audio
        </button>
        <details>
          <summary>Export audio</summary>
          <input value={filename} onChange={(e) => title(e.target.value)} />
          <select value={format} onChange={(e) => codec(e.target.value)}>
            {["wav", "wav24", "mp3", "flac", "ogg", "m4a", "mp4"].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          <select value={rate} onChange={(e) => hz(+e.target.value)}>
            {[16000, 22050, 44100, 48000].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <select value={channels} onChange={(e) => ch(+e.target.value)}>
            <option value="1">Mono</option>
            <option value="2">Stereo</option>
          </select>
          <input
            type="number"
            aria-label="kbps"
            min="64"
            max="320"
            value={kbps}
            onChange={(e) => quality(+e.target.value)}
          />
          <button
            disabled={!audio || !!busy}
            onClick={() =>
              run("Exporting", async () => {
                if (
                  format === "mp4" &&
                  !confirm(
                    "I have permission to replace the audio in this video. The new MP4 will contain only the selected narration, up to five minutes.",
                  )
                )
                  return;
                const f = await call("export", {
                  authorized: format === "mp4",
                  format,
                  rate,
                  channels,
                  kbps,
                  audio,
                  name: filename,
                });
                if (f) note("Saved " + f);
              })
            }
          >
            Save to folder
          </button>
        </details>
      </footer>
    </main>
  );
}
