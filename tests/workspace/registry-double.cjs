"use strict";
// A stand-in for the public download service of the built-in AI.
const http = require("node:http"), crypto = require("node:crypto");
const serve = (o = {}) => new Promise((ok) => {
  const data = o.data || crypto.randomBytes(300000), sha256 = crypto.createHash("sha256").update(o.expect || data).digest("hex"), calls = [];
  const s = http.createServer(async (q, r) => {
    if (q.url.startsWith("/token")) return r.end(JSON.stringify({ token: "t1" }));
    calls.push({ range: q.headers.range || "", auth: q.headers.authorization });
    if (o.status) { r.writeHead(o.status); return r.end(); }
    const from = Number(/bytes=(\d+)-/.exec(q.headers.range || "")?.[1] || 0), cut = calls.length <= (o.breaks || 0);
    r.writeHead(from ? 206 : 200);
    const end = cut ? from + 80000 : data.length;
    for (let i = from; i < end; i += 20000) { if (r.destroyed) return; r.write(data.subarray(i, Math.min(end, i + 20000))); await new Promise((x) => setTimeout(x, o.wait || 1)); }
    cut ? r.destroy() : r.end();
  }).listen(0, "127.0.0.1", () => { const u = "http://127.0.0.1:" + s.address().port; ok({ calls, data, model: { file: "test.gguf", size: data.length, sha256, token: u + "/token", url: u + "/blob/sha256:", pause: 5 }, close: () => (s.closeAllConnections(), s.close()) }); });
});
module.exports = { serve };
