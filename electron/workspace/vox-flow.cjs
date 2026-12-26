"use strict";
// Voice typing: a shortcut starts the microphone, the bar shows what happens, and the text goes to the program that was in use.
const { tidy, replaceWords, rewrite, MODES } = require("./vox-text.cjs");
const SIZE = { idle: [64, 64], listening: [420, 76], working: [420, 76], review: [480, 330], done: [420, 76], problem: [480, 150] }, LONGEST = 5 * 60000;
function createFlow({ voice, listen, settings, remember, ai, allowed, audit, open }) {
  let on = "", state = "off", target = null, run = null, last = null, timer, light = false;
  const alive = (r) => run === r;
  function show(next, data = {}) {
    state = next; clearTimeout(timer);
    if (next === "off" || (next === "idle" && !settings().button)) return voice.bar.hide();
    const [width, height] = SIZE[next];
    voice.bar.show({ width, height, focus: next === "review" });
    // The bar can still be loading. It asks for the current state when it is ready.
    last = { state: next, light, mode: settings().mode, modes: Object.entries(MODES).filter(([k, m]) => !m.ai || (ai.ready() && (k !== "custom" || settings().instruction))).map(([k, m]) => [k, m.title]), language: settings().language, keys: settings().keys, ...data };
    voice.bar.send(last);
    if (next === "done") timer = setTimeout(() => state === "done" && show("idle"), 5000);
  }
  function cancelKey(yes) { voice.release("Escape"); if (yes) voice.shortcut("Escape", cancel); }
  async function begin() {
    if (["listening", "working"].includes(state)) return;
    const r = (run = { parts: [], at: Date.now(), queue: Promise.resolve() });
    try {
      await allowed();
      target = await voice.keys.target();
      if (!alive(r)) return;
      cancelKey(true);
      show("listening", { device: settings().device, at: r.at });
      r.limit = setTimeout(() => alive(r) && finish(), LONGEST);
      // The model loads while the employee speaks. The sound waits in order until it is ready.
      r.session = listen({ language: settings().language, on: (m) => m.segment && r.parts.push(m.segment), lost: (e) => alive(r) && problem(e) });
      r.session.catch((e) => alive(r) && problem(e));
    } catch (e) { if (alive(r)) problem(e); }
  }
  function problem(e) { stop(); show("problem", { text: e.message, mic: /microphone/i.test(e.message) }); }
  function stop() { cancelKey(false); clearTimeout(run?.limit); voice.keys.held(0); const r = run; run = null; r?.abort?.abort(); r?.session?.then((s) => s.drop(), () => {}); }
  function cancel() { if (state === "off") return; stop(); show("idle"); }
  /** The microphone page sends its last samples, then `heard` runs. */
  function finish() { if (state !== "listening" || !run) return; clearTimeout(run.limit); voice.keys.held(0); show("working", { text: "Writing your words" }); voice.bar.send({ microphone: "stop" }); }
  async function heard() {
    const r = run; if (!r || r.ended) return; r.ended = true;
    try {
      const s = await r.session; await r.queue; await s.end();
      if (!alive(r)) return;
      const raw = r.parts.map((p) => p.text).join(" ").trim();
      if (!raw) { stop(); return show("problem", { text: "No speech was heard. Speak closer to the microphone, then try again." }); }
      r.raw = raw; r.check = r.parts.some((p) => p.check);
      await write(r, settings().mode);
    } catch (e) { if (alive(r)) problem(e); }
  }
  async function write(r, mode) {
    const fixed = replaceWords(r.raw, settings().words);
    let out = { text: mode === "raw" ? fixed : tidy(fixed), lost: [], added: [] }, failed = "";
    if (MODES[mode].ai) {
      show("working", { text: "Rewriting: " + MODES[mode].title });
      r.abort = new AbortController();
      try { out = await rewrite(ai, { text: fixed, mode, instruction: settings().instruction, signal: r.abort.signal }); } catch (e) { if (!alive(r)) return; failed = e.message + " Your own words are shown."; }
    }
    if (!alive(r)) return;
    r.text = out.text; cancelKey(false);
    await remember({ at: r.at, raw: r.raw, text: out.text, mode }).catch(() => {});
    if (!alive(r)) return;
    // Rewritten text is always reviewed. Plain text goes in directly, unless the employee wants to see it first.
    if (MODES[mode].ai || settings().review || r.check || !voice.keys.available) show("review", { text: out.text, raw: r.raw, used: mode, lost: out.lost, added: out.added, check: r.check, failed, insert: voice.keys.available && !!target });
    else await insert(out.text);
  }
  async function insert(text) {
    voice.bar.rest();
    show("working", { text: "Inserting" });
    const r = await voice.keys.paste(target, text);
    audit("Voice typing", r.done ? "success" : "copied");
    run = null;
    r.done ? show("done", { text: "Inserted", undo: true }) : show("done", { text: "Copied. " + r.why + " Press Ctrl+V where you want it.", copied: true });
  }
  voice.bar.listen(async (m) => {
    if (m.ready) return last && voice.bar.send(last);
    if (m.pcm) { const r = run; if (r?.session && !r.ended) r.queue = r.queue.then(async () => { const s = await r.session; await s.add(Buffer.from(m.pcm.buffer, m.pcm.byteOffset, m.pcm.byteLength)); }).catch((e) => alive(r) && problem(e)); return; }
    if (m.heard) return heard();
    if (m.failed) return run && problem(Error(String(m.failed).slice(0, 200)));
    if (m.press === "start") return begin();
    if (m.press === "stop") return finish();
    if (m.press === "cancel") return cancel();
    if (m.press === "close") { stop(); return show("idle"); }
    if (m.press === "open") return open();
    if (m.press === "windows") return void voice.openMicSettings();
    if (m.press === "undo") { const ok = await voice.keys.undo(target); return show("done", { text: ok ? "Undone" : "The window changed, so nothing was undone." }); }
    if (state !== "review" || !run) return;
    const text = String(m.text || "").slice(0, 20000);
    if (m.press === "copy") { voice.copy(text); run = null; return show("done", { text: "Copied" }); }
    if (m.press === "insert") return insert(text);
    if (m.press === "again" && MODES[m.mode] && (!MODES[m.mode].ai || ai.ready())) return write(run, m.mode);
  });
  /** A short press starts, and the next press stops. If the keys stay down, the recording ends when they are released. */
  function pressed() {
    if (state === "listening") return finish();
    if (state === "working") return;
    const at = Date.now(), key = settings().keys.split("+").pop(), vk = key === "Space" ? 0x20 : /^F\d+$/.test(key) ? 0x6f + Number(key.slice(1)) : key.charCodeAt(0);
    begin();
    voice.keys.held(vk, () => Date.now() - at > 600 && finish());
  }
  return {
    /** Returns false if another program already uses the shortcut. */
    turn(yes, theme) {
      if (theme !== undefined) light = theme;
      if (on) { voice.release(on); on = ""; }
      if (!yes) { stop(); show("off"); return true; }
      const ok = voice.shortcut(settings().keys, pressed);
      if (ok) on = settings().keys;
      if (state === "off" || state === "idle") show("idle");
      return ok;
    },
    begin, finish, cancel, get state() { return state; }, get on() { return !!on || state !== "off"; }, get shortcut() { return !!on; },
  };
}
module.exports = { createFlow };
