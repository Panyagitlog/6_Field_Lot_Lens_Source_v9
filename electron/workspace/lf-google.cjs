"use strict";
// LectureFlow: Google account for attendance through the official Google Meet REST API.
// Authorization uses the installed-app flow of Google (system browser, loopback address, PKCE). The OAuth client is
// created by the organisation in its Google Cloud project and entered in Settings: nothing secret ships with the
// application. Tokens are stored only through the Windows credential protection of this account (safeStorage).
// This connection reads meeting records. It does not sign the embedded Meet page in, and it cannot present or play.
const fs = require("node:fs");
const http = require("node:http");
const crypto = require("node:crypto");
const { URLSearchParams } = require("node:url");
const path = require("node:path");
const SCOPES = ["https://www.googleapis.com/auth/meetings.space.readonly"];
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth", TOKEN = "https://oauth2.googleapis.com/token", REVOKE = "https://oauth2.googleapis.com/revoke", API = "https://meet.googleapis.com/v2/";
const fail = (message, code = "GOOGLE") => Object.assign(Error(message), { code });
const b64u = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function createGoogle({ file, protect, openExternal, fetch = globalThis.fetch, now = Date.now }) {
  let data = null;
  const read = () => {
    if (data) return data;
    try { data = JSON.parse(protect.open(fs.readFileSync(file))); } catch { data = {}; }
    return data;
  };
  const write = (d) => {
    if (!protect) throw fail("Windows credential protection is not available, so Google tokens cannot be stored safely.", "NO_PROTECTION");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, protect.seal(JSON.stringify(d)), { mode: 0o600 });
    fs.renameSync(tmp, file);
    data = d;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function post(url, form) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw fail("Google refused the request: " + (j.error_description || j.error || r.status), j.error === "invalid_grant" ? "GOOGLE_EXPIRED" : "GOOGLE");
    return j;
  }
  async function token() {
    const d = read();
    if (!d.refresh) throw fail("Connect a Google account in LectureFlow settings first.", "GOOGLE_NOT_CONNECTED");
    if (d.access && d.expires - 60000 > now()) return d.access;
    try {
      const j = await post(TOKEN, { client_id: d.clientId, ...(d.clientSecret ? { client_secret: d.clientSecret } : {}), refresh_token: d.refresh, grant_type: "refresh_token" });
      write({ ...d, access: j.access_token, expires: now() + j.expires_in * 1000 });
      return j.access_token;
    } catch (e) {
      if (e.code === "GOOGLE_EXPIRED") { write({ ...d, access: "", refresh: "", expired: true }); throw fail("The Google authorization has expired or was revoked. Connect the account again.", "GOOGLE_EXPIRED"); }
      throw e;
    }
  }
  /** GET from the Meet API with bounded retries (rate limit, server errors, one token refresh). */
  async function get(p, params = {}) {
    const u = new URL(p, API);
    for (const [k, v] of Object.entries(params)) if (v != null && v !== "") u.searchParams.set(k, v);
    for (let attempt = 0, refreshed = false; ; attempt++) {
      const r = await fetch(u, { headers: { Authorization: "Bearer " + (await token()) } });
      if (r.status === 401 && !refreshed) { refreshed = true; read().expires = 0; continue; }
      if ((r.status === 429 || r.status >= 500) && attempt < 4) { await sleep(Math.min(30000, 1000 * 2 ** attempt + Math.random() * 500)); continue; }
      const j = await r.json().catch(() => ({}));
      if (r.status === 403) throw fail("Google denied access: " + (j.error?.message || "permission missing") + ". Check that the Meet API is enabled and the account may read this meeting.", "GOOGLE_DENIED");
      if (r.status === 404) throw fail("Google did not find this meeting for the connected account.", "GOOGLE_NOT_FOUND");
      if (!r.ok) throw fail("Google Meet API error " + r.status + ": " + (j.error?.message || ""), "GOOGLE");
      return j;
    }
  }
  async function pages(p, key, params = {}) {
    const out = [];
    let pageToken = "";
    for (let i = 0; i < 50; i++) {
      const j = await get(p, { ...params, pageSize: 250, pageToken });
      out.push(...(j[key] || []));
      if (!j.nextPageToken) break;
      pageToken = j.nextPageToken;
    }
    return out;
  }
  return {
    SCOPES,
    status() {
      const d = read();
      return { configured: !!d.clientId, connected: !!d.refresh, account: d.account || "", scopes: d.scopes || [], expires: d.expires || 0, expired: !!d.expired, clientId: d.clientId ? d.clientId.slice(0, 12) + "…" : "", protected: !!protect };
    },
    configure({ clientId, clientSecret }) {
      if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId || "")) throw fail("Enter the OAuth client ID of a Desktop app client (it ends with .apps.googleusercontent.com).", "INPUT");
      const d = read();
      write({ ...(d.clientId === clientId ? d : {}), clientId, clientSecret: String(clientSecret || "").slice(0, 200) });
    },
    /** Open the Google consent page in the system browser and wait for the answer on a loopback address. */
    async connect({ timeoutMs = 300000 } = {}) {
      const d = read();
      if (!d.clientId) throw fail("Enter the OAuth client ID first.", "GOOGLE_NOT_CONFIGURED");
      const verifier = b64u(crypto.randomBytes(48)), challenge = b64u(crypto.createHash("sha256").update(verifier).digest()), state = b64u(crypto.randomBytes(16));
      const server = http.createServer();
      await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
      const redirect = "http://127.0.0.1:" + server.address().port + "/";
      try {
        const code = await new Promise((ok, no) => {
          const t = setTimeout(() => no(fail("Google sign-in was not finished in time.", "GOOGLE_TIMEOUT")), timeoutMs);
          server.on("request", (req, res) => {
            const u = new URL(req.url, redirect);
            if (u.pathname !== "/") { res.writeHead(404).end(); return; }
            const good = u.searchParams.get("state") === state && u.searchParams.get("code");
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<!doctype html><meta charset=utf-8><body style='font-family:Segoe UI;padding:40px'><h2>" + (good ? "LectureFlow is connected. You can close this tab." : "LectureFlow was not connected.") + "</h2></body>");
            clearTimeout(t);
            good ? ok(u.searchParams.get("code")) : no(fail("Google did not grant access" + (u.searchParams.get("error") ? ": " + u.searchParams.get("error") : "."), "GOOGLE_DENIED"));
          });
          const a = new URL(AUTH);
          for (const [k, v] of Object.entries({ client_id: d.clientId, redirect_uri: redirect, response_type: "code", scope: ["openid", "email", ...SCOPES].join(" "), code_challenge: challenge, code_challenge_method: "S256", state, access_type: "offline", prompt: "consent" })) a.searchParams.set(k, v);
          openExternal(a.href);
        });
        const j = await post(TOKEN, { client_id: d.clientId, ...(d.clientSecret ? { client_secret: d.clientSecret } : {}), code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: redirect });
        let account = "";
        try { account = JSON.parse(Buffer.from(String(j.id_token || "").split(".")[1] || "", "base64url").toString()).email || ""; } catch { /* No e-mail claim. */ }
        if (!j.refresh_token) throw fail("Google did not return a lasting authorization. Remove LectureFlow from the account's third-party access and connect again.");
        write({ ...d, refresh: j.refresh_token, access: j.access_token, expires: now() + j.expires_in * 1000, scopes: String(j.scope || "").split(" "), account, expired: false });
        return this.status();
      } finally { server.close(); }
    },
    async disconnect() {
      const d = read();
      if (d.refresh) await fetch(REVOKE + "?token=" + encodeURIComponent(d.refresh), { method: "POST" }).catch(() => {});
      write({ clientId: d.clientId, clientSecret: d.clientSecret });
    },
    /** Connectivity test: resolves the meeting space of a Meet link. */
    space: (code) => get("spaces/" + encodeURIComponent(code)),
    /** Conference records of a space that started after `from`, newest first. */
    async records(spaceName, from) {
      const list = await pages("conferenceRecords", "conferenceRecords", { filter: 'space.name="' + spaceName + '"' + (from ? ' AND start_time>="' + new Date(from).toISOString() + '"' : "") });
      return list.sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
    },
    /**
     * Participants with their sessions for one conference record. A signed-in user is identified by the Google user ID,
     * so the sessions of all devices of that user belong together. Anonymous and phone participants stay separate.
     */
    async attendance(recordName) {
      const parts = await pages(recordName + "/participants", "participants");
      const out = [];
      for (const p of parts) {
        const sessions = await pages(p.name + "/participantSessions", "participantSessions");
        const u = p.signedinUser, a = p.anonymousUser, ph = p.phoneUser;
        out.push({
          key: u?.user || p.name, name: u?.displayName || a?.displayName || ph?.displayName || "Unknown participant", email: "",
          kind: u ? "signed-in" : a ? "anonymous" : ph ? "phone" : "unknown", verified: !!u, source: "Google Meet API",
          sessions: sessions.map((s) => ({ join: Date.parse(s.startTime), leave: s.endTime ? Date.parse(s.endTime) : null })),
        });
      }
      // Several participant entries of one signed-in user (several devices) become one person.
      const merged = new Map();
      for (const p of out) { const m = merged.get(p.key); if (m) m.sessions.push(...p.sessions); else merged.set(p.key, { ...p }); }
      return [...merged.values()];
    },
  };
}
module.exports = { createGoogle, SCOPES };
