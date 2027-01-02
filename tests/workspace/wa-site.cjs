"use strict";
// A stand-in for WhatsApp Web, built from what is publicly known about its page. It is NOT WhatsApp: a pass here shows
// that the logic is right for this structure, not that the live page still has it.
/* global URLSearchParams, sessionStorage */
const http = require("node:http");
function page() {
  const $ = (s, r = document) => r.querySelector(s), make = (t, a = {}, ...c) => { const e = document.createElement(t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); e.append(...c); return e; };
  const chats = []; const add = (name, o = {}) => chats.push({ id: chats.length + 1, name, group: true, msgs: [], ...o });
  add("WILP Batch 19"); add("Asha Test", { group: false }); add("Lot 21 – Pune 🎓"); add("Plant  Coordinators"); add("Zx"); add("Same Name"); add("Same Name"); add("Only Admins", { closed: true }); add("Slow Group", { slow: true }); add("Draft Group", { draft: "half written" }); add("Wrong Turn", { wrong: true }); add("Lost Group", { lost: true });
  for (let i = 1; i <= 40; i++) add("Company Group " + String(i).padStart(2, "0"));
  for (const c of chats) c.msgs.push({ out: true, id: "true_" + c.id + (c.group ? "@g.us" : "@c.us") + "_OLD", text: "Good morning", tick: true });
  window.chats = chats; window.log = [];
  let filter = "all", query = "", open = null, linked = !location.search.includes("link");
  const text = (e) => [...e.childNodes].map((p) => (p.nodeName === "P" ? p.innerText.replace(/\n$/, "") : p.textContent)).join("\n");
  const editor = (tab, change) => {
    const e = make("div", { contenteditable: "true", role: "textbox", "data-tab": tab, style: "white-space:pre-wrap" });
    e.addEventListener("paste", (ev) => { ev.preventDefault(); e.replaceChildren(...ev.clipboardData.getData("text/plain").split("\n").map((l) => make("p", {}, ...(l ? [make("span", { "data-lexical-text": "true" }, l)] : [make("br")])))); change(text(e)); });
    e.addEventListener("input", () => change(text(e)));
    return e;
  };
  function list() {
    const p = $("#pane-side"), y = p.scrollTop, inner = $("#rows");
    let l = chats.filter((c) => (filter === "all" || c.group) && c.name.toLowerCase().includes(query.toLowerCase())).map((c) => ({ t: c.name, c }));
    if (query) l = [{ h: "CHATS" }, ...l, { h: "MESSAGES" }, ...(l[0] ? [{ t: l[0].t, c: l[0].c, hit: true }] : [])];
    inner.style.height = l.length * 60 + "px";
    const from = Math.floor(y / 60); // only visible rows exist, as in WhatsApp
    inner.replaceChildren(...l.slice(from, from + 11).map((r, i) => {
      const e = make("div", { role: "row", style: "position:absolute;height:60px;top:" + (from + i) * 60 + "px" }, r.h ? make("div", {}, r.h) : make("span", { title: r.t }, r.t));
      if (r.c) e.addEventListener("mousedown", () => show(r.c));
      return e;
    }));
  }
  function show(c) { if (c.wrong) c = chats[1]; open = c; draw(); }
  function draw() {
    const c = open, m = $("#main"); m?.remove();
    const body = make("div", { id: "msgs" }, ...c.msgs.map((x) => make("div", { "data-id": x.id }, make("div", { class: x.out ? "message-out" : "message-in" }, make("span", {}, x.text), make("span", { "data-icon": x.tick ? "msg-check" : "msg-time" })))));
    const foot = make("footer");
    if (c.closed) foot.append("Only admins can send messages");
    else { const b = editor("10", (v) => { c.draft = v; $("#send").replaceChildren(...(v.trim() ? [send] : [])); }), send = make("button", { "aria-label": "Send" }, make("span", { "data-icon": "send" }, ">")); send.onclick = () => post(c); if (c.draft) b.append(make("p", {}, c.draft)); foot.append(b, make("span", { id: "send" })); }
    document.body.append(make("div", { id: "main" }, make("header", {}, make("span", { dir: "auto", title: c.name }, c.name), make("span", { title: "Asha, Ravi, You" }, "Asha, Ravi, You")), body, foot));
  }
  function post(c) {
    const t = c.draft; c.draft = ""; window.log.push([c.name, t]);
    if (c.lost) return draw(); // the old identical message is drawn again, the new one never appears
    const x = { out: true, id: "true_" + c.id + (c.group ? "@g.us_" : "@c.us_") + Math.random().toString(36).slice(2), text: t, tick: false }; c.msgs.push(x); draw();
    if (!c.slow) setTimeout(() => { x.tick = true; if (open === c) draw(); }, 300);
  }
  window.link = () => { linked = true; start(); };
  function start() {
    document.body.replaceChildren();
    if (!linked) return document.body.append(make("div", { "data-ref": "x" }, make("canvas", { "aria-label": "Scan me" })));
    const s = editor("3", (v) => { query = v.trim(); $("#pane-side").scrollTop = 0; list(); }), side = make("div", { id: "pane-side", style: "height:540px;overflow:auto;position:relative" }, make("div", { id: "rows", style: "position:relative" }));
    const f = (id, n) => { const b = make("button", { id: id + "-filter" }, n); b.onclick = () => { filter = id; list(); }; return b; };
    document.body.append(make("div", { id: "side" }, s, f("all", "All"), f("group", "Groups"), side)); side.onscroll = list; list();
  }
  // The link stays after a reload, and /send?phone= opens one chat or says that the number is not known.
  const to = new URLSearchParams(location.search).get("phone"); if (to) linked = true;
  window.log = JSON.parse(sessionStorage.log || "[]"); const push = window.log.push.bind(window.log); window.log.push = (x) => { const n = push(x); sessionStorage.log = JSON.stringify(window.log); return n; };
  setTimeout(() => {
    start();
    if (to) setTimeout(() => {
      if (to.endsWith("0000")) { const d = make("div", { role: "dialog" }, "Phone number shared via url is invalid.", make("button", {}, "OK")); document.body.append(d); return; }
      chats.push({ id: to, name: "+" + to, group: false, msgs: [{ out: true, id: "true_" + to + "@c.us_OLD", text: "Good morning", tick: true }] }); show(chats.at(-1));
    }, 400);
  }, 300);
}
const serve = () => new Promise((ok) => { const s = http.createServer((q, r) => (r.setHeader("content-type", "text/html; charset=utf-8"), r.end("<!doctype html><meta charset=utf-8><title>Simulated page</title><body><script>(" + page + ")()</script>"))).listen(0, "127.0.0.1", () => ok({ url: "http://127.0.0.1:" + s.address().port + "/", close: () => s.close() })); });
module.exports = { serve };
