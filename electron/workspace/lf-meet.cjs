"use strict";
// LectureFlow: Google Meet or Zoom (web client) in a WebContentsView of the main window, in its own persistent session.
// The page is remote content: sandboxed, no preload, no Node, navigation and permissions limited to Google origins.
// Google can change Meet at any time, so every step is read back from the page and an unclear page is reported,
// never assumed. Sign-in, waiting rooms and host decisions are left to people; this code only waits and reports.
const PARTITION = "persist:lectureflow-google-meet";
const ZOOM_LOGIN = "https://zoom.us/signin";
const MEET = "https://meet.google.com";
const fail = (message, o = {}) => Object.assign(Error(message), { code: "MEET", ...o });
/** Top-level pages the view may show: Meet and Google sign-in. Everything else is refused. */
function allowedPage(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:") return false;
    if (/(^|\.)zoom\.(us|com)$/.test(x.hostname)) return true;
    return ["meet.google.com", "accounts.google.com", "accounts.google.co.in", "accounts.youtube.com", "myaccount.google.com", "consent.google.com", "gds.google.com", "workspace.google.com", "support.google.com"].includes(x.hostname) || /(^|\.)google\.(com|co\.in)$/.test(x.hostname) && x.pathname.startsWith("/accounts");
  } catch { return false; }
}
const meetUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname === "meet.google.com" && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(x.pathname); } catch { return false; } };
/** A Zoom meeting link: zoom.us/j/ID, /wc/join/ID, /wc/ID/join (any Zoom subdomain), with an optional passcode. */
function zoomInfo(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || !/(^|\.)zoom\.(us|com)$/.test(x.hostname)) return null;
    const m = x.pathname.match(/^\/(?:j|w|s|wc\/join|wc)\/(\d{9,11})(?:\/.*)?$/);
    return m ? { id: m[1], pwd: x.searchParams.get("pwd") || "" } : null;
  } catch { return null; }
}
// Keep the invitation's regional host, path and encoded parameters intact.
const zoomWeb = (u) => zoomInfo(u) ? u : "";
const meetCode = (u) => (meetUrl(u) ? new URL(u).pathname.slice(1).toLowerCase() : zoomInfo(u)?.id || "");
/** "meet", "zoom" or "" for a meeting link. */
const platform = (u) => (meetUrl(u) ? "meet" : zoomInfo(u) ? "zoom" : "");
const meetingUrl = (u) => !!platform(u);
const zoomHost = (h) => /(^|\.)zoom\.(us|com)$/.test(h || "");

/* These functions run inside the Meet page. */
function meetKit() {
  // Zoom draws parts of its web client in same-origin frames: those documents are read too.
  const docs = () => { const out = [document]; for (let i = 0; i < out.length && out.length < 20; i++) for (const f of out[i].querySelectorAll("iframe")) { try { if (f.contentDocument) out.push(f.contentDocument); } catch { /* Other origin. */ } } return out; };
  const all = (sel) => docs().flatMap((d) => [...d.querySelectorAll(sel)]);
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const label = (e) => (e.getAttribute("aria-label") || e.getAttribute("data-tooltip") || e.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (e.ownerDocument.defaultView || window).getComputedStyle(e).visibility !== "hidden"; };
  const buttons = () => all('button,[role="button"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="switch"],[role="option"],a[role="link"],a[href]').filter(visible);
  const find = (re, not) => buttons().find((b) => b !== not && (re.test(txt(b)) || re.test(label(b)))) || null;
  const inputs = () => all("input").filter(visible);
  const body = () => docs().map((d) => txt(d.body || d.documentElement)).join(" ").slice(0, 30000);
  const press = (e) => { e.scrollIntoView?.({ block: "center" }); e.click(); };
  /** Type into a field the way a person does, so page frameworks see the value. */
  const fill = (e, v) => { const set = Object.getOwnPropertyDescriptor(e.ownerDocument.defaultView.HTMLInputElement.prototype, "value").set; e.focus(); set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); };
  const zoom = /(^|\.)zoom\.(us|com)$/.test(location.hostname);
  return { txt, label, buttons, find, inputs, body, press, fill, visible, zoom };
}
function meetState() {
  const K = meetKit();
  if (K.zoom) return zoomState(K);
  const host = location.hostname;
  if (host === "accounts.google.com") return /browser or app may not be secure|couldn.t sign you in|this browser may not be secure/i.test(K.body()) ? { state: "unsupported" } : { state: "signin" };
  if (host !== "meet.google.com") return { state: "other", url: location.href };
  const b = K.body();
  const leave = K.find(/^leave call/i);
  const count = () => {
    for (const e of K.buttons()) {
      const l = K.label(e) + " " + K.txt(e);
      if (!/people|participants|show everyone/i.test(l)) continue;
      const m = l.match(/(\d{1,4})/);
      if (m) return Number(m[1]);
    }
    return null;
  };
  if (leave) {
    const presenting = /you are presenting|you're presenting/i.test(b) || !!K.find(/stop presenting/i);
    const asking = /wants to join|want to join|asking to join/i.test(b);
    return { state: "incall", presenting, count: count(), asking, recordingByMeet: /this call is being recorded|recording has started/i.test(b) };
  }
  if (/check your meeting code|meeting code (is|isn.t) (not )?valid|invalid video call name/i.test(b)) return { state: "invalid" };
  if (/you can.t join this (video )?call|denied your request|request to join was denied|no one responded to your request|you can.t create a meeting yourself/i.test(b)) return { state: "denied", detail: (b.match(/you can.t join this (video )?call|you can.t create a meeting yourself|[^.]{0,60}denied your request|no one responded to your request/i) || ["Request refused"])[0].trim() };
  if (/asking to be let in|you.ll join the call when someone lets you in|please wait until a meeting host brings you|waiting for the host/i.test(b)) return { state: "waiting" };
  if (/you left the meeting|you.ve left the meeting|you.ve been removed|the call has ended|meeting has ended|call ended|return to home screen/i.test(b)) return { state: "ended" };
  const join = K.find(/^(join now|ask to join|join|start meeting|switch here|join here too|rejoin)$/i);
  if (join) return { state: "prejoin", join: K.txt(join) || K.label(join) };
  if (K.find(/^sign in$/i) || /sign in to (join|continue)|to join this call, sign in/i.test(b)) return { state: "signin" };
  return { state: "loading" };
}
/**
 * Microphone and camera of this account as wanted ({ mic, camera }, true = on), read back from the button labels.
 * In Zoom, computer audio is joined first, so the meeting sound reaches the recording. Returns the state found.
 */
async function meetDevices(K, o) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  if (K.zoom) { const a = K.find(/^join audio by computer$|^join audio$|^join with computer audio$|^computer audio$/i); if (a) { K.press(a); await wait(1200); out.audioJoined = true; } }
  const rules = K.zoom
    ? [["mic", /^mute$|^mute my microphone$|^mute microphone$/i, /^unmute$|^unmute my microphone$|^unmute microphone$/i], ["camera", /^stop video$|^stop my video$/i, /^start video$|^start my video$/i]]
    : [["mic", /turn off microphone/i, /turn on microphone/i], ["camera", /turn off camera/i, /turn on camera/i]];
  for (const [k, isOn, isOff] of rules) {
    if (typeof o[k] !== "boolean") continue;
    const b = K.find(o[k] ? isOff : isOn);
    if (b) { K.press(b); await wait(600); }
    out[k] = K.find(isOn) ? true : K.find(isOff) ? false : null;
  }
  return out;
}
async function meetJoin(K, o) {
  if (K.zoom) return zoomJoin(K, o);
  await meetDevices(K, o);
  const join = K.find(/^(join now|ask to join|join|start meeting|switch here|join here too|rejoin)$/i);
  if (!join) return { error: "nojoin" };
  const text = K.txt(join) || K.label(join);
  K.press(join);
  return { ok: true, pressed: text };
}
async function meetPresent(K) {
  if (K.zoom) return zoomPresent(K);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (K.find(/stop presenting/i)) return { ok: true, already: true };
  const b = K.find(/^(present now|share screen|present)/i) || K.find(/present now|share screen/i);
  if (!b) return { error: "nobutton" };
  K.press(b);
  // Some versions open a menu first. Any entry leads to the same request, which this application answers.
  for (let i = 0; i < 10; i++) {
    await wait(300);
    const item = K.find(/^(a tab|your entire screen|entire screen|a window|window)$/i);
    if (item) { K.press(item); break; }
    if (K.find(/stop presenting/i)) break;
  }
  await wait(500);
  const confirm = K.find(/^(share|present|share screen)$/i);
  if (confirm && !K.find(/stop presenting/i)) K.press(confirm);
  return { ok: true };
}
async function meetStop(K) { if (K.zoom) { const z = K.find(/^stop shar(e|ing)( screen)?$/i); if (z) K.press(z); return { ok: !!z }; } const b = K.find(/stop presenting/i); if (b) K.press(b); return { ok: !!b }; }
async function meetLeave(K, everyone) {
  if (K.zoom) return zoomLeave(K, everyone);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (everyone) {
    // Hosts see "End call for everyone" next to the leave button, or a choice after pressing it.
    const end = K.find(/end (the )?call for (all|everyone)|end for everyone/i);
    if (end) { K.press(end); await wait(600); const sure = K.find(/^end (the )?call( for (all|everyone))?$|^end for everyone$/i); if (sure) K.press(sure); return { ok: true, ended: true }; }
  }
  const b = K.find(/^leave call/i);
  if (!b) return { error: "nobutton" };
  K.press(b);
  await wait(700);
  if (everyone) { const all = K.find(/end (the )?call for (all|everyone)|end for everyone/i); if (all) { K.press(all); return { ok: true, ended: true }; } }
  const just = K.find(/just leave( the call)?/i);
  if (just) K.press(just);
  return { ok: true, ended: false };
}
/** Names in the open People panel. Supplementary only: the panel shows who is there now, not who was there. */
function meetPeople() {
  const K = meetKit();
  if (K.zoom) return zoomPeople(K);
  // The People panel list; Meet has named it Participants, People, In call, In the meeting and Contributors.
  const list = [...document.querySelectorAll('[role="list"]')].find((l) => /participant|people|in call|in the meeting|contributors|सहभागी|लोग/i.test(l.getAttribute("aria-label") || ""))
    || [...document.querySelectorAll('[role="list"]')].find((l) => l.querySelector('[role="listitem"][data-participant-id]'));
  if (!list) return { open: false, names: [] };
  const clean = (n) => n.replace(/\s*\((you|host|meeting host|co-host|presentation|guest)\)\s*/gi, " ").replace(/\s+/g, " ").trim();
  const names = [...list.querySelectorAll('[role="listitem"]')].map((i) => clean(i.getAttribute("aria-label") || K.txt(i).split(/\n| {2}/)[0] || "")).filter((n) => n && n.length < 120 && !/^(contributors|in the meeting|waiting to join)\b/i.test(n));
  return { open: true, names: [...new Set(names)] };
}
async function meetAdmit(K) { if (K.zoom) { const z = K.find(/^admit all$/i) || K.find(/^admit$/i); if (z) K.press(z); return { ok: !!z }; } const b = K.find(/^admit all$/i) || K.find(/^admit$/i); if (b) { K.press(b); return { ok: true }; } const v = K.find(/^view all$/i); if (v) { K.press(v); return { ok: false, opened: true }; } return { ok: false }; }
async function meetOpenPeople(K) { const b = K.buttons().find((e) => /people|show everyone|participants|particpants/i.test(K.label(e) + " " + (K.zoom ? K.txt(e) : ""))); if (b) { K.press(b); return { ok: true }; } return { ok: false }; }

/** Host control: mute every participant. Needs host or co-host rights in the meeting. */
async function meetMuteAll(K) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const re = /^mute all$|^mute everyone$|mute all participants|mute everyone/i;
  let b = K.find(re);
  if (!b) { const p = K.buttons().find((e) => /people|show everyone|participants|particpants/i.test(K.label(e) + " " + K.txt(e))); if (p) { K.press(p); await wait(1200); b = K.find(re); } }
  if (!b) return { ok: false, error: "No “Mute all” control was found. Only the host or a co-host can mute everyone." };
  K.press(b);
  await wait(800);
  const sure = K.find(/^(yes|continue|mute|mute all|mute everyone)$/i, b);
  if (sure) K.press(sure);
  return { ok: true };
}
/** Host control: turn participants' cameras off (Meet host controls: video for everyone; Zoom: stop/forbid video). */
async function meetCamerasOff(K) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const on = (e) => e.getAttribute("aria-checked") === "true" || e.getAttribute("aria-pressed") === "true";
  const direct = K.find(/stop (all|everyone'?s) video|stop video for (all|everyone)|ask all to (stop|turn off) (video|camera)|turn off (video|camera)s? for (all|everyone)/i);
  if (direct) { K.press(direct); await wait(800); const sure = K.find(/^(yes|continue|stop|turn off)$/i, direct); if (sure) K.press(sure); return { ok: true }; }
  // Meet: Host controls → "Turn on their video" switch. Zoom: Security → "Start Video" (participants may not start video).
  const panel = K.find(K.zoom ? /^security$/i : /host controls/i);
  if (panel) { K.press(panel); await wait(1200); }
  const sw = K.buttons().find((e) => on(e) && (K.zoom ? /^start video$/i : /their video|^video$|turn on (their )?video/i).test(K.label(e) + " " + K.txt(e)));
  if (sw) { K.press(sw); await wait(600); if (K.zoom && panel) K.press(panel); return { ok: true, locked: true }; }
  if (panel && K.zoom) K.press(panel);
  return { ok: false, error: "No control for participants' cameras was found. Only the host or a co-host can do this, and the meeting must allow it." };
}

/* Zoom web client (app.zoom.us/wc). Same contract as the Meet functions above. */
function zoomState(K) {
  const b = K.body(), p = location.pathname;
  if (/^\/(signin|login)(\/|$)/i.test(p)) return { state: "signin" };
  if (/this meeting link is invalid|invalid meeting id|meeting does not exist|meeting id is not valid/i.test(b))
    return { state: "invalid", detail: /3,?001/.test(b) ? "3001" : "link" };
  if (!p.startsWith("/wc/")) {
    const browser = K.find(/^(join|start) from (your )?browser$/i);
    if (browser) return { state: "prejoin", join: K.txt(browser) || K.label(browser) };
    if (/sign in to (join|start)|only authenticated users can join/i.test(b)) return { state: "signin" };
    return { state: "loading" };
  }
  const leave = K.find(/^(leave|end)( meeting)?$/i);
  if (leave) {
    let count = null;
    for (const e of K.buttons()) { const l = K.label(e) + " " + K.txt(e); if (!/particip|particpant/i.test(l)) continue; const m = l.match(/(\d{1,4})/); if (m) { count = Number(m[1]); break; } }
    return { state: "incall", presenting: !!K.find(/^stop shar(e|ing)( screen)?$/i) || /you are screen sharing|you're sharing/i.test(b), count, asking: !!K.find(/^admit( all)?$/i) || /entered the waiting room|is waiting in the waiting room/i.test(b), recordingByMeet: /this meeting is being recorded|recording\.\.\.|cloud recording is on/i.test(b) };
  }
  if (/\/(signin|login)/.test(p) || /sign in to join|only authenticated users can join|authorized attendees only/i.test(b)) return { state: "signin" };
  if (/browser (is )?not supported|unsupported browser|update your browser to join/i.test(b)) return { state: "unsupported" };
  if (/meeting id or passcode is incorrect|wrong passcode/i.test(b)) return { state: "invalid", detail: "passcode" };
  if (/removed you from the meeting|you have been removed|host has locked this meeting|meeting is locked|not allowed to join this meeting/i.test(b)) return { state: "denied", detail: (b.match(/[^.]{0,40}(removed you from the meeting|you have been removed|locked this meeting|meeting is locked|not allowed to join this meeting)/i) || ["Zoom refused"])[0].trim() };
  if (/host will let you in soon|waiting for the host to start|please wait for the host|we.ve let them know you.re here|you are in the waiting room/i.test(b)) return { state: "waiting" };
  if (/meeting has been ended|this meeting has ended|the meeting has ended|you left the meeting|meeting is over/i.test(b)) return { state: "ended" };
  const join = K.find(/^(join|join meeting|join from (your )?browser)$/i);
  if (join && K.inputs().some((i) => /name/i.test([i.id, i.name, i.placeholder, K.label(i)].join(" ")) && !i.value.trim())) return { state: "signin" };
  if (join) return { state: "prejoin", join: K.txt(join) || K.label(join) };
  return { state: "loading" };
}
async function zoomJoin(K, o) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const web = K.find(/^(join|start) from (your )?browser$/i);
  if (web) { K.press(web); return { ok: true, pressed: K.txt(web) || "Join from your browser" }; }
  if (!location.pathname.startsWith("/wc/")) return { error: "nojoin" };
  const field = (re) => K.inputs().find((i) => re.test([i.id, i.name, i.placeholder, i.type, K.label(i)].join(" ")));
  const name = field(/name/i);
  if (name && !name.value.trim()) return { error: "signin" };
  const pwd = field(/pwd|passcode|password/i);
  if (pwd && !pwd.value && o.passcode) K.fill(pwd, o.passcode);
  await meetDevices(K, o);
  await wait(400);
  const join = K.find(/^(join|join meeting)$/i);
  if (!join) return { error: "nojoin" };
  K.press(join);
  return { ok: true, pressed: K.txt(join) || "Join" };
}
async function zoomPresent(K) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const stop = /^stop shar(e|ing)( screen)?$/i;
  if (K.find(stop)) return { ok: true, already: true };
  const b = K.find(/^share( screen)?$/i) || K.find(/share screen/i);
  if (!b) return { error: "nobutton" };
  K.press(b);
  // Some versions ask what to share first. Any choice leads to the request this application answers.
  for (let i = 0; i < 10; i++) {
    await wait(300);
    if (K.find(stop)) break;
    const c = K.find(/^(share|share screen|browser tab|a tab|screen|entire screen)$/i, b);
    if (c) { K.press(c); break; }
  }
  return { ok: true };
}
async function zoomLeave(K, everyone) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const b = K.find(/^leave( meeting)?$/i);
  if (!b) return { error: "nobutton" };
  K.press(b);
  await wait(800);
  if (everyone) { const e = K.find(/end meeting for all/i); if (e) { K.press(e); await wait(600); const sure = K.find(/^end meeting( for all)?$/i, e); if (sure) K.press(sure); return { ok: true, ended: true }; } }
  const just = K.find(/^leave meeting$/i, b);
  if (just) K.press(just);
  return { ok: true, ended: false };
}
function zoomPeople(K) {
  const items = [...document.querySelectorAll('[class*="participants-item__display-name"],[class*="participants-item__name"]')];
  if (items.length) return { open: true, names: [...new Set(items.map((e) => K.txt(e).replace(/\((host|me|co-host|guest)[^)]*\)/gi, "").trim()).filter((n) => n && n.length < 120))] };
  const list = [...document.querySelectorAll('[role="list"],[role="listbox"]')].find((l) => /particip/i.test(l.getAttribute("aria-label") || l.className || ""));
  if (!list) return { open: false, names: [] };
  return { open: true, names: [...new Set([...list.querySelectorAll('[role="listitem"],[role="option"]')].map((i) => (K.label(i) || K.txt(i)).split(/,|\n/)[0].trim()).filter((n) => n && n.length < 120))] };
}
const HELPERS = { meetKit, meetDevices, zoomState, zoomJoin, zoomPresent, zoomLeave, zoomPeople };

/**
 * The code that runs one of the page functions inside the Meet page. Reading functions (state, people) get the kit
 * through meetKit() themselves; action functions receive it as K. Both forms are a single expression.
 */
function script(fn, ...args) {
  const defs = Object.entries(HELPERS).map(([k, f]) => "const " + k + "=(" + f + ");").join("");
  if (fn === meetState || fn === meetPeople) return "(()=>{" + defs + "return (" + fn + ")()})()";
  return "(async()=>{" + defs + "const K=meetKit();return (" + fn + ")(K," + args.map((a) => JSON.stringify(a)).join(",") + ")})()";
}
/**
 * One Meet page for the signed-in employee. Placed into the LectureFlow panel when shown; otherwise kept hidden at a real
 * size, so the meeting goes on while the employee works in another application.
 */
function createMeet({ WebContentsView, session, host, screen = null, changed = () => {}, presentTarget = () => null, devices = () => ({ mic: false, camera: false }), log = () => {} }) {
  let view = null, on = null, want = false, spot = null, full = false, state = { state: "closed" }, timer = null, held = false, zoom = 1, autoSignIn = "", under = false;
  const HIDDEN = { x: 0, y: 0, width: 1280, height: 800 };
  // While a lecture runs, the meeting is drawn at this size in real pixels whenever it is not on screen, so recordings
  // and screenshots are sharp and complete. Measured on the UHD 620 laptop: a hidden view keeps its old size, and a view
  // in a small panel box is recorded at the size of that box; a visible view under the application page is not.
  let stagePx = { width: 1920, height: 1080 };
  const page = () => (view && !view.webContents.isDestroyed() ? view.webContents : null);
  const set = (s) => { const k = JSON.stringify(s); if (k !== JSON.stringify(state)) { state = s; changed(); } };
  const ses = () => {
    const s = session.fromPartition(PARTITION);
    if (s.__lectureflow) return s;
    s.__lectureflow = true;
    const meetOrigin = (u) => { try { const x = new URL(u); return x.protocol === "https:" && (x.origin === MEET || zoomHost(x.hostname)); } catch { return false; } };
    const isZoom = (u) => { try { return zoomHost(new URL(u).hostname); } catch { return false; } };
    // Camera and microphone only for Meet and only as configured; display capture only for Meet.
    s.setPermissionRequestHandler((wc, perm, cb, d) => {
      const origin = d?.requestingUrl || wc?.getURL() || "";
      if (!meetOrigin(origin)) return cb(false);
      if (perm === "display-capture") return cb(true);
      if (perm === "media") {
        const want = devices(), types = d.mediaTypes || [];
        // Electron reports "present something" (getDisplayMedia) as media with no device types. Its answer comes only
        // from the display handler below: the lecture window, never the screen.
        if (!types.length) return cb(true);
        // Zoom connects the meeting sound only with "computer audio", which needs the microphone. It is granted for Zoom
        // and kept muted by LectureFlow unless the setup or the operator turns it on.
        return cb(types.every((t) => (t === "audio" && (want.mic || isZoom(origin))) || (t === "video" && want.camera)));
      }
      if (perm === "fullscreen" || perm === "clipboard-sanitized-write") return cb(true);
      cb(false);
    });
    // Checks only say whether Meet may ask; the request handler above decides what is granted.
    s.setPermissionCheckHandler((_wc, perm, origin) => meetOrigin(origin) && ["fullscreen", "clipboard-sanitized-write", "media", "display-capture"].includes(perm));
    // Meet asks for something to present: give it the LectureFlow presentation window and its sound, nothing else.
    s.setDisplayMediaRequestHandler((req, cb) => {
      const t = presentTarget();
      if (!t || !meetOrigin(req.securityOrigin || req.frame?.url || "")) { log("Presentation request refused: no lecture presentation is ready."); return cb({}); }
      log("Presentation request answered with the lecture presentation window" + (req.audioRequested ? " and its sound." : "."));
      cb(req.audioRequested ? { video: t, audio: t } : { video: t });
    }, { useSystemPicker: false });
    s.on("will-download", (e) => e.preventDefault());
    return s;
  };
  function layout() {
    if (!view) return;
    const w = host();
    if (!w || w.isDestroyed()) return;
    if (on !== w) {
      if (on && !on.isDestroyed()) try { on.contentView.removeChildView(view); } catch { /* Gone. */ }
      w.contentView.addChildView(view);
      under = false;
      on = w;
      w.once("closed", () => { if (on === w) { on = null; drop(); } });
      w.webContents.on("did-start-loading", () => { if (on === w) { spot = null; layout(); } });
    }
    const [cw, ch] = w.getContentSize();
    const show = want && (full || !!spot);
    // The z-order changes only when needed: on top when the operator sees it, under the application page otherwise.
    const below = !show && held;
    if (below !== under) { try { w.contentView.removeChildView(view); if (below) w.contentView.addChildView(view, 0); else w.contentView.addChildView(view); } catch { /* Gone. */ } under = below; }
    if (below) {
      const sf = screen ? screen.getDisplayMatching(w.getBounds()).scaleFactor || 1 : 1;
      view.setBounds({ x: 0, y: 0, width: Math.round(stagePx.width / sf), height: Math.round(stagePx.height / sf) });
      view.setVisible(true);
      return;
    }
    if (show && full) view.setBounds({ x: 0, y: 39, width: cw, height: Math.max(1, ch - 39) });
    else if (show) {
      const z = w.webContents.getZoomFactor() || 1;
      const x = Math.max(0, Math.round(spot.x * z)), y = Math.max(39, Math.round(spot.y * z)), r = Math.min(cw, Math.round((spot.x + spot.width) * z)), b = Math.min(ch, Math.round((spot.y + spot.height) * z));
      view.setBounds({ x, y, width: Math.max(1, r - x), height: Math.max(1, b - y) });
    } else view.setBounds(HIDDEN);
    view.setVisible(show);
  }
  function drop() {
    clearInterval(timer);
    const v = view;
    view = null;
    if (v) {
      if (held && !v.webContents.isDestroyed() && typeof v.webContents.decrementCapturerCount === "function") v.webContents.decrementCapturerCount(true);
      if (on && !on.isDestroyed()) try { on.contentView.removeChildView(v); } catch { /* Gone. */ }
      if (!v.webContents.isDestroyed()) v.webContents.close();
    }
    held = false;
    under = false;
    on = null;
    set({ state: "closed" });
  }
  const run = (fn, ...args) => {
    const wc = page();
    if (!wc) return Promise.reject(fail("The meeting page is closed."));
    const code = script(fn, ...args);
    let t;
    // userGesture: Meet may only ask to present after a click; this click is the operator's configured action.
    return Promise.race([wc.executeJavaScript(code, true), new Promise((_, no) => (t = setTimeout(() => no(fail("The meeting page did not answer in time.")), 30000)))]).finally(() => clearTimeout(t));
  };
  const look = async () => {
    const wc = page();
    if (!wc) return set({ state: "closed" });
    if (wc.isLoading()) return;
    try {
      const before = wc.getURL();
      const s = await run(meetState);
      if (wc !== page() || wc.isLoading() || before !== wc.getURL()) return;
      set({ ...s, url: wc.getURL(), canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward(), loading: wc.isLoading(), zoom });
      // Meet refuses a browser without a Google sign-in. Instead of leaving its dead-end page on screen, show Google's
      // own sign-in once per meeting link; after sign-in Google returns to the meeting. A signed-in refusal stays visible.
      if (s.state === "denied" && meetUrl(wc.getURL().split("?")[0]) && autoSignIn !== wc.getURL() && !(await signedIn())) {
        autoSignIn = wc.getURL();
        log("Google Meet refused a browser without Google sign-in: showing the Google sign-in page.");
        signIn(autoSignIn);
      }
    } catch { /* The page is changing. */ }
  };
  /** A Google sign-in cookie in this session. */
  const signedIn = async () => (await ses().cookies.get({ domain: "google.com" })).some((c) => ["SID", "__Secure-1PSID", "__Secure-3PSID"].includes(c.name));
  /** Google's sign-in page in the meeting view; afterwards Google continues to the meeting link. */
  function signIn(back) {
    const to = meetUrl(back || "") ? back : MEET + "/";
    const u = "https://accounts.google.com/ServiceLogin?ltmpl=meet&continue=" + encodeURIComponent(to);
    if (!page()) open(to, false);
    set({ state: "signin" });
    page().loadURL(u).catch(() => {});
  }
  function open(url, show = false) {
    if (url !== ZOOM_LOGIN && !meetingUrl(url) && url !== MEET + "/") throw fail("This is not a Google Meet or Zoom meeting link.");
    if (zoomInfo(url)) url = zoomWeb(url);
    if (!page()) {
      if (view) drop();
      view = new WebContentsView({ webPreferences: { session: ses(), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, spellcheck: false, autoplayPolicy: "no-user-gesture-required" } });
      view.setBackgroundColor("#ffffff");
      const wc = view.webContents;
      // Pop-ups (help pages, other Google products) are not opened inside the application.
      wc.setWindowOpenHandler(() => ({ action: "deny" }));
      const stay = (e, to) => { if (!allowedPage(to)) { e.preventDefault(); log("Navigation refused: " + new URL(to).host); } };
      wc.on("will-navigate", stay);
      wc.on("will-redirect", stay);
      wc.on("did-fail-load", (_e, code, desc, _u, main) => { if (main && code !== -3) set({ state: "offline", detail: desc }); });
      wc.on("render-process-gone", (_e, d) => { log("The meeting page stopped: " + d.reason); drop(); set({ state: "crashed", detail: d.reason }); });
      wc.on("did-start-loading", () => changed());
      wc.on("did-stop-loading", () => look());
      layout();
      set({ state: "loading" });
      wc.loadURL(url).catch(() => {});
      timer = setInterval(look, 1500);
    } else if (page().getURL() !== url || ["invalid", "ended", "offline", "denied"].includes(state.state)) {
      set({ state: "loading", url });
      page().loadURL(url).catch(() => {});
    }
    if (show) { want = true; layout(); changed(); }
  }
  async function waitFor(pred, ms, every = 1000) {
    const end = Date.now() + ms;
    for (;;) { await look(); if (pred(state)) return state; if (Date.now() > end) return null; await new Promise((r) => setTimeout(r, every)); }
  }
  return {
    PARTITION,
    state: () => state,
    open,
    zoomSignIn() { open(ZOOM_LOGIN, true); },
    signIn(back) { autoSignIn = back || autoSignIn; signIn(back || page()?.getURL()); if (!want) { want = true; changed(); } layout(); },
    signedIn,
    shown: () => want,
    full: () => full,
    show() { if (!want) { want = true; changed(); } layout(); },
    hide() { if (want || full) { want = false; full = false; changed(); } layout(); },
    place(rect) { spot = rect; layout(); },
    fullscreen(v) { full = !!v; if (full) want = true; layout(); changed(); },
    look,
    waitFor,
    async join(o) { const r = await run(meetJoin, o); if (r.error) throw fail("The join button of the meeting page was not found."); return r; },
    async present() { const r = await run(meetPresent); if (r.error) throw fail("The Present / Share screen button was not found. The meeting may not allow presenting for this account."); return r; },
    /** Microphone and camera of this account: { mic, camera } (true = on). Returns what the page shows afterwards. */
    devices: (o) => run(meetDevices, o),
    muteAll: () => run(meetMuteAll),
    camerasOff: () => run(meetCamerasOff),
    /** Real-pixel size at which the meeting is drawn for recording while it is not on screen. */
    stage(px) { if (px?.width > 0 && px?.height > 0) { stagePx = { width: Math.round(px.width), height: Math.round(px.height) }; layout(); } },
    stopPresenting: () => run(meetStop),
    async leave(everyone) { return run(meetLeave, !!everyone); },
    people: () => run(meetPeople),
    openPeople: () => run(meetOpenPeople),
    admit: () => run(meetAdmit),
    /** Keep the page drawing while hidden, for screenshots and recording. */
    hold(v) {
      const wc = page();
      if (!wc || v === held) return;
      // Older Electron needs a capturer count to keep a hidden page drawing. Electron 38 removed it: there
      // backgroundThrottling: false keeps drawing, and capturePage(…, { stayHidden: true }) photographs a hidden page.
      if (typeof wc.incrementCapturerCount === "function") { if (v) wc.incrementCapturerCount(undefined, true, true); else wc.decrementCapturerCount(true); }
      held = v;
      layout();
    },
    /** A picture of the meeting view only. Null when the page cannot be drawn. */
    async capture() { const wc = page(); if (!wc) return null; const img = await wc.capturePage(undefined, { stayHidden: true }); return img.isEmpty() ? null : img; },
    frame: () => page()?.mainFrame || null,
    nav(action) {
      const wc = page();
      if (!wc) return;
      const h = wc.navigationHistory;
      if (action === "back" && h.canGoBack()) h.goBack();
      else if (action === "forward" && h.canGoForward()) h.goForward();
      else if (action === "reload") wc.reload();
      else if (action === "zoomIn") wc.setZoomFactor((zoom = Math.min(2, Math.round((zoom + 0.1) * 10) / 10)));
      else if (action === "zoomOut") wc.setZoomFactor((zoom = Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10)));
      else if (action === "zoomReset") wc.setZoomFactor((zoom = 1));
      look();
    },
    async signOut() { const s = ses(); drop(); await s.clearStorageData(); await s.clearCache(); },
    close() { want = false; full = false; drop(); },
  };
}
module.exports = { createMeet, allowedPage, meetUrl, meetCode, meetingUrl, platform, zoomInfo, zoomWeb, PARTITION, script, _page: { meetKit, meetState, meetPeople, meetJoin, meetPresent, meetLeave, meetDevices, meetMuteAll, meetCamerasOff, zoomState } };
