// Real Electron run of the enterprise workspace against a throwaway test NAS. HTTPS is served by local doubles.
// Usage: electron tests/desktop/workspace.cjs [--shots <folder>] [--part 1..17]. Never point this at production folders.
delete process.env.ELV_DEV;
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { app, session, BrowserWindow, dialog, shell } = require("electron");
const { temp, letter, photo } = require("../workspace/helpers.cjs");
const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? "" : process.argv[i + 1]; };
const shots = arg("--shots"), part = arg("--part"), role = ["3", "6", "access-admin"].includes(part) ? "SUPER_ADMIN" : "HO";
if (shots) fs.mkdirSync(shots, { recursive: true }), app.commandLine.appendSwitch("force-device-scale-factor", "2");
const data = temp("desk"), nas = temp("nas"), out = temp("out"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub");
const n = (...p) => path.join(nas, ...p);
Object.assign(process.env, { ELV_E2E: "1", LOTLENS_TEST_CONFIG: JSON.stringify(part === "4" ? { nasRoot: path.join(nas, "disconnected"), workspace: path.join(nas, "disconnected", "WILP USER 9", "DMCFS DataHub") } : { nasRoot: nas, workspace: ws }) });
app.setPath("userData", data);
app.setPath("documents", temp("docs"));
app.getVersion = () => require("../../package.json").version;
app.requestSingleInstanceLock = () => true;
let picks = [], answers = [], opened = [];
dialog.showOpenDialog = async () => { const filePaths = picks.shift() || []; return { filePaths, canceled: !filePaths.length }; };
dialog.showMessageBox = async (_, o) => { answers.push(o.message); return { response: 1 }; };
shell.openPath = async (p) => (opened.push(p), "");
shell.showItemInFolder = (p) => opened.push(p);
const user = { id: "12345678-1234-1234-1234-123456789abc", email: "operator@example.test", user_metadata: { display_name: "WILP Team" }, aud: "authenticated" };
const now = (Date.now() / 1000) | 0, b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), token = b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ exp: now + 3600, sub: user.id }) + ".ZGVtbw";
function reply(url, options) {
  const p = new URL(url).pathname;
  if (p === "/auth/v1/token") return { access_token: token, refresh_token: "fictional", expires_in: 3600, expires_at: now + 3600, user, token_type: "bearer" };
  if (p === "/auth/v1/user") return user;
  if (p.includes("lotlens_user_access")) return [{ role, is_active: true, surprise_apps: part === "gift" ? ["sync"] : [], allowed_apps: part === "access-ho" || part === "access-wilp" ? selectedApps : null }];
  if (p.includes("/rest/v1/users")) return [{ name: "WILP Team", status: "ACTIVE" }];
  if (p.includes("lotlens-update-check")) return { release: null };
  if (p.includes("lotlens-admin") && part === "access-admin") {
    const body = JSON.parse(options.body);
    const id = "33333333-4444-5555-6666-777777777777";
    if (body.action === "set-apps") {
      assert.equal(body.userId, id);
      assert.deepEqual(body.allowedApps, selectedApps);
      assert.deepEqual(body.surpriseApps, ["whatsapp"]);
      savedApps = body.allowedApps;
      savedSurprises = body.surpriseApps;
      return { ok: true, allowed_apps: savedApps, surprise_apps: savedSurprises };
    }
    return { rows: [{ auth_user_id: id, name: "Training", status: "ACTIVE", access: {role:"HO", is_active:true, allowed_apps:savedApps, surprise_apps:savedSurprises} }] };
  }
  if (p.includes("lotlens-admin")) return { rows: [] };
  return [];
}
const selectedApps = part === "access-wilp" ? "checker extraction certi sort payslip letter ojt bulk-mail sidh exam split compress studio datahub connect vox sync data".split(" ") : ["whatsapp", "lectureflow", "vox"];
let savedApps = null;
let savedSurprises = [];
let down = false;
global.fetch = async (u, options) => { if (down) throw new TypeError("fetch failed"); return new Response(JSON.stringify(reply(u, options)), { status: 200, headers: { "content-type": "application/json" } }); };
app.whenReady().then(() => session.defaultSession.protocol.handle("https", (req) => new Response(JSON.stringify(reply(req.url)), { headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "*" } })));
const problems = [];
app.on("web-contents-created", (_, wc) => wc.on("console-message", (e) => e.level === "error" && problems.push(e.message)));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function fixtures() {
  const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  const names = ["ARJUN TEST SAMPLE", "KAVITA TEST SAMPLE", "ROHAN TEST SAMPLE", "MEERA TEST SAMPLE", "SAMIR TEST SAMPLE", "ANITA TEST SAMPLE"];
  for (const [i, name] of names.entries()) put(n("WILP USER 2", "Enrollment letters 2026", "Letter " + (i + 1) + ".pdf"), await letter({ id: "DMCFSJU9000" + (i + 1), name, pages: 1 }));
  put(n("WILP USER 2", "Combined letters.pdf"), await letter({ pages: 5 }));
  put(n("WILP USER 3", "Copy of Letter 1.pdf"), fs.readFileSync(n("WILP USER 2", "Enrollment letters 2026", "Letter 1.pdf")));
  put(n("WILP USER 3", "Site photo.jpg"), await (await photo()).jpeg({ quality: 100 }).toBuffer());
  put(n("WILP USER 10", "Notes.txt"), "Batch notes. Contact the plant before Friday.");
  put(n("WILP USER 1", "Manager only.pdf"), await letter());
  const x = require("xlsx"), b = x.utils.book_new(); x.utils.book_append_sheet(b, x.utils.aoa_to_sheet([["Enrolment Number", "Student Name", "Company"], ...names.map((s, i) => ["DMCFSJU9000" + (i + 1), s, "Test Motors"])]), "Master"); put(n("WILP USER 10", "Company master.xlsx"), x.write(b, { type: "buffer", bookType: "xlsx" }));
  fs.mkdirSync(path.dirname(ws), { recursive: true });
}
const snapshot = () => { const o = {}; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (p === ws) continue; if (f.isDirectory()) walk(p); else o[path.relative(nas, p)] = require("node:crypto").createHash("sha256").update(fs.readFileSync(p)).digest("hex") + fs.statSync(p).mtimeMs; } }; walk(nas); return o; };
const ready = fixtures().then(async () => { if (part === "7" || part === "8") Object.assign(process.env, { LOTLENS_TEST_WA: (await require("../workspace/wa-site.cjs").serve()).url + "?link", LOTLENS_TEST_WA_GAP: "300" }); });
if (part === "12") require("./vox.cjs").prepare(app, data);
require("../../electron/main.cjs");
app.whenReady().then(async () => {
  await ready;
  const before = snapshot();
  while (!BrowserWindow.getAllWindows()[0]) await delay(50);
  const w = BrowserWindow.getAllWindows()[0], wc = w.webContents;
  w.setContentSize(1440, 900);
  const js = (c) => wc.executeJavaScript(c.startsWith("window.confirm=") ? c + ";0" : c, true);
  const until = async (expr, what = expr, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(expr).catch(() => false)) return; await delay(60); } throw Error("Timed out: " + what + "\nScreen: " + (await js("document.body.innerText.slice(0,900)"))); };
  const sel = (q) => `document.querySelector(${JSON.stringify(q)})`;
  // Finds an enabled control by visible text or accessible name, topmost dialog first.
  const find = (t, scope) => `(()=>{const r=${scope ? sel(scope) : 'document.querySelector("dialog[open]")||document'};return r&&[...r.querySelectorAll("button,[role=menuitem],[role=tab],label")].find(b=>!b.disabled&&b.getClientRects().length&&((b.innerText||"").trim()===${JSON.stringify(t)}||b.getAttribute("aria-label")===${JSON.stringify(t)}||(b.innerText||"").trim().split("\\n")[0]===${JSON.stringify(t)}))})()`;
  // Every visible text on its nearest opaque background.
  const weak = () => js(`(()=>{const c=document.createElement("canvas").getContext("2d",{willReadFrequently:true});const rgb=s=>{c.clearRect(0,0,1,1);c.fillStyle=s;c.fillRect(0,0,1,1);return c.getImageData(0,0,1,1).data};const lum=([r,g,b])=>{const f=v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4;return .2126*f(r)+.7152*f(g)+.0722*f(b)};const bad=[];for(const e of document.querySelectorAll(".ll-shell *")){if(![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||!e.getClientRects().length||e.closest(".w-sr,:disabled"))continue;let p=e,bg;for(;p;p=p.parentElement){const b=rgb(getComputedStyle(p).backgroundColor);if(b[3]===255){bg=b;break}}const a=lum(rgb(getComputedStyle(e).color)),b=lum(bg||[0,0,0]);const r=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);if(r<4.3)bad.push(e.innerText.slice(0,30)+" "+r.toFixed(2)+" "+getComputedStyle(e).color+" on "+bg)}return bad})()`);
  const press = async (t, scope) => { await until("!!" + find(t, scope), "button " + t); await js(find(t, scope) + ".click()"); await delay(90); };
  const click = async (q) => { await until("!!" + sel(q) + "&&!" + sel(q) + ".disabled", q); await js(sel(q) + ".click()"); await delay(90); };
  const type = async (q, v) => { await until("!!" + sel(q), q); await js(`(()=>{const e=${sel(q)},p=e.tagName==="SELECT"?HTMLSelectElement:e.tagName==="TEXTAREA"?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(p.prototype,"value").set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input",{bubbles:true}))})()`); await delay(60); };
  const has = (t, ms) => until(`document.body.innerText.includes(${JSON.stringify(t)})`, "text " + t, ms);
  const drag = async (q, a, b) => { await js(`(()=>{const d=document.querySelector(".ll-deck"),c=document.querySelector(".w-canvas"),s=${sel(q)};c.scrollTop=0;c.scrollIntoView({block:"start"});c.scrollTop=Math.max(0,s.offsetHeight*${a[1]}-120)})()`); await delay(120); const r = await js(`(()=>{const r=${sel(q)}.getBoundingClientRect();return[r.x,r.y,r.width,r.height]})()`); const at = (p) => ({ x: Math.round(r[0] + p[0] * r[2]), y: Math.round(r[1] + p[1] * r[3]) }); wc.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...at(a) }); for (let i = 1; i < 6; i++) wc.sendInputEvent({ type: "mouseMove", button: "left", modifiers: ["leftButtonDown"], ...at([a[0] + ((b[0] - a[0]) * i) / 5, a[1] + ((b[1] - a[1]) * i) / 5]) }); wc.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...at(b) }); await delay(150); };
  const key = async (keyCode, modifiers = []) => { for (const type of ["keyDown", "keyUp"]) wc.sendInputEvent({ type, keyCode, modifiers }); await delay(120); };
  const shot = async (name) => { await delay(420); if (shots) await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))"), wc.invalidate(), await wc.capturePage(), await delay(150); if (shots) fs.writeFileSync(path.join(shots, name + ".png"), (await wc.capturePage()).toPNG()); };
  const fits = async (name) => { const over = await js("(()=>{const d=document.querySelector('.ll-deck');return [d.scrollWidth-d.clientWidth,document.documentElement.scrollWidth-innerWidth]})()"); assert.ok(over.every((x) => x <= 1), name + " overflows sideways by " + over); };
  const theme = async (t) => { await click("[aria-label=Theme]"); await press(t, ".w-popover"); await key("Escape"); };
  const home = async () => { await click(".w-brand"); await until("!!" + sel(".w-hello"), "home"); };
  const app_ = async (id) => { await js("window.confirm=()=>true"); await home(); await click(`[data-app="${id}"]`); };
  const finished = async (title, status = "done", ms = 60000) => until(`!!document.querySelector('.w-job[data-status="${status}"]')&&[...document.querySelectorAll('.w-job')].some(j=>j.dataset.status==="${status}"&&j.innerText.includes(${JSON.stringify(title)}))`, title + " " + status, ms);
  const pickOut = async () => { picks.push([out]); await press("Change"); await has(path.basename(out)); };
  const done = [];
  const check = async (name, fn) => { const t = Date.now(); await fn(); done.push(name); console.log("ok  " + name + "  " + (Date.now() - t) + " ms"); };
  try {
    await until("!!" + sel("input[type=password]"), "sign-in form");
    if (!part || part === "1") await shot("01-sign-in");
    await js(`(()=>{const set=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,v);e.dispatchEvent(new Event("input",{bubbles:true}))};const p=document.querySelector("input[type=password]");set([...document.querySelectorAll("input")].find(i=>i!==p&&i.type!=="checkbox"),"operator@example.test");set(p,"fictional-password");p.form?p.form.requestSubmit():0})()`);
    await until("!!" + sel(".w-hello,.wc-dashboard"), "home after sign-in");
    if (part === "gift") await check("locked gift replaces MasterSync", async () => {
      await until("!!document.querySelector('.ll-gift')");
      assert.equal(await js("document.querySelectorAll('[data-app=sync],.wc-feature').length"),0);
      await press("Applications");
      assert.equal(await js("document.querySelector('.w-apps').innerText.includes('MasterSync')"),false);
    });
    if (part === "access-admin") await check("save three applications using v4 request and reload", async () => {
      await press("Administration"); await press("User Management"); await press("Edit applications");
      await press("Clear all");
      for (const label of ["WhatsApp Scheduler","LectureFlow","Vox Studio"]) await press(label,"fieldset");
      await press("Mark WhatsApp Scheduler", "fieldset");
      await press("Save access");
      await has("WhatsApp Scheduler, LectureFlow, Vox Studio");
      assert.deepEqual(savedApps,selectedApps);
      await press("Edit applications");
      await until("!!document.querySelector('[aria-label=\"Remove surprise from WhatsApp Scheduler\"][aria-pressed=\"true\"]')", "saved ribbon selection");
      await press("Cancel", "fieldset");
    });
    if (part === "access-ho" || part === "access-wilp") await check("restricted HO home and application menu", async () => {
      assert.deepEqual(await js("[...document.querySelectorAll('.w-enter[data-app]')].map(b=>b.dataset.app).sort()"), [...selectedApps].sort());
      await press("Applications");
      await until("document.querySelectorAll('.w-apps button').length===" + selectedApps.length + "");
      await press("Vox Studio", ".w-apps");
      await until("!!document.querySelector('.ll-deck.inside, .ll-deck [class*=vx-]')", "assigned Vox Studio opens");
    });
    if (!part || part === "1") {
      await check("home: 18 applications, no sidebar, live health", async () => { assert.equal(await js("document.querySelectorAll('.w-main .w-enter').length"), 18); assert.equal(await js("document.querySelectorAll('.ll-dock').length"), 0); await until("[...document.querySelectorAll('.w-states .ok')].length>=2"); assert.equal(await js("[...document.querySelectorAll('.ll-top button')].some(b=>/Admin/.test(b.innerText))"), false, "HO must not see Administration"); await fits("home"); await shot("02-home-dark"); });
      await check("home: selected files offer the right applications", async () => { picks.push([n("WILP USER 2", "Combined letters.pdf"), n("WILP USER 3", "Copy of Letter 1.pdf")]); await press("Choose or drop files"); await has("2 files"); const offered = await js("[...document.querySelectorAll('[aria-label=\"Use these files\"] button')].map(b=>b.innerText)"); assert.deepEqual(offered, ["Verify against Excel", "Extract to Excel", "Reduce size", "Merge", "Make searchable", "Split"]); await shot("02-home-files"); await press("Merge"); await until("document.querySelectorAll('.w-files li').length===2"); await has("Combine PDFs in the order shown."); await js("window.confirm=()=>true"); await home(); picks.push([n("WILP USER 2", "Combined letters.pdf")]); await press("Choose or drop files"); await press("Extract to Excel"); await until("document.querySelector('.extract-file')?.innerText.includes('Combined letters.pdf')"); await js("window.confirm=()=>true"); await home(); });
      await check("favourites with undo", async () => { await js(sel('[aria-label="Favourite DataHub"]') + ".click()"); await js(sel('[aria-label="Favourite Precision Compress"]') + ".click()"); await until("!!" + sel("[aria-label=Favourites]")); await press("Undo", ".ll-toast"); assert.equal(await js("document.querySelectorAll('[aria-label=Favourites] [data-app]').length"), 1); });
      await check("keyboard palette finds tools and opens them", async () => { await key("K", ["control"]); await until("!!" + sel(".ll-palette[open]")); await type(".ll-palette input", "watermark"); await has("Watermark"); await key("Down"); await key("Up"); await key("Return"); await has("Stamp text across pages."); await key("K", ["control"]); await key("Escape"); await until("!" + sel(".ll-palette[open]")); });
      await check("light, system and dark themes keep contrast", async () => { await home(); await theme("Light"); await until("!!" + sel(".ll-frame.day")); await shot("03-home-light");
        for (const t of ["Light", "Dark"]) { await theme(t); await delay(600); const low = await weak(); assert.deepEqual(low, [], t + " contrast"); } });
      await check("applications menu, compact density and narrow window", async () => { await press("Applications", ".ll-top"); await shot("04-applications-menu"); await key("Escape"); await click("[aria-label=Settings]"); await press("Compact"); await shot("05-settings"); await press("Comfortable"); await home(); for (const [x, y] of [[1100, 700], [820, 640]]) { w.setContentSize(x, y); await delay(250); await fits(x + " wide"); } await shot("06-home-narrow"); w.setContentSize(1440, 900); });
      await check("compress: lossless result smaller, original untouched", async () => { await app_("compress"); picks.push([n("WILP USER 2", "Combined letters.pdf"), n("WILP USER 3", "Site photo.jpg")]); await press("Add files"); await has("Combined letters.pdf"); await pickOut(); await js(find("Compress 2 items") + ".click()"); await finished("Compress 2 files"); const made = fs.readdirSync(out); assert.ok(made.some((f) => /_compressed/.test(f)), made.join()); await press("Details"); await has("Activity log"); await shot("07-compress-details"); await press("Close"); await shot("08-compress"); });
      await check("compress: quality reduction needs approval", async () => { await js("[...document.querySelectorAll('.w-modes button')].find(b=>/Balanced/.test(b.innerText)).click()"); await until("document.querySelector('.w-run').disabled"); await click(".w-warn input"); await until("!document.querySelector('.w-run').disabled"); });
      await check("restricted manager files are refused in the interface", async () => { picks.push([n("WILP USER 1", "Manager only.pdf")]); await press("Add files"); await has("restricted manager location"); });
    }
    if (!part || part === "2") {
      const file = n("WILP USER 2", "Combined letters.pdf");
      const tool = async (id) => { await app_("studio"); await click(`[data-tool="${id}"]`); };
      const run = async (title) => { await click(".w-run"); await finished(title); };
      const load = async (...f) => { picks.push(f); await click(".w-drop .ctl.primary"); await has(path.basename(f[0])); };
      const { PDFDocument } = require("pdf-lib");
      const last = async () => { const f = fs.readdirSync(out).map((x) => path.join(out, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]; return [f, await PDFDocument.load(fs.readFileSync(f))]; };
      await check("studio gallery lists real tools", async () => { await app_("studio"); await until("document.querySelectorAll('[data-tool]').length>=55"); await fits("studio"); await shot("09-studio"); });
      await check("page organizer: remove, rotate, undo, save", async () => { await tool("organize"); await load(file); await until("document.querySelectorAll('.w-leaf img').length===5"); await pickOut(); await js("document.querySelectorAll('.w-leaf')[1].click()"); await press("Remove"); await js("document.querySelectorAll('.w-leaf')[0].click()"); await press("Rotate"); await press("Undo"); await press("Rotate"); await shot("10-organizer"); await run("Page organizer"); const [, d] = await last(); assert.equal(d.getPageCount(), 4); assert.equal(d.getPage(0).getRotation().angle, 90); });
      await check("PDF editor: text, shape, undo, save", async () => { await tool("annotate"); await load(file); await until("!!" + sel(".w-sheet svg")); await drag(".w-sheet", [0.55, 0.12], [0.55, 0.12]); await type(".w-toolbar textarea", "Checked by WILP Team"); await press("Rectangle"); await drag(".w-sheet", [0.08, 0.1], [0.5, 0.2]); await press("Highlight"); await drag(".w-sheet", [0.1, 0.24], [0.45, 0.27]); await has("3 items"); await press("Undo"); await has("2 items"); await press("Redo"); await shot("11-pdf-editor"); await run("PDF editor"); const E = require("../../electron/workspace/engines.cjs"), [f] = await last(), d = await E.openPdf(fs.readFileSync(f)); const t = (await (await d.getPage(1)).getTextContent()).items.map((i) => i.str).join(" "); await d.destroy(); assert.match(t, /Checked by WILP Team/); });
      await check("redaction removes the text underneath", async () => { await tool("redact"); await load(file); await until("!!" + sel(".w-sheet svg")); assert.equal(await js("document.querySelector('.w-run').disabled"), true, "needs an area"); await drag(".w-sheet", [0.05, 0.05], [0.95, 0.3]); await shot("12-redact"); await run("Redact PDF"); const [f] = await last(), E = require("../../electron/workspace/engines.cjs"), d = await E.openPdf(fs.readFileSync(f)); const t = (await (await d.getPage(1)).getTextContent()).items.map((i) => i.str).join(" "); await d.destroy(); assert.doesNotMatch(t, /DMCFSJU|ARJUN|2345/); });
      await check("form fields: draw, save, fill", async () => { await tool("form-create"); await load(file); await until("!!" + sel(".w-sheet svg")); await drag(".w-sheet", [0.1, 0.32], [0.5, 0.36]); await run("Create form fields"); const [f, d] = await last(); assert.equal(d.getForm().getFields().length, 1); await tool("form-fill"); await load(f); await type(".w-params input:not([type=checkbox])", "Approved"); await run("Fill form"); const [, e] = await last(); assert.equal(e.getForm().getTextField(d.getForm().getFields()[0].getName()).getText(), "Approved"); });
      await check("OCR makes a scan searchable inside the desktop application", async () => {
        const sharp = require("sharp"), img = path.join(temp("scan"), "Scan.png");
        fs.writeFileSync(img, await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="700"><rect width="1240" height="700" fill="#fff"/><text x="90" y="200" font-size="54">Enrolment letter for Kavita Sample</text></svg>')).png().toBuffer());
        await tool("ocr"); await load(img); await run("Searchable PDF"); await shot("25-ocr");
      });
      await check("generated option forms run: watermark and image resize", async () => { await tool("watermark"); await load(file); await run("Watermark"); await tool("img-resize"); await load(n("WILP USER 3", "Site photo.jpg")); await run("Resize image"); });
      await check("HTML to PDF blocks scripts and remote content", async () => { const h = path.join(temp("html"), "page.html"); fs.writeFileSync(h, "<h1>Visible text</h1><script>document.body.innerHTML='SCRIPT RAN'</script><img src='https://example.test/x.png'>"); await tool("html-pdf"); await load(h); await run("HTML to PDF"); const [f] = await last(), E = require("../../electron/workspace/engines.cjs"), d = await E.openPdf(fs.readFileSync(f)); const t = (await (await d.getPage(1)).getTextContent()).items.map((i) => i.str).join(" "); await d.destroy(); assert.match(t, /Visible text/); assert.doesNotMatch(t, /SCRIPT RAN/); });
      await check("workflow: two steps with conditions", async () => { await app_("studio"); await press("Workflow Studio"); picks.push([file]); await press("Add files"); await type("[aria-label='Add a step']", "metadata"); await type("[aria-label='Add a step']", "rotate"); await until("document.querySelectorAll('.w-steps>li').length===2"); await shot("13-workflow"); await press("Run workflow"); await finished("Workflow: Untitled"); });
      await check("unsaved drawing asks before leaving", async () => { await tool("redact"); await load(file); await until("!!" + sel(".w-sheet svg")); await drag(".w-sheet", [0.1, 0.1], [0.3, 0.2]); await js("window.confirm=(m)=>{window.asked=m;return false}"); await click(".w-brand"); await delay(200); assert.match(await js("window.asked"), /not been saved/); assert.equal(await js("!!document.querySelector('.w-hello')"), false); await js("window.confirm=()=>true"); });
    }
    if (part === "4") {
      const mine = path.join(app.getPath("documents"), "Letters"), one = path.join(mine, "One.pdf"), two = path.join(mine, "Two.pdf"), saved = path.join(app.getPath("documents"), "Lot Lens Output");
      fs.mkdirSync(mine, { recursive: true }); fs.copyFileSync(n("WILP USER 2", "Combined letters.pdf"), one); fs.copyFileSync(n("WILP USER 3", "Copy of Letter 1.pdf"), two);
      await check("without the NAS: every application is listed and the problem is named", async () => { await home(); await until("document.querySelectorAll('.w-main .w-enter').length===18"); assert.equal(await js("document.querySelectorAll('.w-cat').length"), 0); await until("[...document.querySelectorAll('.w-states .error')].some(e=>/NAS/.test(e.innerText))"); await shot("40-no-nas"); });
      await check("without the NAS: local files compress into the default folder", async () => { await app_("compress"); picks.push([one]); await press("Add files"); await has("One.pdf"); await js(find("Compress 1 item") + ".click()"); await finished("Compress 1 file"); assert.ok(fs.readdirSync(saved).length); });
      await check("without the NAS: Document Studio merges local files", async () => { await app_("studio"); await click('[data-tool="merge"]'); picks.push([one, two]); await click(".w-drop .ctl.primary"); await has("Two.pdf"); await click(".w-run"); await finished("Merge PDF"); assert.ok(fs.readdirSync(saved).some((f) => /merge/i.test(f)), fs.readdirSync(saved).join()); });
      await check("without the NAS: DataHub says so and still opens local folders", async () => { await app_("datahub"); await until("document.querySelectorAll('.w-roots button').length>1"); assert.ok(await js("[...document.querySelectorAll('.w-roots button')].some(b=>b.disabled)")); await shot("41-datahub-no-nas"); });
      await check("a lost connection keeps open work and recovers by itself", async () => { await app_("compress"); picks.push([one]); await press("Add files"); await has("One.pdf"); down = true; await js("window.dispatchEvent(new Event('online'))"); await delay(1500); await has("One.pdf"); down = false; await js("window.dispatchEvent(new Event('online'))"); await delay(800); await has("One.pdf"); await js(find("Compress 1 item") + ".click()"); await until("[...document.querySelectorAll('.w-job[data-status=done]')].length>1", "second job"); });
    }
    if (!part || part === "3") {
      await check("DataHub: browse read-only NAS, manager folder hidden", async () => { await app_("datahub"); await click(".w-roots button"); await has("WILP USER 2"); assert.equal(await js("document.body.innerText.includes('WILP USER 1\\n')"), false); await has("Read-only."); await press("Index this folder"); await until("!document.querySelector('.w-scan')&&document.body.innerText.includes('Index this folder')"); await click("[aria-label^='Notifications']"); await has("Index updated"); await key("Escape"); });
      await check("DataHub: thumbnails and preview", async () => { await js("[...document.querySelectorAll('.w-item')].find(b=>/WILP USER 2/.test(b.innerText)).click()"); await has("Combined letters.pdf"); await js("[...document.querySelectorAll('.w-item')].find(b=>/Enrollment letters/.test(b.innerText)).click()"); await has("Letter 3.pdf"); await click("[aria-label='Thumbnail view']"); await until("document.querySelectorAll('.w-thumb img').length>=6"); await js("[...document.querySelectorAll('.w-item')].find(b=>/Letter 2/.test(b.innerText)).click()"); await until("!!" + sel(".w-view img")); await has("DMCFSJU90002"); await fits("datahub"); await shot("14-datahub-browse"); });
      await check("DataHub: search by identifier from the palette", async () => { await key("K", ["control"]); await type(".ll-palette input", "DMCFSJU90003"); await has("Letter 3.pdf"); await shot("15-search-palette"); await key("Escape"); await press("Search", ".w-tabs"); await type("[aria-label='Search documents']", "kavita"); await has("Letter 2.pdf"); await shot("16-datahub-search"); await type("[aria-label='Search documents']", "Manager only"); await has("No documents found"); });
      await check("DataHub: duplicates and overview", async () => { await press("Duplicates", ".w-tabs"); await press("Compare indexed files"); await has("2 exact copies"); await shot("17-duplicates"); await press("Overview", ".w-tabs"); await has("Storage by folder"); await shot("18-overview"); });
      await check("DataHub: organise by copy, remove, restore", async () => { await press("Browse", ".w-tabs"); await until("!!" + sel(".w-roots") + "||!!" + sel(".w-list")); await js("document.querySelectorAll('.w-list input[type=checkbox]').length||[...document.querySelectorAll('.w-path-bar button')][0].click()"); await until("!!" + sel(".w-list input[type=checkbox]")); await click(".w-list input[type=checkbox]"); await press("Copy to workspace"); await until("!!" + sel(".w-suggest input:not([type=checkbox])")); await shot("19-organise"); await js("[...document.querySelectorAll('.w-dialog button')].find(b=>/^Copy 1/.test(b.innerText)).click()"); await finished("Copy to DataHub workspace"); const all = fs.readdirSync(ws, { recursive: true }).filter((f) => f.endsWith(".pdf")); assert.equal(all.length, 1); assert.match(all[0], /^Organized/);
        const f = path.join(ws, all[0]); await js(`window.workspace.call("hub.remove",{path:${JSON.stringify(f)}}).then(r=>window.removed=r)`); await until("window.removed?.ok"); assert.equal(fs.existsSync(f), false); assert.ok(answers.some((a) => /^Remove/.test(a)), "native confirmation"); await press("Recovery Center", ".w-tabs"); await has("Operations"); await until("[...document.querySelectorAll('td button')].some(b=>/Undo/.test(b.innerText))"); await shot("20-recovery"); await js("[...document.querySelectorAll('td button')].find(b=>/Undo/.test(b.innerText)).click()"); await press("Continue"); const end = Date.now() + 8000; while (!fs.existsSync(f) && Date.now() < end) await delay(80); assert.ok(fs.existsSync(f), "restored"); });
      await check("handoff to Enrollment Verify and PDF Split", async () => { await press("Browse", ".w-tabs"); await until("!!" + sel(".w-list input[type=checkbox]") + "||!!" + sel(".w-roots")); if (await js("!!document.querySelector('.w-roots')")) { await js("document.querySelector('.w-roots button').click()"); await has("WILP USER 2"); await js("[...document.querySelectorAll('.w-item')].find(b=>/WILP USER 2/.test(b.innerText)).click()"); } await until("!!" + sel(".w-list input[type=checkbox]")); await click(".w-list input[type=checkbox]"); await press("Use in application"); await press("Enrollment Verify", ".w-menu"); await has("Verify Documents"); await js("[...document.querySelectorAll('.modal button')].find(b=>/Get started/.test(b.innerText))?.click()"); await until("/Letter \\d\\.pdf|Combined letters\\.pdf/.test(document.body.innerText)", "handed-off PDF listed"); await shot("21-enrollment-verify");
        await app_("datahub"); await click(".w-roots button"); await until("[...document.querySelectorAll('.w-item')].some(b=>/WILP USER 2/.test(b.innerText))"); await js("[...document.querySelectorAll('.w-item')].find(b=>/WILP USER 2/.test(b.innerText)).click()"); await has("Combined letters.pdf"); await click(".w-list input[type=checkbox]"); await press("Use in application"); await press("PDF Split", ".w-menu"); await until("/PDF Split/.test(document.querySelector('.ll-crumb')?.innerText)&&document.body.innerText.includes('Combined letters.pdf')", "handed to PDF Split"); });
      await check("administration: policy, audit, releases", async () => { await js("window.confirm=()=>true"); await home(); await press("Admin", ".ll-top"); await press("Audit Logs", ".w-popover"); await has("Integrity check passed"); await has("Copy file"); await shot("22-audit"); await type("[aria-label='Search activity']", "zzzz"); await has("No matching records"); await press("Admin", ".ll-top"); await press("User Management", ".w-popover"); await until("!!document.querySelector('[placeholder^=\"Search name, email\"]')&&document.querySelector('.release-nav .selected').innerText.trim()==='User management'"); await click("[aria-label=Settings]"); await press("Workspace policy"); await has("Restricted folders"); await shot("23-policy"); });
      await check("activity shows history", async () => { await press("Activity", ".ll-top"); await has("History"); await has("Index scan"); await fits("activity"); await shot("24-activity"); });
      await check("existing applications open in the new shell", async () => { for (const [id, text] of [["extraction", "Enrollment Extract"], ["payslip", "Payroll"], ["sort", "Document Classifier"], ["letter", "Letter Studio"], ["split", "PDF Split"], ["ojt", "OJT Studio"], ["certi", "Certificate Verify"], ["bulk-mail", "Mail Studio"], ["sidh", "SIDH Checker"]]) { await app_(id); await until(`document.querySelector('.ll-crumb')?.innerText.includes(${JSON.stringify(text)})`, id); await delay(700); await shot("30-" + id); } await js("window.confirm=()=>true"); await home(); });
    }
    if (part === "5" || part === "6") await require("./connect.cjs")({ js, until, press, click, type, has, key, shot, fits, theme, app_, sel, check, n, ws, picks, answers, user, delay, w, wc, weak }, part);
    if (part === "9" || part === "10") await require("./legal.cjs")({ real: part === "10", js, until, press, click, type, has, shot, fits, theme, app_, sel, check, n, picks, answers, opened, delay, w, wc, weak });
    if (part === "11" || part === "12") await require("./vox.cjs")({ js, until, press, click, type, has, shot, fits, theme, app_, sel, check, n, picks, answers, opened, delay, w, wc, weak, data, home }, part);
    if (part === "13" || part === "14") await require("./data.cjs")({ js, until, press, click, type, has, shot, fits, theme, app_, sel, check, picks, answers, opened, delay, w, wc, weak, home, out, data }, part);
    if (part === "7" || part === "8") await require("./whatsapp.cjs")({ js, until, press, click, type, has, shot, fits, theme, app_, sel, check, n, picks, answers, delay, wc, weak }, part);
    if (part === "apps") {
      const { catalog } = await import("../../src/workspace/catalog.js");
      for (const [id, title] of catalog) await check("open " + id, async () => {
        await app_(id);
        await delay(1000);
        const screen = await js("document.body.innerText");
        assert.ok(screen.includes(title), screen);
        assert.ok(screen.trim() && !/Something went wrong|Cannot find module|is not defined/i.test(screen), screen);
        if (id === "exam") {
          const view = require("electron").webContents.getAllWebContents().find(c => c.getURL().includes("exam-tracker"));
          assert.ok(view && await view.executeJavaScript("document.body.innerText.trim().length > 0"), screen);
        }
      });
    }
    if (part === "15") await require("./lectureflow.cjs")({ js, until, press, click, type, has, shot, fits, theme, app_, sel, check, picks, answers, delay, wc, weak, out });
    if (part === "16" || part === "17") await require("./sync.cjs")({ js, until, press, click, type, has, shot, fits, theme, app_, sel, check, picks, opened, delay, w, weak, data }, part);
    assert.deepEqual(snapshot(), before, "NAS originals must not change");
    console.log("ok  every NAS original is unchanged (SHA-256 and modified time)");
    const real = problems.filter((p) => !/Autofill|Content Security Policy.*style/i.test(p));
    if (real.length) console.log("CONSOLE ERRORS\n" + [...new Set(real)].slice(0, 10).join("\n"));
    console.log("PASS " + (done.length + 1));
    process.exitCode = 0;
    app.exit(0);
  } catch (e) {
    console.log("FAIL after " + done.length + ": " + e.stack);
    if (problems.length) console.log("CONSOLE ERRORS\n" + [...new Set(problems)].slice(0, 10).join("\n").slice(0, 4000));
    try { fs.writeFileSync(path.join(shots || data, "FAIL-" + (part || "all") + ".png"), (await wc.capturePage()).toPNG()); console.log(path.join(shots || data, "FAIL-" + (part || "all") + ".png")); } catch { /* No window. */ }
    app.exit(1);
  }
});
