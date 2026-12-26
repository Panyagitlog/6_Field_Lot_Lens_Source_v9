"use strict";
// Sensitive values (Aadhaar columns) are encrypted before they reach the project database, with AES-256-GCM and the
// project's own key. The key is sealed by the Windows protection of the employee's account and only given to the engine
// process while it runs. Hashes are made from the plain values first, so change detection is unaffected.
const crypto = require("node:crypto");
const TAG = "\u0001e1:", keys = new Map(), byProject = new Map();
const kidOf = (key) => crypto.createHash("sha256").update(key).digest("hex").slice(0, 8);
/** Registers the key of a project. An empty key (no Windows protection available) leaves values as they are. */
function use(project, key) {
  if (!key) return void byProject.delete(project);
  if (!/^[0-9a-f]{64}$/.test(key)) throw Object.assign(Error("The project key is damaged."), { code: "STORE_KEY" });
  const kid = kidOf(key); keys.set(kid, Buffer.from(key, "hex")); byProject.set(project, kid);
}
const sensitive = (column) => column?.type === "aadhaar";
function seal(project, value) {
  const kid = byProject.get(project); if (!kid || value === null || value === undefined || value === "") return value;
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", keys.get(kid), iv), body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return TAG + kid + ":" + iv.toString("base64url") + ":" + c.getAuthTag().toString("base64url") + ":" + body.toString("base64url");
}
/** The plain value. A value sealed with a key that is not loaded stays hidden rather than failing the whole read. */
function open(value) {
  if (typeof value !== "string" || !value.startsWith(TAG)) return value;
  const [kid, iv, tag, body] = value.slice(TAG.length).split(":"), key = keys.get(kid); if (!key) return null;
  try { const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")); d.setAuthTag(Buffer.from(tag, "base64url")); return JSON.parse(Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8")); } catch { return null; }
}
/** A copy of the record with its sensitive columns sealed. */
function sealRecord(project, record, sheet) {
  if (!byProject.has(project)) return record; const out = { ...record };
  for (const c of sheet.columns) if (sensitive(c) && c.name in out) out[c.name] = seal(project, out[c.name]);
  return out;
}
function openRecord(record) { for (const k in record) record[k] = open(record[k]); return record; }
const sealed = (v) => typeof v === "string" && v.startsWith(TAG);
module.exports = { use, seal, open, sealRecord, openRecord, sensitive, sealed };
