"use strict";
// A stand-in for Ollama's local HTTP service. It is NOT an AI: it copies known sentences and invents some on purpose.
const http = require("node:http");
const RULES = [["Liquidated damages", "high", "The Vendor shall pay a penalty of INR 50,000 per week of delay."], ["Unlimited liability", "high", "The liability of the Vendor under this Agreement is unlimited."], ["Early termination", "medium", "Either party may terminate this Agreement by giving 30 days written notice."], ["Payment", "low", "The Client shall pay each invoice within 45 days."], ["Courts", "info", "The courts at Pune shall have exclusive jurisdiction."]];
const flat = (s) => s.replace(/\[Page \d+\]/g, " ").replace(/\s+/g, " ");
const serve = (o = {}) => new Promise((ok) => {
  const calls = [], models = o.models || [{ name: "llama3.2:3b", size: 2e9 }, { name: "gpt-oss:120b-cloud", size: 0, remote_host: "https://ollama.com" }, { name: "nomic-embed-text:latest", size: 1, details: { family: "nomic-bert" } }];
  const s = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", async () => {
    const body = b ? JSON.parse(b) : {}, json = (c, v) => (r.writeHead(c, { "content-type": "application/json" }), r.end(JSON.stringify(v)));
    if (q.url === "/api/tags") return json(200, { models });
    if (q.url === "/api/generate") { calls.push({ warm: body.model }); return json(200, { done: true }); }
    if (q.url === "/api/pull") { for (let i = 0; i <= 10; i++) { r.write(JSON.stringify({ status: "pulling", total: 2e9, completed: i * 2e8 }) + "\n"); await new Promise((x) => setTimeout(x, o.wait || 1)); } models.push({ name: body.model, size: 5e9 }); return r.end(JSON.stringify({ status: "success" }) + "\n"); }
    if (q.url !== "/api/chat") return json(404, { error: "no" });
    calls.push(body); r.on("close", () => { if (!r.writableEnded) body.aborted = true; });
    if (!models.some((m) => m.name === body.model)) return json(404, { error: 'model "x" not found' });
    const user = body.messages[1].content; let v;
    if (body.format.properties.findings) {
      const t = flat(user.split("<<<CONTRACT TEXT")[1].split("CONTRACT TEXT>>>")[0]), who = body.format.properties.findings.items.properties.reviewer?.enum;
      v = { findings: RULES.filter(([, , x]) => t.includes(x)).map(([topic, risk, quote], i) => ({ ...(who ? { reviewer: who[i % who.length] } : {}), topic, risk, explanation: topic + " needs attention.", quote })) };
      if (t.includes("AGREEMENT")) v.findings.push({ topic: "Invented", risk: "high", explanation: "Made up.", quote: "The Vendor shall transfer all of its shares to the Client." }, { topic: "Changed amount", risk: "high", explanation: "Wrong figure.", quote: "The Vendor shall pay a penalty of INR 90,000 per week of delay." });
    } else v = { summary: "The contract has a high penalty of INR 50,000 per week.", keyPoints: ["30 days notice ends the contract."], recommendations: ["Ask for a limit of INR 777,000 on liability."] };
    const text = JSON.stringify(v), cut = o.cut?.(user);
    r.writeHead(200); for (let i = 0; i < text.length; i += 80) { if (r.destroyed) return; r.write(JSON.stringify({ message: { content: text.slice(i, i + 80) }, done: false }) + "\n"); if (o.wait) await new Promise((x) => setTimeout(x, o.wait)); if (cut) break; }
    r.end(JSON.stringify({ message: { content: "" }, done: true, done_reason: cut ? "length" : "stop" }) + "\n");
  }); }).listen(0, "127.0.0.1", () => ok({ port: s.address().port, calls, close: () => (s.closeAllConnections(), s.close()) }));
});
const PAGES = [["SERVICE AGREEMENT", "This Agreement is made between Test Motors (Client) and Sample Services (Vendor).", "The effective date is 1 January 2027.", "The Client shall pay each invoice within 45 days."], ["The Vendor shall pay a penalty of INR 50,000", "per week of delay.", "The liability of the Vendor under this Agreement is unlimited."], ["Either party may terminate this Agreement by giving 30 days written notice.", "The courts at Pune shall have exclusive jurisdiction."]];
module.exports = { serve, PAGES, RULES };
