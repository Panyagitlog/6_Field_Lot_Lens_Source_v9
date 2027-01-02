"use strict";
/* global PointerEvent, DataTransfer, ClipboardEvent, Node */
// Drives WhatsApp Web in its own window. The employee links it once with the QR code; the link stays on this computer.
// WhatsApp can change its page at any time. Every step is therefore checked, and an unclear page stops the send.
const URL_WA = "https://web.whatsapp.com/";
const fail = (message, o = {}) => Object.assign(Error(message), { code: "WHATSAPP", ...o });
const CHANGED = "WhatsApp Web looks different from what this application knows. Nothing was sent. An update of this application is needed.";

/* These functions run inside the WhatsApp page. */
function kit() {
  const q = (list, root = document) => { for (const s of list) { const e = root.querySelector(s); if (e) return e; } return null; };
  const tidy = (s) => (s || "").normalize("NFC").replace(/\u200b|\u200c|\u200d|\u200e|\u200f|[\u202a-\u202e]|[\u2060-\u2069]|\ufeff|\ufe0f/g, "").replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, "-").replace(/[\u2018\u2019\u201b\u2032]/g, "'").replace(/[\u201c\u201d\u201f\u2033]/g, '"').replace(/\s+/g, " ").trim();
  // Dashes and quotes have look-alike forms (– — ‘ ’ “ ”); a name typed with one matches the group written with another.
  // Emoji are pictures in WhatsApp; their text is in alt.
  const read = (e) => { let s = ""; for (const n of e.childNodes) s += n.nodeType === 3 ? n.data : n.nodeName === "IMG" ? n.alt || "" : n.nodeName === "BR" ? "\n" : n.nodeType === 1 ? read(n) + (/^(P|DIV)$/.test(n.nodeName) ? "\n" : "") : ""; return s; };
  const wait = async (fn, ms) => { const end = Date.now() + ms; for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) return null; await new Promise((ok) => setTimeout(ok, 20)); } };
  /** Go on as soon as fn() has stopped changing for `quiet` ms, or after `ms` at most. Faster than a fixed pause. */
  const settle = async (fn, quiet = 60, ms = 500) => { const end = Date.now() + ms; let last = fn(), since = Date.now(); while (Date.now() < end) { await new Promise((ok) => setTimeout(ok, 20)); const v = fn(); if (v !== last) { last = v; since = Date.now(); } else if (Date.now() - since >= quiet) return; } };
  // The messages of the open chat have drawn when they carry their IDs.
  const loaded = () => wait(() => main() && main().querySelector("[data-id]"), 1500);
  const press = (e) => { for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) e.dispatchEvent(new (t.startsWith("p") ? PointerEvent : MouseEvent)(t, { bubbles: true, cancelable: true, view: window, button: 0 })); };
  const side = () => document.querySelector("#pane-side"),
    main = () => document.querySelector("#main"),
    search = () => q(['#side [contenteditable="true"]', "#side input[type=text]", '#side input[role="textbox"]', '[contenteditable="true"][data-tab="3"]', 'input[data-tab="3"]']),
    box = () => main() && q(['footer [contenteditable="true"][data-tab="10"]', 'footer [contenteditable="true"][role="textbox"]', 'footer [contenteditable="true"]'], main());
  const value = (e) => ("value" in e && e.nodeName === "INPUT" ? e.value : read(e));
  const write = async (e, text) => {
    if (!e.isConnected) return; // WhatsApp drew a new box; the old one needs nothing.
    e.focus();
    if (e.nodeName === "INPUT") { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, text); e.dispatchEvent(new Event("input", { bubbles: true })); return; }
    const clear = async () => { if (tidy(value(e))) { document.execCommand("selectAll"); document.execCommand("delete"); await wait(() => !tidy(value(e)), 1500); } };
    await clear();
    if (!text) return;
    const same = () => tidy(value(e)) === tidy(text);
    // One line (a group name, a short message): type it directly. This is instant, where an ignored paste costs 1.5 s.
    if (!text.includes("\n")) {
      document.execCommand("insertText", false, text);
      if (await wait(same, 300)) return;
      await clear();
    }
    // Several lines: paste keeps the line breaks; typing a line break could press Send early.
    const d = new DataTransfer();
    d.setData("text/plain", text);
    e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
    if (!(await wait(() => tidy(value(e)), 1500))) document.execCommand("insertText", false, text);
    await wait(same, 2500);
  };
  const rows = () => { const p = side(); if (!p) return []; const l = [...p.querySelectorAll('[role="row"],[role="listitem"]')].filter((r) => !r.querySelector('[role="row"],[role="listitem"]')); return l.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top); };
  const title = (r) => { const t = r.querySelector("span[title]"); return t ? t.getAttribute("title") : null; };
  const opened = () => { const h = main() && main().querySelector("header"); if (!h) return []; return [...h.querySelectorAll('span[title],span[dir="auto"]')].map((s) => s.getAttribute("title") || read(s)).slice(0, 1); };
  // Own messages, oldest first. WhatsApp gives each message you sent an ID starting with "true_"; the class
  // message-out is older and WhatsApp has dropped it at times, so both are used.
  const sent = () => {
    const m = main();
    if (!m) return [];
    const own = new Set();
    for (const e of m.querySelectorAll('[data-id^="true_"]')) if (!e.parentElement?.closest('[data-id^="true_"]')) own.add(e);
    for (const e of m.querySelectorAll(".message-out")) own.add(e.closest('[data-id^="true_"]') || e);
    return [...own].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  };
  // Conversations of one person carry c.us or lid in their message IDs, groups carry g.us.
  const person = () => { const ids = [...main().querySelectorAll("[data-id]")].map((e) => e.dataset.id); return !ids.some((i) => i.includes("@g.us")) && ids.some((i) => /^(true|false)_[^_]*@(c\.us|lid|s\.whatsapp\.net)/.test(i)); };
  /** Put the message into the open chat, or say why not. */
  const put = async (text) => {
    const b = box();
    if (tidy(value(b))) return { error: "draft" };
    await write(b, text);
    if (tidy(value(b)) !== tidy(text)) { await write(b, ""); return { error: "text" }; }
    return { ok: true };
  };
  return { put, q, tidy, read, wait, settle, loaded, press, side, main, search, box, value, write, rows, title, opened, sent, person };
}
function pageState() {
  if (document.querySelector("#pane-side")) return "ready";
  if ([...document.querySelectorAll('[role="dialog"] button')].some((b) => /use here/i.test(b.innerText))) return "elsewhere";
  if (document.querySelector("[data-ref] canvas, canvas[aria-label], [data-ref]")) return "link";
  return "loading";
}
async function pageGroups(K) {
  const b = document.querySelector("#group-filter") || [...document.querySelectorAll('#side button,#side [role="tab"]')].find((x) => /^(groups|समूह|गट|ग्रुप)$/i.test(K.tidy(x.innerText)));
  if (!b) return { error: "filter" };
  K.press(b);
  await new Promise((ok) => setTimeout(ok, 700));
  const p = K.side(), found = new Set();
  // Only visible rows exist in the page. Read them after the list has drawn the whole visible part.
  const drawn = () => { const v = p.getBoundingClientRect(), l = K.rows().map((r) => r.getBoundingClientRect()); return l.some((r) => r.top <= v.top + 4 && r.bottom > v.top + 4) && (l.some((r) => r.bottom >= v.bottom - 4) || p.scrollTop + p.clientHeight >= p.scrollHeight - 4); };
  // A hidden window can draw late and report a scroll late, so the page is told directly.
  const move = async (y) => { p.scrollTop = y; p.dispatchEvent(new Event("scroll", { bubbles: true })); await new Promise((ok) => setTimeout(ok, 120)); await K.wait(drawn, 2000); };
  // Repeat the whole pass until it finds nothing new.
  for (let pass = 0, before = -1; pass < 4 && found.size !== before; pass++) {
    before = found.size;
    await move(0);
    for (let i = 0, still = 0; i < 400 && still < 3; i++) {
      for (const r of K.rows()) { const t = K.title(r); if (t && K.tidy(t)) found.add(t.trim()); }
      const y = p.scrollTop;
      await move(y + p.clientHeight * 0.6);
      still = p.scrollTop === y ? still + 1 : 0;
    }
  }
  p.scrollTop = 0;
  const all = document.querySelector("#all-filter") || b;
  K.press(all);
  return { names: [...found] };
}
/** Open a group by its exact name and put the message into its box. Nothing is sent here. */
async function pageWrite(K, name, text) {
  const s = K.search();
  if (!s || !K.side()) return { error: "changed" };
  // Milliseconds of each step, shown in the terminal, to find where time goes.
  const t0 = Date.now(), ms = {}, at = (k) => (ms[k] = Date.now() - t0);
  const all = document.querySelector("#all-filter");
  if (all) K.press(all);
  const parts = name.split(/[-\u2010-\u2015\u2212'"\u2018\u2019\u201c\u201d]/).map((x) => x.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  await K.write(s, parts.length > 1 ? parts[0] : name);
  at("search typed");
  const key = (s) => K.tidy(s).toLowerCase(),
    same = (r) => key(K.title(r)) === key(name);
  const hit = await K.wait(() => K.rows().some(same), 9000);
  if (!hit) { await K.write(K.search() || s, ""); return { error: "missing" }; }
  at("found");
  // Let the results finish drawing, so a second chat with the same name is seen.
  await K.settle(() => K.rows().map(K.title).join("\n"));
  at("results settled");
  // Results come in sections, chats first. Later sections repeat a name for messages found inside it.
  const list = K.rows(), i = list.findIndex(same);
  let end = i;
  while (end < list.length && K.title(list[end])) end++;
  let hits = list.slice(i, end).filter(same);
  // An old group often keeps its name after a new one is made. Archived chats show an "Archived" label in the results:
  // when exactly one chat with this name is not archived, that is the group in use.
  if (hits.length > 1) {
    const label = /^(archived|संग्रहित|संग्रहीत|आर्काइव्ड|आर्काइव किया गया)$/i;
    const archived = (r) => [...r.querySelectorAll("span,div")].some((e) => !e.childElementCount && !e.closest("span[title]") && label.test(K.tidy(e.textContent)));
    const live = hits.filter((r) => !archived(r));
    if (live.length === 1) hits = live;
  }
  if (hits.length !== 1) { await K.write(K.search() || s, ""); return { error: hits.length ? "double" : "missing" }; }
  const r = hits[0];
  K.press(r.querySelector("span[title]"));
  const open = await K.wait(() => K.box() && K.opened().some((t) => key(t) === key(name)), 9000);
  at("chat opened");
  await K.write(K.search() || s, "");
  at("search cleared");
  if (!open) return K.main() && !K.box() && K.opened().some((t) => key(t) === key(name)) ? { error: "closed" } : { error: K.main() && K.opened().length ? "wrong" : "changed" };
  await K.loaded();
  at("messages loaded");
  if (K.person()) return { error: "person" };
  const r2 = await K.put(text);
  at("text in box");
  return { ...r2, ms, title: K.opened()[0] };
}
/** A chat opened by its number on a fresh page: no other chat can be open. Fill its box, and report the shown title. */
async function pagePerson(K, phone, text) {
  const wrong = () => [...document.querySelectorAll('[role="dialog"]')].find((d) => /invalid|not on whatsapp|isn.t on whatsapp/i.test(d.innerText)),
    end = await K.wait(() => wrong() || (K.box() && K.opened()[0]), 45000);
  if (!end) return { error: "slow" };
  if (wrong()) { const b = wrong().querySelector("button"); if (b) K.press(b); return { error: "number" }; }
  await K.loaded();
  const ids = [...K.main().querySelectorAll("[data-id]")].map((e) => e.dataset.id);
  if (ids.some((i) => i.includes("@g.us") || (/@c\.us/.test(i) && !i.includes(phone + "@c.us")))) return { error: "moved" };
  return { ...(await K.put(text)), title: K.opened()[0] };
}
/**
 * Press Send once, then wait until the message stands in the chat.
 * quick: go on once WhatsApp holds the message; it delivers it in the background, as when a person switches chats.
 * Otherwise (the last message of a run) wait for the tick, which also shows that the connection works.
 */
async function pageSend(K, name, text, quick) {
  const b = K.box();
  if (!b || !K.opened().some((t) => K.tidy(t) === K.tidy(name)) || K.tidy(K.value(b)) !== K.tidy(text)) return { error: "moved" };
  // Without internet WhatsApp would only queue the message. Then nothing is called sent.
  if (!navigator.onLine) { await K.write(b, ""); return { error: "offline" }; }
  const icon = () => K.q(['span[data-icon="send"]', 'span[data-icon="wds-ic-send-filled"]', '[data-icon^="wds-ic-send"]', 'button[aria-label="Send"]', '[role="button"][aria-label="Send"]'], K.main());
  const send = await K.wait(icon, 3000);
  if (!send) { await K.write(b, ""); return { error: "changed" }; }
  // The same text may have been sent yesterday, so the new message is recognised by its ID, not by its text.
  const key = (m) => (m && (m.closest("[data-id]") || m.querySelector("[data-id]"))?.dataset.id) || m,
    last = key(K.sent().at(-1));
  const t0 = Date.now();
  K.press(send.closest('button,[role="button"]') || send);
  const plain = (s) => K.tidy(s.replace(/[*_~`]|^[>-] /gm, "")), head = plain(text).slice(0, 60);
  // WhatsApp took the message when its box is empty again.
  const taken = () => !K.tidy(K.value(K.box() || b));
  const found = () => { const m = K.sent().at(-1); return m && key(m) !== last && taken() && plain(K.read(m)).includes(head) ? m : null; };
  const mine = await K.wait(found, 6000);
  if (!mine) {
    // A slow computer can draw the message late, or WhatsApp marks own messages differently. The chat list then shows
    // "You: <text>" for this chat: that also proves WhatsApp holds the message.
    const gone = await K.wait(taken, 1500);
    const ticks = '[data-icon="msg-check"],[data-icon="msg-dblcheck"],[data-icon^="wds-ic-check"],[data-icon^="wds-ic-read"],[data-icon^="wds-ic-deliver"],[data-icon^="wds-ic-double-check"]';
    const row = gone && (await K.wait(() => K.rows().find((r) => K.tidy(K.title(r)) === K.tidy(name) && plain(K.read(r)).includes(head.slice(0, 40))), 4000));
    if (row) return { state: row.querySelector(ticks) || quick ? (row.querySelector(ticks) ? "sent" : "queued") : (await K.wait(() => row.isConnected && row.querySelector(ticks), 15000)) ? "sent" : "unsure", ms: { "shown in chat list": Date.now() - t0 } };
    return { state: "unsure", ms: { [gone ? "box emptied, message not recognised" : "box not emptied"]: Date.now() - t0 } };
  }
  const tick = () => { const m = K.sent().at(-1); return m && m.querySelector('[data-icon="msg-check"],[data-icon="msg-dblcheck"],[data-icon^="wds-ic-check"],[data-icon^="wds-ic-read"],[data-icon^="wds-ic-deliver"],[data-icon^="wds-ic-double-check"],[aria-label~="Sent" i],[aria-label~="Delivered" i],[aria-label~="Read" i]'); };
  const shown = Date.now() - t0;
  if (quick) return { state: tick() ? "sent" : "queued", ms: { "message shown": shown, done: Date.now() - t0 } };
  return { state: (await K.wait(tick, 20000)) ? "sent" : "unsure", ms: { "message shown": shown, "tick": Date.now() - t0 } };
}
const REASON = {
  changed: () => fail(CHANGED, { fatal: true }),
  missing: () => fail("No matching WhatsApp chat was found. Refresh groups from WhatsApp and check the current group name."),
  offline: () => fail("There is no internet connection. Nothing was sent.", { fatal: true }),
  double: () => fail("More than one active chat has this name. Rename or archive the old group in WhatsApp."),
  person: () => fail("This name belongs to a person, not a group."),
  closed: () => fail("Only admins can write in this group."),
  draft: () => fail("This chat has unsent text in WhatsApp. Send or delete it there first."),
  text: () => fail("WhatsApp did not accept the text. Nothing was sent."),
  number: () => fail("This number is not on WhatsApp."),
  slow: () => fail("The chat did not open. Nothing was sent."),
  wrong: () => fail("WhatsApp opened another chat. Nothing was sent."),
  moved: () => fail("Another chat was opened during sending. Nothing was sent."),
};
/**
 * One WhatsApp Web page for the signed-in employee, shown inside the application window.
 * The page lives in a view of the main window. It is shown in the panel of WhatsApp Scheduler while the employee
 * wants to see it, and is otherwise kept hidden, so planned messages still go out while other pages are open.
 */
function createDriver({ WebContentsView, session, partition, host, url = URL_WA, changed = () => {} }) {
  let view = null, on = null, state = "closed", timer = null, gone = false, want = false, spot = null, ended = 0;
  const origin = new URL(url).origin;
  // Size of the page while it is hidden. WhatsApp only draws the rows that fit, so it must keep a real size.
  const HIDDEN = { x: 0, y: 0, width: 1180, height: 820 };
  const page = () => (view && !view.webContents.isDestroyed() ? view.webContents : null);
  const run = (fn, ...args) => {
    const wc = page();
    if (!wc) throw fail("WhatsApp was closed.", { fatal: true });
    const code = fn === pageState ? "(" + fn + ")()" : "(async()=>{const K=(" + kit + ")();return (" + fn + ")(K," + args.map((a) => JSON.stringify(a)).join(",") + ")})()";
    let t;
    return Promise.race([wc.executeJavaScript(code, true), new Promise((_, no) => (t = setTimeout(() => no(fail("WhatsApp did not answer in time.", { slow: true })), 150000)))]).finally(() => clearTimeout(t));
  };
  const set = (s) => { if (s !== state) { state = s; changed(); } };
  const look = async () => { const wc = page(); if (!wc) return set("closed"); if (state !== "offline" || !wc.isLoading()) try { const s = await run(pageState); if (!(state === "offline" && s === "loading")) set(s); } catch { /* The page is changing. */ } };
  /** Put the view into the main window, at the panel when it is shown. */
  function layout() {
    if (!view) return;
    const w = host();
    if (!w || w.isDestroyed()) return;
    if (on !== w) {
      if (on && !on.isDestroyed()) try { on.contentView.removeChildView(view); } catch { /* Already gone. */ }
      w.contentView.addChildView(view);
      on = w;
      w.once("closed", () => { if (on === w) { on = null; drop(); } });
      // The application page reloads (Refresh button): its panel is gone until it reports again.
      w.webContents.on("did-start-loading", () => { if (on === w) { spot = null; layout(); } });
    }
    const show = want && !!spot;
    if (show) {
      // The panel is measured in page pixels. The view is placed in window pixels.
      const z = w.webContents.getZoomFactor() || 1, [cw, ch] = w.getContentSize();
      // As in SIDH (modules/portal.cjs): round the edges, and stay below the 39 pixel title bar of Windows.
      const x = Math.max(0, Math.round(spot.x * z)), y = Math.max(39, Math.round(spot.y * z)),
        r = Math.min(cw, Math.round((spot.x + spot.width) * z)), b = Math.min(ch, Math.round((spot.y + spot.height) * z));
      view.setBounds({ x, y, width: Math.max(1, r - x), height: Math.max(1, b - y) });
    } else view.setBounds(HIDDEN);
    view.setVisible(show);
  }
  function drop() {
    clearInterval(timer);
    const v = view;
    view = null;
    if (v) {
      if (on && !on.isDestroyed()) try { on.contentView.removeChildView(v); } catch { /* Already gone. */ }
      if (!v.webContents.isDestroyed()) v.webContents.close();
    }
    on = null;
    set("closed");
  }
  function open(show) {
    if (gone) throw fail("Sign in again.");
    if (!page()) {
      if (view) drop();
      const ses = session.fromPartition(partition);
      // WhatsApp Web refuses unknown browsers. This is the Chromium that runs here, without the application's own name.
      ses.setUserAgent(ses.getUserAgent().replace(/\s(?!Mozilla|AppleWebKit|Chrome|Safari)[^\s/()]+\/[\d.]+(?=\s|$)/g, ""));
      ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
      ses.setPermissionCheckHandler(() => false);
      ses.removeAllListeners("will-download");
      ses.on("will-download", (e) => e.preventDefault());
      view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
      view.setBackgroundColor("#ffffff");
      const wc = view.webContents;
      wc.setWindowOpenHandler(() => ({ action: "deny" }));
      const stay = (e, to) => { if (new URL(to).origin !== origin) e.preventDefault(); };
      wc.on("will-navigate", stay);
      wc.on("will-redirect", stay);
      wc.on("did-fail-load", (_e, code, _d, _u, mainFrame) => { if (mainFrame && code !== -3) set("offline"); });
      wc.on("render-process-gone", () => drop());
      layout();
      set("loading");
      wc.loadURL(url).catch(() => {});
      timer = setInterval(look, 1500);
    } else if (state === "offline") { set("loading"); page().loadURL(url).catch(() => {}); }
    if (show) {
      if (!want) { want = true; changed(); }
      layout();
      const w = host();
      if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); if (!w.isVisible()) w.show(); }
    }
  }
  const TEXT = { link: "WhatsApp is not linked. Open WhatsApp here and scan the QR code with your phone.", elsewhere: "WhatsApp is open in another window or browser. Open WhatsApp here and choose Use here.", offline: "WhatsApp Web could not be opened. Check the internet connection.", loading: "WhatsApp did not finish loading.", closed: "The WhatsApp window was closed." };
  return {
    state: () => state,
    open,
    /** True while the employee wants to see WhatsApp in the panel. */
    shown: () => want,
    hide() { if (want) { want = false; changed(); } layout(); },
    /** Where the panel is in the application page, or null while it is not on screen. */
    place(rect) { spot = rect; layout(); },
    async ready(ms = 90000) {
      open(false);
      const end = Date.now() + ms;
      for (;;) {
        await look();
        if (state === "ready") return;
        if (state === "link" || state === "elsewhere" || state === "offline" || Date.now() > end) throw fail(TEXT[state] || TEXT.loading, { fatal: true });
        await new Promise((ok) => setTimeout(ok, 400));
      }
    },
    async groups() {
      await this.ready();
      const r = await run(pageGroups);
      if (r.error) throw fail("The group list could not be read. Add the group names by hand.");
      return r.names;
    },
    async send(name, text, phone, quick) {
      const t0 = Date.now(), idle = ended ? t0 - ended : 0;
      try { return await this.sendOne(name, text, phone, quick, (a, b) => console.log("[WhatsApp] " + JSON.stringify(name || phone) + " total " + (Date.now() - t0) + " ms, idle before " + idle + " ms | write " + JSON.stringify(a?.ms || {}) + " | send " + JSON.stringify(b?.ms || {}))); }
      finally { ended = Date.now(); }
    },
    async sendOne(name, text, phone, quick, report) {
      await look();
      if (state !== "ready") throw fail(TEXT[state] || TEXT.loading, { fatal: true });
      let a;
      if (phone) {
        set("loading");
        const to = new URL("send", url);
        to.search = new URL(url).search;
        to.searchParams.set("phone", phone);
        await page()?.loadURL(to.href).catch(() => {}); // A failed load is seen by ready().
        await this.ready();
        a = await run(pagePerson, phone, text);
        name = a.title;
      } else a = await run(pageWrite, name, text);
      if (a.error) throw (REASON[a.error] || REASON.changed)();
      name = a.title || name;
      let b;
      // From here the message may have left, so an unknown end is never called a failure.
      try { b = await run(pageSend, name, text, !!quick); } catch { throw fail("The connection to WhatsApp ended while sending. Check this chat in WhatsApp.", { unsure: true }); }
      report(a, b);
      if (b.error) throw (REASON[b.error] || REASON.changed)();
      return b.state;
    },
    async unlink() { const ses = session.fromPartition(partition); drop(); await ses.clearStorageData(); await ses.clearCache(); },
    close() { gone = true; want = false; drop(); },
  };
}
// kit and pageGroups are also used by Exam Tracker (modules/exam-tracker) to list the groups of its own WhatsApp page.
module.exports = { createDriver, kit, pageGroups };
