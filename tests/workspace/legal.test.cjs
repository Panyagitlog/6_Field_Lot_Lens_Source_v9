"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const { analyse, ollama, Doc, tokens } = require("../../electron/workspace/legal-engine.cjs"), { html } = require("../../electron/workspace/legal.cjs"), D = require("./ollama-double.cjs");
const TEXT = D.PAGES.map((p) => p.join("\n")), filler = (n, w = "The parties agree to meet and discuss progress in good faith each quarter") => Array.from({ length: n }, (_, i) => w + " " + i + ".").join("\n");
async function go(o, d = {}) { const s = await D.serve(d); try { return { s, r: await analyse({ pages: TEXT, kind: "review", model: "llama3.2:3b", ai: ollama({ port: s.port }), ...o }) }; } finally { s.close(); } }

test("every finding is proved by the contract; invented text and a changed amount are kept apart", async () => {
  const { r, s } = await go({}); assert.deepEqual(r.findings.map((f) => [f.topic, f.page]), [["Liquidated damages", 2], ["Unlimited liability", 2], ["Early termination", 3], ["Payment", 1], ["Courts", 3]]);
  assert.deepEqual(r.doubtful.map((f) => f.topic), ["Invented", "Changed amount"]); assert.doesNotMatch(s.calls.at(-1).messages[1].content, /Invented|90,000/);
  assert.equal(r.summary.odd, false); assert.equal(r.recommendations[0].odd, true, "an amount that is not in the contract is marked");
});
test("quotes: line breaks, dashes and case are ignored, numbers and words are not", () => {
  const d = new Doc(TEXT); assert.equal(d.find("the vendor shall pay a penalty of INR 50,000 per week of delay"), 2); assert.equal(d.find("The Vendor shall pay ... per week of delay"), 2); assert.equal(d.find("per week of delay ... The Vendor shall pay a penalty"), 0); assert.equal(d.find("penalty of INR 5,000"), 0); assert.equal(d.find("a penalty of INR 50,000"), 2); assert.equal(d.find("giving 30 days"), 3); assert.equal(d.find("0 days written notice"), 0); assert.equal(new Doc(["interest of 1.5 percent per month"]).find("interest of 15 percent per month"), 0); assert.equal(d.find("Agreement"), 0); assert.equal(d.find(""), 0);
  assert.equal(new Doc(["", "यह अनुबंध दोनों पक्षों के बीच किया गया है।"]).find("अनुबंध दोनों पक्षों के बीच"), 2);
});
test("fast mode needs one request for the whole team, thorough one for each reviewer", async () => {
  const pages = [TEXT.join("\n"), filler(260), filler(260)], n = new Doc(pages).parts().length; assert.ok(n > 2); const fast = await go({ pages, kind: "compliance" }), full = await go({ pages, kind: "compliance", fast: false });
  assert.equal(fast.s.calls.length, n + 1); assert.equal(full.s.calls.length, n * 3 + 1); assert.equal(fast.r.findings.length, 5); assert.equal(full.r.findings.length, 5, "the same clause is listed once"); assert.match(full.r.findings[0].agent, /Researcher.*Analyst.*Strategist/); assert.ok(new Set(fast.r.findings.map((f) => f.agent)).size > 1);
});
test("a fast question reads only matching parts and says so; without a match everything is read", async () => {
  const pages = [...Array.from({ length: 12 }, () => filler(130)), TEXT[2]], total = new Doc(pages).parts().length, a = await go({ pages, kind: "question", question: "Who can terminate the agreement?" }); assert.ok(total > 4); assert.ok(a.s.calls.length <= 4); assert.ok(a.r.read.includes(13)); assert.ok(a.r.findings.some((f) => f.topic === "Early termination"));
  const b = await go({ pages, kind: "question", question: "समाप्ति कैसे होगी" }); assert.equal(b.s.calls.length, total + 1); assert.equal(b.r.read, undefined);
});
test("parts stay inside the model's window, also in Hindi, and lose no line", () => {
  for (const pages of [[filler(900)], [filler(300, "दोनों पक्ष हर तिमाही में प्रगति पर चर्चा करने के लिए सहमत हैं")], ["x".repeat(30000)]]) { const parts = new Doc(pages).parts(); for (const p of parts) assert.ok(tokens(p.map((l) => l.text).join("\n")) < 3900); const all = parts.flat().map((l) => l.text).join(" "); for (const l of pages[0].split("\n").slice(0, 900)) if (l.length < 500) assert.ok(all.includes(l)); }
});
test("a cut answer is asked again in halves; what stays unread is reported", async () => {
  const pages = [TEXT[0] + "\n" + filler(100), filler(100)]; let first = true; const a = await go({ pages }, { cut: () => { const x = first; first = false; return x; } }); assert.equal(a.r.unread.length, 0); assert.equal(a.s.calls.length, new Doc(pages).parts().length + 3);
  const b = await go({ pages }, { cut: (u) => u.includes("<<<CONTRACT") }); assert.ok(b.r.unread.length > 0); assert.equal(b.r.findings.length, 0); assert.equal(b.r.summary, "");
});
test("stop ends the request at once; missing service, missing model and an empty document give a clear reason", async () => {
  const c = new AbortController(), t = Date.now(); setTimeout(() => c.abort(), 60); await assert.rejects(go({ signal: c.signal }, { wait: 200 }), { code: "CANCELLED" }); assert.ok(Date.now() - t < 1500);
  await assert.rejects(analyse({ pages: TEXT, kind: "review", model: "x", ai: ollama({ port: 9 }) }), { code: "OLLAMA_OFF" }); await assert.rejects(go({ model: "none" }), /not installed/); await assert.rejects(go({ pages: [" "] }), { code: "NO_TEXT" });
});
test("models that run in a cloud are never offered", async () => { const s = await D.serve(), r = await ollama({ port: s.port }).status(); s.close(); assert.deepEqual(r.models.map((m) => m.name), ["llama3.2:3b"]); assert.equal(r.hidden, 2); assert.deepEqual(await ollama({ port: 9 }).status(), { online: false, models: [], hidden: 0 }); });
test("the checklist needs no AI", async () => { const r = await analyse({ pages: TEXT, kind: "checklist" }), c = Object.fromEntries(r.checklist.map((x) => [x.name, x.page])); assert.equal(c.Termination, 3); assert.equal(c.Payment, 1); assert.equal(c.Indemnity, 0); });
test("contract text cannot add markup to the report", async () => { const { r } = await go({ pages: ["<script>alert(1)</script> " + TEXT[0], ...TEXT.slice(1)] }); r.findings[0].quote = "<img src=x onerror=1>"; const h = html({ ...r, kind: "review", name: "<b>x", at: 1, model: "m" }); assert.doesNotMatch(h, /<script|<img|<b>x/); });
