"use strict";
// WhatsApp Scheduler in the real application (parts 7 and 8) against a simulated page. No connection to WhatsApp is made.
const assert = require("node:assert/strict"), { BrowserWindow, webContents } = require("electron");
module.exports = async (h, part) => {
  const { js, until, press, click, type, has, shot, fits, theme, app_, sel, check, n, picks, answers, delay } = h;
  // WhatsApp Web is a view inside the application window, not a window of its own.
  const page = () => { const c = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().startsWith(new URL(process.env.LOTLENS_TEST_WA).origin)); return c && { webContents: c }; }, wa = (c) => page().webContents.executeJavaScript(c);
  const state = () => js('window.workspace.call("whatsapp.state").then(r=>r.data)'), choose = async (...l) => { for (const g of l) await js(`[...document.querySelectorAll(".wa-pick label")].find(x=>x.textContent===${JSON.stringify(g)}).click()`); };
  const idle = async () => { await until('window.workspace.call("whatsapp.state").then(r=>!r.data.sending)', "sending finished", 90000); return (await state()).runs[0]; };
  if (part === "7") {
  await check("WhatsApp: the notice comes first", async () => { await app_("whatsapp"); await has("Before you start"); await shot("80-wa-notice"); assert.equal(await js('[...document.querySelectorAll("button")].find(b=>b.innerText==="Continue").disabled'), true); await click(".wa-notice input"); await press("Continue"); await has("No messages yet"); await shot("81-wa-empty"); });
  await check("WhatsApp: link by QR code in a locked panel inside the application", async () => {
    await press("Open WhatsApp"); await has("Scan the QR code to link WhatsApp"); await has("Hide WhatsApp"); assert.ok(page()); assert.equal(BrowserWindow.getAllWindows().length, 1, "no window of its own"); await until(sel(".wa-live-view")); assert.doesNotMatch(await wa("navigator.userAgent"), /Electron|lens/i); assert.equal(await wa("typeof require+typeof window.workspace"), "undefinedundefined");
    await wa("window.open('https://example.test/');location.href='https://example.test/';0"); await delay(300); assert.ok(page()); await wa("window.link()"); await has("WhatsApp is linked"); await press("Hide", ".wa-live"); await until("!" + sel(".wa-live")); assert.ok(page(), "the page stays for planned messages"); assert.equal((await state()).view, false);
  });
  await check("WhatsApp: read groups, write a message, set a daily time", async () => {
    await press("New message", ".w-actions"); await press("Get groups from WhatsApp"); await until('document.querySelectorAll(".wa-pick label").length>=48', "all groups in a list that shows nine at a time"); assert.ok(!(await state()).groups.includes("Asha Test"), "people are not listed");
    await type("dialog[open] textarea", "Good morning team 🙏\nToday is {day}.\n\nPlease mark your attendance before 10 AM."); await type("dialog[open] .w-field input", "Attendance reminder"); await choose("WILP Batch 19", "Lot 21 – Pune 🎓", "Plant  Coordinators"); await has("3 chosen"); await shot("82-wa-editor"); await press("Save and turn on"); await until("!" + sel("dialog[open]")); await has("9:00 AM"); const m = (await state()).messages[0]; assert.equal(m.days.length, 7); assert.ok(m.next > Date.now());
  });
  await check("WhatsApp: send now to the exact groups, line breaks kept", async () => { await press("Send now"); await until(sel(".wa-live"), "sending shows WhatsApp"); const r = await idle(); assert.match(answers.at(-1), /to 3 groups now/); assert.deepEqual(r.groups.map((g) => g.state), ["sent", "sent", "sent"], JSON.stringify(r.groups)); const log = await wa("window.log"); assert.deepEqual(log.map((x) => x[0]), ["WILP Batch 19", "Lot 21 – Pune 🎓", "Plant  Coordinators"]); assert.equal(log[0][1], r.text); assert.match(r.text, /Today is \w+day\.\n\nPlease/); });
  await check("WhatsApp: unclear cases never reach a wrong chat and are never called sent", async () => {
    const names = ["Same Name", "Only Admins", "Draft Group", "Asha Test", "No Such Group", "Company Group 4", "Wrong Turn", "Slow Group", "Lost Group"]; await wa("window.log.length=0");
    const r = await js(`(async()=>{const c=(o,a)=>window.workspace.call("whatsapp."+o,a);const s=await c("save",{name:"Traps",text:"Good morning",groups:${JSON.stringify(names)}});return c("send",{id:s.data})})()`); assert.ok(r.ok, r.error); const g = Object.fromEntries((await idle()).groups.map((x) => [x.name, x]));
    for (const n of ["Same Name", "Only Admins", "Draft Group", "Asha Test", "No Such Group", "Company Group 4", "Wrong Turn"]) assert.equal(g[n].state, "failed", n + ": " + JSON.stringify(g[n]));
    assert.match(g["Same Name"].note, /More than one/); assert.match(g["Only Admins"].note, /admins/); assert.match(g["Draft Group"].note, /unsent/); assert.match(g["Asha Test"].note, /person/); assert.match(g["No Such Group"].note, /matching/); assert.match(g["No Such Group"].note, /refresh groups/i); console.log(JSON.stringify(g)); assert.deepEqual((await wa("window.log")).map((x) => x[0]).filter((n) => !["Slow Group", "Lost Group"].includes(n)), []);
    // Slow Group is not the last of the run: it goes on once WhatsApp holds the message, before the tick. The last one waits.
    assert.equal(g["Slow Group"].state, "sent"); assert.match(g["Slow Group"].note, /Handed to WhatsApp/); assert.equal(g["Lost Group"].state, "unsure"); await press("History", ".w-tabs"); await has("Please check"); await shot("84-wa-history");
  });
  await check("WhatsApp: find a group when the saved name differs only by letter case", async () => {
    await wa("window.log.length=0");
    const r = await js(`(async()=>{const c=(o,a)=>window.workspace.call("whatsapp."+o,a);const s=await c("save",{name:"Case check",text:"Good morning",groups:["zx"]});return c("send",{id:s.data})})()`);
    assert.ok(r.ok, r.error); const run = await idle(); assert.equal(run.groups[0].state, "sent"); assert.deepEqual((await wa("window.log")).map((x) => x[0]), ["Zx"]);
  });
  await check("WhatsApp: send to 40 groups in sequence", async () => {
    const groups = Array.from({ length: 40 }, (_, i) => "Company Group " + String(i + 1).padStart(2, "0"));
    await wa("window.log.length=0");
    const r = await js(`(async()=>{const c=(o,a)=>window.workspace.call("whatsapp."+o,a);const s=await c("save",{name:"Forty-group test",text:"Synthetic test only",groups:${JSON.stringify(groups)}});return c("send",{id:s.data})})()`);
    assert.ok(r.ok, r.error); const run = await idle();
    assert.equal(run.groups.length, 40);
    assert.ok(run.groups.every((g) => g.state === "sent"), JSON.stringify(run.groups.filter((g) => g.state !== "sent")));
    assert.deepEqual((await wa("window.log")).map((x) => x[0]), groups);
  });
  return;
  }
  await app_("whatsapp"); await js(`(async()=>{const c=(o,a)=>window.workspace.call("whatsapp."+o,a);await c("agree");await c("open");await c("save",{name:"Attendance reminder",text:"Good morning team. Please mark your attendance before 10 AM.",groups:["WILP Batch 19","Plant Coordinators"],time:"09:00",days:[1,2,3,4,5,6]});await c("save",{name:"Traps",text:"Draft",groups:[]})})()`);
  while (!page() || !(await wa("typeof window.link==='function'&&!!document.querySelector('canvas')").catch(() => 0))) await delay(100); await wa("window.link()"); await has("WhatsApp is linked");
  await check("WhatsApp: the alarm sends by itself at its time", async () => {
    await wa("window.log.length=0"); const t = new Date(Date.now() + 60000), hm = String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"); await js(`window.workspace.call("whatsapp.save",{name:"Evening report",text:"Please send today's report.",groups:["Company Group 40","Company Group 07"],time:"${hm}",days:[0,1,2,3,4,5,6]})`);
    await press("Messages", ".w-tabs"); await has("Evening report"); await until('window.workspace.call("whatsapp.state").then(r=>r.data.runs[0].name==="Evening report")', "alarm", 75000); const r = await idle(); assert.equal(r.kind, "planned"); assert.ok(Math.abs(r.at - r.planned) < 8000, "delay " + (r.at - r.planned)); assert.deepEqual((await wa("window.log")).map((x) => x[0]), ["Company Group 40", "Company Group 07"]); await delay(6000); assert.equal((await wa("window.log")).length, 2); await shot("83-wa-messages");
  });
  await check("WhatsApp: draft, edit, switch off, delete", async () => {
    await press("Messages", ".w-tabs"); await press("New message", ".w-actions"); await type("dialog[open] textarea", "Holiday notice"); await press("Save as draft"); await until("!" + sel("dialog[open]")); await has("Draft"); await press("Edit Holiday notice"); await type("dialog[open] textarea", "Holiday notice for Friday"); await press("Close"); await has("Your changes are not saved."); await press("Keep editing"); await press("Save as draft"); await until("!" + sel("dialog[open]")); assert.ok((await state()).messages.some((m) => m.text.endsWith("Friday") && !m.time));
    await click('[aria-label="Schedule for Evening report"]'); await until('window.workspace.call("whatsapp.state").then(r=>!r.data.messages.find(m=>m.name==="Evening report").on)'); await press("Delete Traps"); await until('window.workspace.call("whatsapp.state").then(r=>!r.data.messages.some(m=>m.name==="Traps"))');
  });
  await check("WhatsApp: bulk message to people from Excel, each with their own name", async () => {
    const X = require("xlsx"), f = n("WILP USER 10", "Contacts.xlsx"), b = X.utils.book_new(); X.utils.book_append_sheet(b, X.utils.aoa_to_sheet([["Student Name", "Mobile", "Company"], ["Arjun Test", 9800000001, "Test Motors"], ["Kavita Test", "+91 98000 00002", "Test Motors"], ["Rohan Test", "12", "Test Motors"], ["Arjun Again", "09800000001", "Test Motors"], ["Meera Test", "9800000000", "Test Steel"]])); require("node:fs").writeFileSync(f, X.write(b, { type: "buffer", bookType: "xlsx" }));
    await press("New message", ".w-actions"); await press("People from Excel"); picks.push([f]); await press("Choose an Excel list"); await has("3 in the list"); await has("2 rows left out"); await type("dialog[open] textarea", "Dear {Student Name},\nyour letter from {company} is ready."); await has("Dear Arjun Test,"); await type("dialog[open] .w-field input", "Letters ready"); await shot("88-wa-bulk"); await press("Save and send now"); await until("!" + sel("dialog[open]")); await has("3 people:"); assert.match(answers.at(-1), /to 3 people now/); await until('window.workspace.call("whatsapp.state").then(r=>r.data.runs[0].name==="Letters ready")'); const r = await idle(); assert.deepEqual(r.groups.map((g) => g.state), ["sent", "sent", "failed"], JSON.stringify(r.groups)); assert.match(r.groups[2].note, /not on WhatsApp/);
    assert.deepEqual((await wa("window.log")).slice(-2), [["+919800000001", "Dear Arjun Test,\nyour letter from Test Motors is ready."], ["+919800000002", "Dear Kavita Test,\nyour letter from Test Motors is ready."]]); require("node:fs").unlinkSync(f);
  });
  await check("WhatsApp: both themes, narrow window, contrast", async () => {
    for (const t of ["Dark", "Light"]) { await theme(t); for (const s of ["Messages", "History", "Options"]) { await press(s, ".w-tabs"); await delay(400); assert.deepEqual(await h.weak(), [], t + " " + s); await fits(s); await shot("85-wa-" + t.toLowerCase() + "-" + s.toLowerCase()); } await press("New message", ".w-actions"); await delay(300); assert.deepEqual(await h.weak(), [], t + " editor"); await shot("86-wa-editor-" + t.toLowerCase()); await press("Close"); }
    const w = BrowserWindow.fromWebContents(h.wc); w.setContentSize(820, 700); await delay(400); await press("Messages", ".w-tabs"); await fits("narrow"); await shot("87-wa-narrow"); w.setContentSize(1440, 900);
  });
  await check("WhatsApp: closing keeps the schedule running in the notification area, and exit really ends", async () => {
    const { app, dialog } = require("electron"), w = BrowserWindow.fromWebContents(h.wc); let pick = 1, asked = 0, ended = 0; dialog.showMessageBoxSync = () => (asked++, pick); process.env.ELV_E2E_TRAY = "1";
    w.close(); await delay(300); assert.equal(w.isDestroyed(), false); assert.equal(w.isVisible(), false); assert.equal(asked, 1); assert.ok((await state()).messages.some((m) => m.next)); app.emit("second-instance"); await delay(200); assert.equal(w.isVisible(), true);
    pick = 0; w.close(); await delay(200); assert.equal(w.isVisible(), true); app.on("will-quit", (e) => (ended++, e.preventDefault())); app.quit(); for (let i = 0; i < 50 && !ended; i++) await delay(100); assert.ok(ended, "the application ended"); assert.equal(asked, 2); assert.equal(BrowserWindow.getAllWindows().length, 0);
  });
};
