"use strict";
// Measured speed of the Connect engine on a local test folder. A real NAS adds its network delay. Usage: node tests/workspace/connect-perf.cjs [messages]
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { temp } = require("./helpers.cjs"), { Connect } = require("../../electron/workspace/connect-engine.cjs");
const total = Number(process.argv[2]) || 6000, ws = temp("perf-nas"), root = path.join(ws, "Connect");
const client = (id) => { const d = temp("perf"); return Object.assign(new Connect({ root, db: path.join(d, "c.db"), key: crypto.randomBytes(32), deviceKey: id, cache: path.join(d, "f"), me: { id, name: "Employee " + id, role: "SUPER_ADMIN", device: "PC-" + id, ip: "10.0.0.1", version: "test" } }), { folder: d }); };
const ms = async (name, fn, n = 1) => { const t = performance.now(); let r; for (let i = 0; i < n; i++) r = await fn(i); const d = (performance.now() - t) / n; console.log(name.padEnd(52), d < 10 ? d.toFixed(2) + " ms" : Math.round(d) + " ms"); return r; };
(async () => {
  const a = client("A"), b = client("B"); await a.sync({ full: true }); await b.sync({ full: true });
  await ms(total + " messages written and published by two computers", async () => { for (let i = 0; i < total / 2; i++) { a.send({ conv: "team", text: "Lot " + i + " checked by the enrollment team, letter DMCFSJU" + (90000 + i) }); b.send({ conv: "team", text: "Thank you. Stipend sheet " + i + " follows this afternoon." }); if (i % 200 === 199) { await a.sync(); await b.sync(); } } await a.sync(); await b.sync(); });
  for (let i = 0; i < 2; i++) { await a.sync({ full: true }); await b.sync({ full: true }); }
  const c = client("C"); await ms("New computer: first complete synchronisation", () => c.sync({ full: true }));
  if ((c.one("SELECT COUNT(*) n FROM ev WHERE type='msg'").n) !== total) throw Error("messages missing");
  await ms("Synchronisation with nothing new", () => c.sync(), 30);
  await ms("Open a conversation (newest 100 messages)", () => c.messages({ conv: "team", limit: 100 }), 10);
  await ms("Conversation list and people", () => c.state(), 20);
  await ms("Search in the complete history", () => c.search({ q: "DMCFSJU90042" }), 3);
  await ms("One message: written, published, seen by a colleague", async (i) => { a.send({ conv: "team", text: "ping " + i }); await a.sync(); await c.sync(); }, 20);
  await ms("Check every stored event", () => c.verify());
  const big = path.join(ws, "big.bin"); fs.writeFileSync(big, crypto.randomBytes(200 * 1048576)); await ms("Attach a 200 MB file with SHA-256 verification", () => a.attach({ path: big }));
  console.log("Memory of this process".padEnd(52), Math.round(process.memoryUsage().rss / 1048576) + " MB"); for (const x of [a, b, c]) x.db.close();
})();
