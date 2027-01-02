// Local desktop regression with synthetic fixtures. This script is excluded from packaged builds.
// Run through Electron after building. All HTTPS requests are served by local test doubles.
delete process.env.ELV_DEV;
delete process.env.ELV_E2E;
const { app, dialog, session, BrowserWindow } = require("electron"),
  path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert");
const root =
    process.env.LL_TEST_PACKAGED === "1"
      ? path.resolve(__dirname, "../../release/win-unpacked/resources/app.asar")
      : path.resolve(__dirname, "../.."),
  temp = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "lotlens-tests-"),
  ),
  out = path.join(temp, "output");
fs.mkdirSync(out);
app.setPath("userData", temp);
app.setPath("documents", temp);
app.getVersion = () => require("../../package.json").version;
const user = {
  id: "12345678-1234-1234-1234-123456789abc",
  email: "operator@example.test",
  user_metadata: { display_name: "Pranav Phalke" },
  aud: "authenticated",
};
const now = (Date.now() / 1000) | 0,
  token =
    Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
      "base64url",
    ) +
    "." +
    Buffer.from(JSON.stringify({ exp: now + 3600, sub: user.id })).toString(
      "base64url",
    ) +
    ".ZGVtbw";
let picks = [];
dialog.showOpenDialog = async (w, opts) => {
  const p = picks.shift();
  console.log("PICK", opts.title, p ? path.basename(p) : "unexpected");
  return p
    ? { filePaths: [p], canceled: false }
    : { filePaths: [], canceled: true };
};
dialog.showSaveDialog = async () => ({
  filePath: path.join(out, "export.xlsx"),
  canceled: false,
});
dialog.showMessageBoxSync = () => 1;
function reply(url) {
  const p = new URL(url).pathname;
  if (p === "/auth/v1/token")
    return {
      access_token: token,
      refresh_token: "fictional",
      expires_in: 3600,
      expires_at: now + 3600,
      user,
      token_type: "bearer",
    };
  if (p === "/auth/v1/user") return user;
  if (p.includes("lotlens_user_access"))
    return [{ role: "HO", is_active: true, allowed_apps: null }];
  if (p.includes("/rest/v1/users"))
    return [{ name: "Pranav Phalke", status: "ACTIVE" }];
  if (p.includes("lotlens-update-check")) return { release: null };
  return [];
}
global.fetch = async (u) =>
  new Response(JSON.stringify(reply(u)), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
app.whenReady().then(() => {
  session.defaultSession.protocol.handle(
    "https",
    (req) =>
      new Response(JSON.stringify(reply(req.url)), {
        headers: {
          "content-type": "application/json",
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,POST,OPTIONS",
          "access-control-allow-headers": "*",
        },
      }),
  );
});
app.on("web-contents-created", (_, wc) =>
  wc.on("console-message", (e) => {
    if (e.level === "error" || e.level === "warning")
      console.log("CONSOLE", e.message?.slice(0, 240));
  }),
);
app.on("session-created", (s) => {
  if (s === session.defaultSession) return;
  let homeVisits = 0;
  s.protocol.handle("https", async (req) => {
    if (req.url.endsWith("lookup")) return new Response("ok");
    if (new URL(req.url).pathname === "/home" && ++homeVisits === 2)
      return new Response("Service unavailable", { status: 503 });
    return new Response(
      `<html><body><input placeholder="Search by Mobile No"><button onclick="lookup()">APPLY</button><table><tbody></tbody></table><script>history.replaceState({},'', '/view-batch-details');async function lookup(){await fetch('/lookup');document.querySelector('tbody').innerHTML='<tr><td>CAN_9000001</td><td>ARJUN TEST SAMPLE</td><td>Male</td></tr>'}</script></body></html>`,
      { headers: { "content-type": "text/html" } },
    );
  });
});
app.requestSingleInstanceLock = () => true;
require(path.join(root, "electron/main.cjs"));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const w = BrowserWindow.getAllWindows()[0],
    wc = w.webContents;
  const js = (code) => wc.executeJavaScript(code);
  const body = () => js("document.body.innerText.slice(0,550)");
  const snap = async (name) => {
    await delay(380);
    fs.writeFileSync(
      path.join(temp, name + ".png"),
      (await wc.capturePage()).toPNG(),
    );
  };
  const test = async (expr, t = 75) => {
    for (let i = 0; i < t; i++) {
      if (await js(expr)) return;
      await delay(160);
    }
    throw Error("Timeout at " + expr);
  };

  const c = async (q) => {
    const getter = "document.querySelector(" + JSON.stringify(q) + ")";
    await test(getter + " && !" + getter + ".disabled");
    await js(getter + ".click()");
    await delay(240);
  };
  const home = async () => {
    await js(
      'window.confirm=()=>true; Array.from(document.querySelectorAll("button")).find(b=>b.classList.contains("w-brand"))?.click()',
    );
    await test('document.querySelectorAll(".w-main .w-card").length>=16');
  };
  const open = async (key) => {
    await c('[data-app="' + key + '"]');
    await delay(400);
    console.log("OPEN", key, (await body()).slice(0, 90).replaceAll("\n", " "));
  };
  const choose = async (n, p) => {
    picks.push(p);
    await js('document.querySelectorAll(".ll-pick")[' + n + "].click()");
    await delay(250);
    await test('!document.querySelector("fieldset").disabled');
  };
  const frame = 'document.querySelector("iframe").contentDocument';
  const frameText = () => js(frame + ".body.innerText.slice(0,230)");
  const fc = async (q) => {
    const getter = frame + ".querySelector(" + JSON.stringify(q) + ")";
    await test(getter + " && !" + getter + ".disabled");
    await js(getter + ".click()");
    await delay(390);
  };
  try {
    await test('!!document.querySelector("#auth-email")');
    await js(
      'for(const [id,val] of [["auth-email","operator@example.test"],["auth-password","test-demo"]]){const e=document.getElementById(id);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,val);e.dispatchEvent(new Event("input",{bubbles:true}));}',
    );
    await c(".cyber-submit");
    await test('document.querySelectorAll(".w-main .w-card").length>=16', 40);
    console.log(
      "Headless time to test dashboard",
      Math.round(process.uptime() * 1000),
      "ms",
    );
    await snap("home");
    console.log("HOME", await body());
    const dir = path.join(temp, "input");
    fs.mkdirSync(dir);
    const file = path.join(dir, "DMCFSJU90001.pdf"),
      excel = path.join(temp, "input.xlsx");
    const req = require("node:module").createRequire(
      path.join(root, "package.json"),
    );
    const { PDFDocument } = req("pdf-lib"),
      pdf = await PDFDocument.create();
    for (let i = 0; i < 5; i++)
      pdf
        .addPage()
        .drawText(
          "Enrolment Number: DMCFSJU90001\nStudent Name: ARJUN TEST SAMPLE\nAadhaar Number: 2345 6789 0124\nProgram Name: Diploma in Electronics\nCommencement: 05/03/2026\nExpected Completion: 04/03/2028\nPage " +
            (i + 1),
          { x: 32, y: 710, size: 14 },
        );
    fs.writeFileSync(file, await pdf.save());
    fs.writeFileSync(
      excel,
      await req("./electron/modules/common.cjs").workbook(
        [
          "Enrollment Number",
          "Company Name",
          "Student Name",
          "Mobile No",
          "Aadhaar Number",
        ],
        [
          [
            "DMCFSJU90001",
            "Test Company",
            "ARJUN TEST SAMPLE",
            "0000000000",
            "234567890124",
          ],
        ],
      ),
    );
    for (const k of [
      "checker",
      "extraction",
      "bulk-mail",
      "payslip",
      "split",
      "sort",
      "letter",
      "ojt",
      "certi",
      "sidh",
    ]) {
      await open(k);
      if (k === "checker") {
        picks.push(excel, file);
        await js(
          '[...document.querySelectorAll("button")].find(b=>b.innerText==="Get started")?.click()',
        );
        await c(".grid2 .dropzone button");
        await c(".grid2 section:nth-child(2) .dropzone button");
        await delay(400);
        console.log("CHECKER inputs selected");
        await c(".run-card .btn.primary");
        await delay(1400);
        await test("document.body.innerText.includes('Verification finished')");
        console.log("VERIFIED");
      }
      if (k === "extraction") {
        picks.push(file);
        await c(".extract-upload .extract-primary");
        await c(".extract-run .extract-primary");
        await test(
          "document.body.innerText.includes('Extraction finished')",
          160,
        );
        await c(".extract-run > button:last-of-type");
        await delay(350);
        await test("document.body.innerText.includes('Report saved')");
        assert.ok(fs.existsSync(path.join(out, "export.xlsx")));
        console.log("EXPORTED");
      }
      if (k === "bulk-mail") {
        await delay(850);
        await test(frame + ".body.innerText.includes('JAIN Certificates')");
        console.log("MAIL", await frameText());
        await snap("mail");
      }
      if (k === "payslip") {
        const book = path.join(temp, "stipend.xlsx");
        const rules = req("./electron/payroll/rules.cjs");
        await req("./electron/payroll/excel.cjs").writeBook(
          book,
          Array.from({ length: 100 }, (_, i) => rules.sample(i)),
          "input",
        );
        picks.push(book);
        await c(".pay-drop button");
        await c("footer.pay-actions .ctl.primary.push");
        await test(
          'document.querySelector(".stat-total b")?.innerText === "100"',
        );
        await test(
          'document.querySelector(".pay-vrow code")?.innerText === "000001"',
        );
        assert.ok(
          await js('document.querySelectorAll(".pay-vrow").length < 60'),
        );
        await c(".pay-line .trainee");
        await test(
          'document.querySelector(".pay-paper img")?.naturalWidth > 0',
        );
        assert.equal(
          await js('document.querySelectorAll(".pay-paper img").length'),
          1,
        );
        await snap("payslip");
        console.log("PAYSLIP 100 rows and a single rendered preview");
      }
      if (k === "split") {
        await choose(0, file);
        await choose(1, out);
        await snap("split");
        await c(".ll-primary");
        await test('!!document.querySelector(".ll-result")');
        assert.equal(fs.readdirSync(path.join(out, "DMCFSJU90001")).length, 3);
      }
      if (k === "sort") {
        await choose(0, excel);
        await choose(1, dir);
        await choose(2, out);
        await js('document.querySelectorAll(".ll-check input")[1].click()');
        await c(".ll-actions button");
        await test('!!document.querySelector(".ll-result")');
        await snap("sort");
        await c(".ll-primary");
        await test('!!document.querySelector(".ll-result")');
        assert.ok(
          fs.existsSync(
            path.join(
              out,
              "Test Company",
              "DMCFSJU90001_ARJUN_TEST_SAMPLE.pdf",
            ),
          ),
        );
        console.log("SORTED", fs.readdirSync(path.join(out, "Test Company")));
      }
      if (k === "ojt") {
        await delay(400);
        console.log("OJT", await frameText());
        await snap("ojt");
        const d = req("./electron/ojt/engine.cjs");
        const x = path.join(temp, "ojt.xlsx");
        fs.writeFileSync(
          x,
          await req("./electron/modules/common.cjs").workbook(d.headers, [
            [
              "Sample Student",
              "B Voc",
              "DMCFSJU90001",
              "Production",
              "2025",
              "",
              "Test Factory",
              "Supervisor",
            ],
          ]),
        );
        picks.push(x, out);
        await fc("#import");
        // Parsing a workbook and committing the output folder are asynchronous.
        // Do not click a disabled Start button on slower packaged runs.
        await test("!" + frame + ".querySelector('#start').disabled");
        await fc("#folder");
        await test(
          frame +
            ".querySelector('#dir').textContent === " +
            JSON.stringify(out),
        );
        await fc("#start");
        await delay(700);
        await test(
          '!document.querySelector("iframe").contentWindow.suiteState().busy',
        );
        try {
          await test(
            frame +
              ".querySelector('#status').textContent.includes('complete')",
          );
        } catch (e) {
          console.log(
            "OJT fixture state",
            await js(frame + ".querySelector('#status').textContent"),
          );
          throw e;
        }
        assert.ok(
          fs
            .readdirSync(path.join(out, "04_Reports"))
            .some((f) => f.endsWith(".xlsx")),
        );
        console.log(
          "OJT RESULT",
          await js(frame + '.querySelector("#status").textContent'),
          fs.readdirSync(out),
        );
      }
      if (k === "certi") {
        const cert = await PDFDocument.create();
        cert
          .addPage()
          .drawText(
            "This is to certify that\nARJUN TEST SAMPLE\n(REGISTER NUMBER: 24JCSV 124802)\nhas successfully completed the requirements for the\nSKILL DIPLOMA IN\nELECTRONICS MANUFACTURING (LEVEL - 1)\nsecuring S++ Grade as per the guidelines of the",
            { x: 50, y: 700, size: 15, lineHeight: 25 },
          );
        fs.writeFileSync(file, await cert.save());
        const canvas = require("@napi-rs/canvas").createCanvas(1600, 2100),
          g = canvas.getContext("2d");
        g.fillStyle = "white";
        g.fillRect(0, 0, 1600, 2100);
        g.fillStyle = "black";
        g.font = "40px Arial";
        [
          "This is to certify that",
          "ROHAN TEST SAMPLE",
          "(REGISTER NUMBER: 24JCSV 124803)",
          "has successfully completed the requirements for the",
          "SKILL DIPLOMA IN",
          "ELECTRONICS MANUFACTURING (LEVEL - 1)",
          "securing S++ Grade as per the guidelines of the",
        ].forEach((line, i) => g.fillText(line, 90, 340 + i * 78));
        const scanned = await PDFDocument.create(),
          image = await scanned.embedPng(canvas.toBuffer("image/png"));
        scanned
          .addPage([640, 840])
          .drawImage(image, { x: 0, y: 0, width: 640, height: 840 });
        fs.writeFileSync(path.join(dir, "scan.pdf"), await scanned.save());
        if (fs.existsSync(path.join(out, "export.xlsx")))
          fs.unlinkSync(path.join(out, "export.xlsx"));
        console.log("CERTI", await frameText());
        picks.push(dir, out);
        await fc(".folder-card button");
        await fc(".folder-card .secondary");
        await fc(".action-scan");
        await snap("certi");
        console.log(
          "SCAN",
          await js(frame + '.querySelector(".notice")?.innerText'),
        );
        await fc(".action-process");
        await delay(1600);
        await test(
          '!document.querySelector("iframe").contentWindow.suiteState().busy',
          140,
        );
        console.log(
          "CERTI RESULT",
          await js(frame + '.querySelector(".notice")?.innerText'),
        );
        await fc(".row-actions .link");
        console.log("DETAIL");
        await js(
          frame +
            '.querySelectorAll(".row-actions .link[aria-expanded]")[1].click()',
        );
        await delay(200);
        assert.ok(
          await js(
            frame +
              ".querySelector('.results').innerText.includes('ROHAN TEST SAMPLE')",
          ),
        );
        console.log("OCRDETAIL");
        await snap("certi2");
        await js(
          "[..." +
            frame +
            '.querySelectorAll("button")].find(b=>b.innerText.includes("Export Detailed")).click()',
        );
        // The detailed workbook is written asynchronously. Wait for a readable
        // XLSX, including its ZIP directory, even on a busy test machine.
        const exported = path.join(out, "export.xlsx");
        const { Workbook } = require("exceljs");
        const deadline = Date.now() + 15000;
        let workbook;
        while (Date.now() < deadline) {
          try {
            workbook = await new Workbook().xlsx.readFile(exported);
            break;
          } catch {
            await delay(125);
          }
        }
        assert.ok(
          workbook?.worksheets.some((sheet) => sheet.actualRowCount > 1),
          "CertiScan did not write a readable report with data rows",
        );
        console.log("CERTI EXPORT", true);
      }
      if (k === "sidh") {
        await choose(0, excel);
        await choose(1, out);
        await snap("sidh");
        await c(".ll-browser button");
        await delay(1200);
        await snap("portal");
        await require("./portal.cjs")({ w, wc, js, c, test, delay });
        await c(".ll-primary");
        await test('document.querySelector(".ll-result,.ll-error")', 180);
        assert.ok(
          await js(
            'document.querySelector(".ll-result")?.innerText.includes("CAN_9000001")',
          ),
        );
        assert.equal(w.contentView.children.length, 0, "SIDH closed after the check");
        console.log("SIDH");
      }
      if (k === "letter") {
        await choose(0, out);
        await js(
          'const sel=document.querySelectorAll(".ll-field select")[1];sel.selectedIndex=1;sel.dispatchEvent(new Event("change",{bubbles:true}));[...document.querySelectorAll(".ll-field input")].forEach((el,i)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,["Sample Student","2025-07-12","2026-06-21","2026-07-03"][i]);el.dispatchEvent(new Event("input",{bubbles:true}));})',
        );
        await snap("letter");
        await c(".ll-primary");
        await test('!!document.querySelector(".ll-result")');
        assert.ok(
          fs.existsSync(
            path.join(out, "Sample Student - Experience Letter.docx"),
          ),
        );
        console.log("LETTER", fs.readdirSync(out));
      }
      await home();
      console.log("BACK", k);
    }
    console.log(
      "All ten applications opened and returned to the dashboard. Test output folder",
      out,
    );
    app.exit(0);
  } catch (e) {
    console.error(e);
    console.log("Desktop fixture failed. See the local test screenshot.");
    await snap("failed");
    app.exit(1);
  }
});
