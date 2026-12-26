"use strict";
// Start a workspace engine in its own process. A crash in a native decoder ends that process, never the desktop app.
const { fork } = require("node:child_process");
const path = require("node:path");
function start(script, { memory = 3072, exec = process.execPath } = {}) {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  for (const k of Object.keys(env)) if (/^(VITE_|SUPABASE|NODE_OPTIONS|NODE_TEST_CONTEXT)/.test(k)) delete env[k];
  return fork(path.join(__dirname, script), [], { env, execPath: exec, execArgv: ["--no-warnings", "--max-old-space-size=" + memory], serialization: "advanced", stdio: ["ignore", "ignore", process.env.LL_ENGINE_DEBUG ? "inherit" : "ignore", "ipc"], windowsHide: true });
}
/** Run one job. Resolves with its result; rejects on an engine error or an unexpected exit. */
function runJob(data, onMessage) {
  const p = start("job-worker.cjs");
  let done = false;
  // Outputs are saved before the result is sent, so an engine that lingers after it can be closed safely.
  const release = () => {
    const t = setTimeout(() => p.kill("SIGKILL"), 10000);
    p.once("exit", () => clearTimeout(t));
  };
  const promise = new Promise((resolve, reject) => {
    p.on("message", (m) => {
      onMessage?.(m, p);
      if (m.result) {
        done = true;
        release();
        resolve(m.result);
      } else if (m.error) {
        done = true;
        release();
        reject(Object.assign(Error(m.error.message), { code: m.error.code, state: m.error.state, outputs: m.outputs }));
      }
    });
    p.on("error", reject);
    p.on("exit", async (code, signal) => {
      // The exit can be seen before the last message is read. The channel reports "disconnect" once it is empty.
      if (!done && p.connected)
        await new Promise((r) => {
          const t = setTimeout(r, 2000);
          p.once("disconnect", () => (clearTimeout(t), r()));
        });
      if (!done) reject(Object.assign(Error(p.stopping ? "Cancelled" : "The processing engine stopped unexpectedly. The file may be damaged."), { code: p.stopping ? "CANCELLED" : "ENGINE_CRASH", signal, exit: code }));
    });
  });
  p.send({ job: data });
  return {
    promise,
    stop() {
      p.stopping = true;
      // The job may finish in the same instant; its own result or exit code still decides the outcome.
      if (p.connected) p.send({ stop: true }, () => {});
      // Give the current file a moment to finish cleanly, then end the process. Outputs commit atomically.
      const t = setTimeout(() => p.kill("SIGKILL"), 8000);
      p.once("exit", () => clearTimeout(t));
    },
    kill: () => p.kill("SIGKILL"),
  };
}
module.exports = { start, runJob };
