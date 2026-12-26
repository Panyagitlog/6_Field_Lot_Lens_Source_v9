"use strict";
// Permission-checked operations of WhatsApp Scheduler. Each employee has their own messages, history and WhatsApp link.
const path = require("node:path"),
  crypto = require("node:crypto");
const V = require("../validators.cjs");
const { readPeople } = require("./wa-people.cjs");
const { Scheduler } = require("./wa-engine.cjs");
function createWhatsApp({ dir, protect, audit, ui, emit, who, current, can, read = (p) => p }) {
  let s = null, driver = null, timer = null, owner = "";
  const off = () => { throw Object.assign(Error("WhatsApp Scheduler needs the desktop application."), { code: "UNAVAILABLE" }); };
  function engine() {
    const w = who();
    if (s && owner === w.id) return s;
    close();
    owner = w.id;
    const key = crypto.createHash("sha256").update(w.id).digest("hex").slice(0, 24),
      changed = () => emit("whatsapp", {});
    driver = ui.whatsapp?.("persist:lotlens-whatsapp-" + key, changed) || { state: () => "closed", open: off, ready: async () => off(), groups: async () => off(), send: async () => off(), unlink: async () => off(), close() {}, shown: () => false, hide() {}, place() {} };
    s = new Scheduler({
      file: path.join(dir, "whatsapp", key + ".bin"), protect, driver, gap: ui.test && Number(process.env.LOTLENS_TEST_WA_GAP) || undefined,
      emit: () => { ui.keepAwake?.(!!s && s.data.awake && s.active()); changed(); },
      // Names of the message and numbers only. The text is never written to the audit log.
      log: (r) => audit.write({ app: "whatsapp", action: r.missed ? "Scheduled message missed" : "Send WhatsApp message", operationId: r.id, result: r.failed || r.unsure ? "failed" : "success", count: r.sent, note: r.name + ": " + r.sent + " sent, " + r.failed + " failed, " + r.unsure + " unclear" }),
      notify: (n) => { emit("whatsapp-notice", n); ui.notify?.({ ...n, open: () => emit("whatsapp-open", {}) }); },
      allowed: async () => { const u = await current("whatsapp.state"); if (u.id !== w.id || !can(u.role)) { close(); throw Error("Signed out."); } },
    });
    ui.keepAwake?.(s.data.awake && s.active());
    timer = setInterval(() => s?.tick().catch(() => {}), 5000);
    s.tick().catch(() => {});
    return s;
  }
  function close() {
    clearInterval(timer);
    s?.close();
    driver?.close();
    s = driver = null;
    owner = "";
    ui.keepAwake?.(false);
  }
  const id = (x) => V.str(x, "message", { max: 40, allowEmpty: false }),
    names = (l) => V.arr(l || [], "groups", 2000).map((g) => V.str(g, "Group", { max: 150, allowEmpty: false }));
  const state = () => ({ ...engine().view(), link: driver.state(), view: !!driver.shown?.(), startup: ui.startup?.() ?? null });
  const spot = (r) => { if (!r) return null; const n = (k) => { const v = Number(r[k]); if (!Number.isFinite(v) || v < 0 || v > 20000) throw Object.assign(Error("Wrong place."), { code: "INPUT" }); return Math.round(v); }; return { x: n("x"), y: n("y"), width: n("width"), height: n("height") }; };
  // Sending by hand shows WhatsApp in the panel, so the employee sees each message go out.
  const watch = () => { try { driver.open(true); } catch { /* The send reports the problem. */ } };
  const ops = {
    "whatsapp.state": state,
    "whatsapp.agree": () => { engine().agree(); audit.write({ app: "whatsapp", action: "Accept WhatsApp notice", result: "success" }); },
    "whatsapp.open": () => { engine(); driver.open(true); },
    "whatsapp.hide": () => { engine(); driver.hide?.(); },
    "whatsapp.place": ({ rect } = {}) => { engine(); driver.place?.(spot(rect)); },
    "whatsapp.unlink": async () => {
      engine();
      if (s.sending()) throw Object.assign(Error("Wait until the current message has been sent."), { code: "BUSY" });
      if (!(await ui.confirm({ message: "Remove the WhatsApp link from this computer?", detail: "Your saved messages stay. Scheduled messages cannot be sent until you scan the QR code again. Also remove this device in WhatsApp on your phone, under Linked devices.", action: "Remove link" }))) return;
      await driver.unlink();
      audit.write({ app: "whatsapp", action: "Remove WhatsApp link", result: "success" });
    },
    "whatsapp.groups": async ({ add, remove } = {}) => {
      const e = engine();
      if (remove) return e.setGroups(e.data.groups.filter((g) => g !== remove), true);
      if (add) return e.setGroups(names(add));
      if (e.sending()) throw Object.assign(Error("Wait until the current message has been sent."), { code: "BUSY" });
      const found = await driver.groups();
      if (s !== e) return;
      e.setGroups(found);
      return found.length;
    },
    "whatsapp.save": (m) => engine().put({ id: m.id ? id(m.id) : undefined, name: V.str(m.name || "", "Name", { max: 100 }), text: V.str(m.text || "", "Message", { max: 4000 }), groups: names(m.groups), people: V.arr(m.people || [], "people", 1000).map((p) => ({ name: V.str(p.name, "Name", { max: 150, allowEmpty: false }), phone: V.str(p.phone, "Number", { max: 16, allowEmpty: false }), fields: Object.fromEntries(Object.entries(p.fields || {}).slice(0, 30).map(([k, v]) => [V.str(k, "Column", { max: 300 }), V.str(v, "Value", { max: 300 })])) })), time: V.str(m.time || "", "Time", { max: 5 }), date: V.str(m.date || "", "Date", { max: 10 }), days: V.arr(m.days || [], "days", 7), on: m.on !== false }),
    "whatsapp.people": async () => {
      const [f] = await ui.pick({ title: "Choose a list of people", kind: "list", name: "Excel or CSV lists", extensions: ["xlsx", "xls", "csv"] });
      return f ? { ...readPeople(read(V.absPath(f, "list"))), file: path.basename(f) } : null;
    },
    "whatsapp.toggle": ({ id: x, on }) => { engine().toggle(id(x), on === true); },
    "whatsapp.remove": async ({ id: x }) => { const m = engine().get(id(x)); if (await ui.confirm({ message: "Delete â€œ" + m.name + "â€?", detail: m.on ? "Its daily sending stops." : "The history stays.", action: "Delete" })) s.remove(m.id); },
    "whatsapp.send": async ({ id: x, retry }) => {
      const e = engine();
      if (retry) { const r = e.start("", { retry: id(retry) }); watch(); return r; }
      const m = e.get(id(x));
      const to = m.people?.length ? m.people.map((p) => p.name) : m.groups,
        kind = m.people?.length ? (to.length === 1 ? " person" : " people") : to.length === 1 ? " group" : " groups";
      if (await ui.confirm({ message: "Send â€œ" + m.name + "â€ to " + to.length + kind + " now?", detail: to.slice(0, 12).join("\n") + (to.length > 12 ? "\nand " + (to.length - 12) + " more" : ""), action: "Send now" })) { const r = e.start(m.id); watch(); return r; }
    },
    "whatsapp.stop": () => { engine().stop(); },
    "whatsapp.settings": ({ late, awake, startup }) => { if (startup !== undefined) ui.startup?.(startup === true); engine().settings({ late, awake }); },
  };
  return { ops: Object.fromEntries(Object.entries(ops).map(([k, f]) => [k, ["whatsapp", f]])), listen: () => { engine(); }, close, busy: () => !!s?.sending(), planned: () => !!s?.active() };
}
module.exports = { createWhatsApp };
