"use strict";
// The built-in AI. It runs in its own process, so a lack of memory cannot close the application. It opens no network connection.
const send = (m) => process.connected && process.send(m);
const fail = (message, code) => Object.assign(Error(message), { code });
let ready, queue = Promise.resolve();
const running = new Map(), grammars = new Map();
function load(file) {
  return (ready ||= (async () => {
    const { getLlama, LlamaChatSession } = await import("node-llama-cpp"),
      llama = await getLlama({ gpu: false, build: "never", skipDownload: true, progressLogs: false, logLevel: "disabled" }),
      model = await llama.loadModel({ modelPath: file }),
      context = await model.createContext({ contextSize: 8192 });
    return { llama, LlamaChatSession, sequence: context.getSequence() };
  })());
}
async function ask({ file, system, user, schema, limit }, signal) {
  const { llama, LlamaChatSession, sequence } = await load(file), k = JSON.stringify(schema);
  if (signal.aborted) throw fail("Stopped.", "CANCELLED");
  if (!grammars.has(k)) grammars.set(k, await llama.createGrammarForJsonSchema(schema));
  // The sequence stays, so text that is the same at the beginning is not calculated again.
  const s = new LlamaChatSession({ contextSequence: sequence, systemPrompt: system, autoDisposeSequence: false });
  try {
    const r = await s.promptWithMeta(user, { grammar: grammars.get(k), maxTokens: limit, temperature: 0, budgets: { thoughtTokens: 0 }, signal });
    if (r.stopReason === "maxTokens") throw fail("The answer was cut off.", "CUT");
    try { return JSON.parse(r.responseText); } catch { throw fail("The answer was cut off.", "CUT"); }
  } catch (e) { throw signal.aborted ? fail("Stopped.", "CANCELLED") : e; }
  finally { s.dispose(); }
}
process.on("message", (m) => {
  if (m.stop) return void running.get(m.stop)?.abort();
  const c = new AbortController();
  running.set(m.id, c);
  queue = queue.then(async () => {
    try { send({ id: m.id, result: m.warm ? (await load(m.warm), true) : await ask(m.ask, c.signal) }); }
    catch (e) { if (process.env.LL_ENGINE_DEBUG) console.error(e); send({ id: m.id, error: { message: e.code ? e.message : "", code: e.code || "AI" } }); }
    finally { running.delete(m.id); }
  });
});
process.on("disconnect", () => process.exit(0));
