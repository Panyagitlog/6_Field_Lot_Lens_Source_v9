"use strict";
// Starts the voice engine when it is needed and closes it when it rests. "job" does files, "live" follows a microphone, "voice" speaks.
const { start } = require("./child.cjs");
const fail = (message, code = "AI") => Object.assign(Error(message), { code });
const REST = 5 * 60000;
function createEngines({ worker = () => start("vox-worker.cjs", { memory: 1024 }), rest = REST } = {}) {
  const slots = new Map();
  let seq = 0;
  /** One engine process holds one model. A resting engine is closed before another one is loaded. */
  function open(slot, key) {
    let s = slots.get(slot);
    if (s && s.key !== key) { if (s.wait.size || s.sessions.size) throw fail("The voice engine is busy. Try again when the current work is finished.", "BUSY"); s.p.kill(); slots.delete(slot); s = null; }
    if (!s) {
      for (const [n, o] of slots) if (!o.wait.size && !o.sessions.size) { o.p.kill(); slots.delete(n); }
      const p = worker();
      s = { p, key, wait: new Map(), sessions: new Map() };
      const mine = s, gone = () => { if (slots.get(slot) === mine) slots.delete(slot); clearTimeout(mine.timer); const e = fail(mine.closed ? "Stopped." : "The voice engine stopped. This computer may not have enough free memory. Close other programs, then try again.", mine.closed ? "CANCELLED" : "ENGINE_CRASH"); for (const w of mine.wait.values()) w.no(e); mine.wait.clear(); for (const x of mine.sessions.values()) x.lost?.(e); mine.sessions.clear(); };
      p.on("exit", gone); p.on("error", gone);
      p.on("message", (m) => { if (m.call) { const w = mine.wait.get(m.call); mine.wait.delete(m.call); return m.error ? w?.no(fail(m.error)) : w?.ok(m.result); } mine.sessions.get(m.id)?.on(m); });
      slots.set(slot, s);
    }
    clearTimeout(s.timer);
    const nap = () => { s.timer = setTimeout(() => (s.wait.size || s.sessions.size ? nap() : (s.closed = true, s.p.kill())), rest); s.timer.unref?.(); };
    nap();
    return s;
  }
  function call(slot, key, body) { const s = open(slot, key), id = ++seq; return new Promise((ok, no) => { s.wait.set(id, { ok, no }); s.p.send({ call: id, ...body }, (e) => { if (e && s.wait.delete(id)) no(fail("The voice engine could not be started. Try again.")); }); }); }
  return {
    call,
    /** A stream of sound: add pieces, then end. `on` receives the results as they come. */
    async session(slot, key, body, on, lost) {
      const s = open(slot, key), id = ++seq, send = (b) => (slots.get(slot) === s && s.sessions.has(id) ? call(slot, key, { id, ...b }) : Promise.reject(fail("The voice engine stopped. Try again.", "ENGINE_CRASH")));
      s.sessions.set(id, { on, lost });
      try { await send(body); } catch (e) { s.sessions.delete(id); throw e; }
      return { add: (pcm) => send({ do: "pcm", pcm }), end: () => send({ do: "end" }).finally(() => s.sessions.delete(id)), drop: () => { if (s.sessions.has(id)) send({ do: "drop" }).catch(() => {}); s.sessions.delete(id); } };
    },
    kill: (slot) => { const s = slots.get(slot); if (s) { s.closed = true; s.p.kill(); } },
    /** Windows keeps the files of a loaded model locked. */
    async stop() { await Promise.all([...slots.values()].map((s) => new Promise((ok) => { s.closed = true; s.p.once("exit", ok); s.p.kill(); }))); slots.clear(); },
    get running() { return [...slots.values()].map((s) => s.key); },
  };
}
module.exports = { createEngines };
