"use strict";
// WhatsApp Scheduler: saved messages, daily times and the send queue. The browser part is in wa-page.cjs.
//
// Rules:
//  - A send is written to disk before WhatsApp is touched. After a crash nothing is repeated on its own.
//  - A time that passed while the application was closed is sent only within the allowed delay, otherwise it is listed as missed.
//  - One group at a time. A result is "sent" only after WhatsApp shows the message with its tick.
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { MAX_PEOPLE } = require("./wa-people.cjs");
const MAX_GROUPS = 100,
  GAP = 0,
  KEEP = 200;
const fail = (message, code = "INPUT") => Object.assign(Error(message), { code });
const pad = (n) => String(n).padStart(2, "0");
const dayOf = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** {date} and {day} become the day of sending. */
const fill = (text, d) => text.replace(/\{date\}/gi, pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear()).replace(/\{day\}/gi, DAYS[d.getDay()]);
/** Every {Column} of the list becomes the value of this person. */
const TOKEN = /\{([^{}\n]{1,80})\}/g;
const personal = (text, fields) => text.replace(TOKEN, (all, k) => { const f = Object.keys(fields).find((x) => x.toLowerCase() === k.trim().toLowerCase()); return f ? fields[f] : all; });
const at = (d, time) => { const [h, m] = time.split(":").map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(); };
/** The latest planned moment at or before now, or 0. */
function previous(m, now) {
  if (!m.time) return 0;
  if (m.date) { const t = at(new Date(m.date + "T12:00:00"), m.time); return t <= now ? t : 0; }
  for (let i = 0; i < 8; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const t = at(d, m.time);
    if (m.days.includes(d.getDay()) && t <= now) return t;
  }
  return 0;
}
function next(m, now) {
  if (!m.time || !m.on) return 0;
  if (m.date) { const t = at(new Date(m.date + "T12:00:00"), m.time); return t > now ? t : 0; }
  for (let i = 0; i < 8; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    const t = at(d, m.time);
    if (m.days.includes(d.getDay()) && t > now) return t;
  }
  return 0;
}
class Scheduler {
  constructor({ file, protect, driver, log = () => {}, emit = () => {}, notify = () => {}, allowed = async () => {}, clock = Date.now, gap = GAP }) {
    Object.assign(this, { file, protect, driver, log, emit, notify, allowed, clock, gap });
    this.data = { v: 1, agreed: 0, late: 15, awake: true, messages: [], groups: [], runs: [] };
    try {
      const raw = fs.readFileSync(file);
      Object.assign(this.data, JSON.parse(protect ? protect.open(raw) : raw.toString("utf8")));
    } catch (e) {
      // Keep an unreadable file for inspection instead of replacing it.
      if (e.code !== "ENOENT") { try { fs.renameSync(file, file + ".unreadable-" + this.clock()); } catch { /* It stays where it is. */ } this.damaged = true; }
    }
    // The application stopped in the middle of a run: say what is known, and repeat nothing.
    for (const r of this.data.runs) for (const g of r.groups) {
      if (g.state === "sending") Object.assign(g, { state: "unsure", note: "The application closed while sending. Check this chat in WhatsApp." });
      if (g.state === "waiting") Object.assign(g, { state: "failed", note: "Not sent, because the application closed." });
    }
    this.queue = [];
    this.current = null;
  }
  save() {
    if (this.closed) return; // A newer engine may own the file.
    const text = JSON.stringify(this.data),
      tmp = this.file + ".tmp";
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const fd = fs.openSync(tmp, "w", 0o600);
    try { fs.writeFileSync(fd, this.protect ? this.protect.seal(text) : text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
    this.emit();
  }
  view() {
    const now = this.clock();
    return { agreed: !!this.data.agreed, late: this.data.late, awake: this.data.awake, damaged: !!this.damaged, groups: this.data.groups, runs: this.data.runs.slice(0, 100), sending: this.current, messages: this.data.messages.map((m) => ({ ...m, next: next(m, now) })) };
  }
  active() { const now = this.clock(); return !this.closed && this.data.messages.some((m) => next(m, now)); }
  agree() { this.data.agreed = this.clock(); this.save(); }
  settings({ late, awake }) {
    if (late !== undefined) { if (!Number.isInteger(late) || late < 1 || late > 240) throw fail("Choose a delay from 1 to 240 minutes."); this.data.late = late; }
    if (awake !== undefined) this.data.awake = awake === true;
    this.save();
  }
  setGroups(names, replace) {
    const clean = [...new Set(names.map((n) => String(n).trim()).filter(Boolean))];
    if (clean.length > 2000 || clean.some((n) => n.length > 150)) throw fail("A group name is too long, or there are too many groups.");
    this.data.groups = (replace ? clean : [...new Set([...this.data.groups, ...clean])]).sort((a, b) => a.localeCompare(b));
    this.save();
  }
  put(x) {
    const text = String(x.text || "").replace(/\r\n?/g, "\n").trim(),
      name = String(x.name || "").trim() || text.split("\n")[0].slice(0, 60),
      people = (x.people || []).map((p) => ({ name: p.name, phone: p.phone, fields: { ...p.fields } })),
      groups = people.length ? [] : [...new Set((x.groups || []).map((g) => String(g).trim()).filter(Boolean))],
      time = x.time || "";
    if (!text) throw fail("Write a message.");
    if (text.length > 4000 || name.length > 100) throw fail("The message or its name is too long.");
    if (groups.length > MAX_GROUPS) throw fail("Choose up to " + MAX_GROUPS + " groups for one message.");
    if (people.length > MAX_PEOPLE) throw fail("Choose up to " + MAX_PEOPLE + " people for one message.");
    if (people.some((p) => !/^[1-9]\d{7,14}$/.test(p.phone) || !p.name) || new Set(people.map((p) => p.phone)).size !== people.length) throw fail("The list has a wrong or repeated number.");
    // A message with an unfilled {Column} must never leave.
    if (people.length) for (const [, k] of text.matchAll(TOKEN)) {
      if (/^(date|day)$/i.test(k.trim())) continue;
      const empty = people.find((p) => !Object.entries(p.fields).some(([f, v]) => f.toLowerCase() === k.trim().toLowerCase() && v));
      if (empty) throw fail("{" + k + "} has no value for " + empty.name + ". Correct the list or the message.");
    }
    const m = { people, id: x.id || crypto.randomUUID(), name, text, groups, time, days: [], date: "", on: false, from: this.clock(), done: 0 };
    if (time) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail("Choose a time.");
      if (!groups.length && !people.length) throw fail("Choose at least one group.");
      if (people.length && !x.date) throw fail("A list of people can be sent once, not repeated every day.");
      if (x.date) {
        if (!/^\d{4}-\d\d-\d\d$/.test(x.date) || Number.isNaN(Date.parse(x.date))) throw fail("Choose a date.");
        m.date = x.date;
      } else {
        m.days = [...new Set(x.days || [])].filter((d) => Number.isInteger(d) && d >= 0 && d < 7).sort();
        if (!m.days.length) throw fail("Choose at least one day.");
      }
      m.on = x.on !== false;
      if (m.on && !this.data.agreed) throw fail("Read and accept the notice first.", "NOTICE");
      if (m.on && m.date && !next(m, this.clock())) throw fail("This date and time have passed.");
    }
    const i = this.data.messages.findIndex((y) => y.id === m.id);
    if (x.id && i < 0) throw fail("This message was deleted.", "NOT_FOUND");
    if (i < 0) this.data.messages.unshift(m);
    else this.data.messages[i] = m;
    this.save();
    return m.id;
  }
  get(id) { const m = this.data.messages.find((x) => x.id === id); if (!m) throw fail("This message was deleted.", "NOT_FOUND"); return m; }
  toggle(id, on) { return this.put({ ...this.get(id), on }); }
  remove(id) { this.get(id); this.data.messages = this.data.messages.filter((m) => m.id !== id); this.save(); }
  /** Send one saved message now, or again to the groups that surely did not get it. */
  start(id, { retry } = {}) {
    if (!this.data.agreed) throw fail("Read and accept the notice first.", "NOTICE");
    if (retry) {
      const r = this.data.runs.find((x) => x.id === retry);
      const left = r?.groups.filter((g) => g.state === "failed") || [];
      if (!left.length) throw fail("No group is left to send to.");
      return this.enqueue({ name: r.name, text: r.text, left }, this.clock(), "again");
    }
    const m = this.get(id);
    if (!m.groups.length && !m.people?.length) throw fail("Choose at least one group.");
    return this.enqueue(m, this.clock(), "now");
  }
  targets(m, when) {
    if (m.left) return m.left.map((g) => ({ ...g, state: "waiting", note: "" }));
    if (m.people?.length) return m.people.map((p) => ({ name: p.name, phone: p.phone, text: personal(fill(m.text, new Date(when)), p.fields), state: "waiting", note: "" }));
    return m.groups.map((name) => ({ name, state: "waiting", note: "" }));
  }
  enqueue(m, when, kind) {
    const r = { id: crypto.randomUUID(), message: m.id || "", name: m.name, text: fill(m.text, new Date(when)), at: this.clock(), planned: when, kind, groups: this.targets(m, when) };
    this.data.runs = [r, ...this.data.runs].slice(0, KEEP);
    this.save();
    this.queue.push(r);
    this.work();
    return r.id;
  }
  missed(m, when, note) {
    this.data.runs = [{ id: crypto.randomUUID(), message: m.id, name: m.name, text: fill(m.text, new Date(when)), at: this.clock(), planned: when, kind: "missed", groups: this.targets(m, when).map((g) => ({ ...g, state: "failed", note })) }, ...this.data.runs].slice(0, KEEP);
    this.log({ name: m.name, sent: 0, failed: m.groups.length || m.people.length, unsure: 0, missed: true });
    this.notify({ title: "Scheduled WhatsApp message missed", body: m.name });
  }
  /** Called every few seconds. */
  async tick() {
    if (this.checking || this.closed) return;
    this.checking = true;
    try {
      const now = this.clock();
      for (const m of [...this.data.messages]) {
        if (!m.on || !m.time) continue;
        const t = previous(m, now);
        if (!t || t <= m.done || t < m.from) continue;
        const late = now - t > this.data.late * 60000;
        if (!late) {
          // The account must still be valid. Without internet the time stays open until the allowed delay ends.
          try { await this.allowed(); } catch { continue; }
          if (this.closed) return;
        }
        // The message may have been changed or switched off during the check.
        const live = this.data.messages.find((x) => x.id === m.id);
        if (live !== m || !m.on) continue;
        m.done = t;
        if (m.date) m.on = false;
        if (late) { this.missed(m, t, "The application was closed, offline or signed out at this time."); this.save(); }
        else this.enqueue(m, t, "planned");
      }
    } finally {
      this.checking = false;
    }
  }
  stop() { this.halt = true; for (const r of this.queue) this.skip(r, "Stopped."); this.queue = []; this.save(); }
  skip(r, note) { for (const g of r.groups) if (g.state === "waiting") Object.assign(g, { state: "failed", note }); }
  sending() { return !!this.current; }
  async work() {
    if (this.working) return this.working;
    this.working = (async () => {
      while (this.queue.length && !this.closed) {
        const r = this.queue.shift();
        this.current = r.id;
        this.halt = false;
        this.emit();
        try {
          await this.driver.ready();
          for (const [i, g] of r.groups.entries()) {
            if (this.halt || this.closed) break;
            // No pause between two messages: the next chat opens as soon as WhatsApp has confirmed the last one.
            if (i && this.gap > 0) await new Promise((ok) => setTimeout(ok, this.gap));
            if (this.halt || this.closed) break;
            g.state = "sending";
            this.save();
            try {
              // Every message but the last goes on as soon as WhatsApp holds it. The last one waits for its tick.
              const s = await this.driver.send(g.name, g.text || r.text, g.phone, i < r.groups.length - 1);
              Object.assign(g, s === "sent" ? { state: "sent", note: "", at: this.clock() } : s === "queued" ? { state: "sent", note: "Handed to WhatsApp. It was still on its way when the next chat opened.", at: this.clock() } : { state: "unsure", note: "WhatsApp has not confirmed it yet. Check this chat in WhatsApp." });
            } catch (e) {
              Object.assign(g, { state: e.unsure ? "unsure" : "failed", note: e.message });
              if (e.fatal) { this.skip(r, e.message); this.save(); break; }
            }
            this.save();
          }
          this.skip(r, "Stopped.");
        } catch (e) {
          this.skip(r, e.message);
        }
        this.current = null;
        if (this.closed) break;
        this.save();
        const n = (s) => r.groups.filter((g) => g.state === s).length,
          bad = n("failed") + n("unsure");
        this.log({ name: r.name, sent: n("sent"), failed: n("failed"), unsure: n("unsure"), id: r.id });
        this.notify({ title: bad ? "WhatsApp message needs attention" : "WhatsApp message sent", body: r.name + ": " + n("sent") + " of " + r.groups.length + (r.groups[0].phone ? " people" : " groups") });
      }
    })().finally(() => { this.working = null; this.current = null; });
    return this.working;
  }
  close() {
    if (this.closed) return;
    const r = this.data.runs.find((x) => x.id === this.current);
    for (const g of r?.groups || []) if (g.state === "sending") Object.assign(g, { state: "unsure", note: "The application closed while sending. Check this chat in WhatsApp." });
    for (const x of [r, ...this.queue]) if (x) this.skip(x, "Not sent, because the application closed or the account signed out.");
    if (r || this.queue.length) try { this.save(); } catch { /* The next start marks them again. */ }
    this.closed = this.halt = true;
    this.queue = [];
  }
}
module.exports = { Scheduler, fill, next, previous, dayOf, MAX_GROUPS };
