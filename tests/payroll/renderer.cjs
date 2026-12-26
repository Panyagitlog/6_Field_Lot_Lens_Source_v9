// Offline integration fixture. Run after npm run build and payroll:fixtures.
// Playwright serves the built renderer in memory. Only the desktop boundary,
// print devices and hosted login are simulated. Payroll uses the real worker.
const { chromium } = require("playwright");
const path = require("node:path"),
  fs = require("node:fs"),
  { Worker } = require("node:worker_threads"),
  assert = require("node:assert/strict");
const fixtures = path.resolve(process.argv[2] || "test-output"),
  out = path.join(fixtures, "screens");
fs.mkdirSync(out, { recursive: true });
const staticRoot = path.resolve("dist");
const user = {
  id: "simulation-1",
  email: "demo@example.test",
  user_metadata: { display_name: "WILP Team" },
  aud: "authenticated",
};
const token = [
  { alg: "HS256", typ: "JWT" },
  { sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 },
  {},
]
  .map((s) => Buffer.from(JSON.stringify(s)).toString("base64url"))
  .join(".");
const metrics = {};
const theme = async (name) => {
  await page.locator("[aria-label=Theme]").click();
  await page.locator(".w-popover").getByRole("button", { name, exact: true }).click();
  await page.keyboard.press("Escape");
};
const studio = process.argv.includes("--studio");
const faults = new Set(
  studio ? ["info", "inspect", "detail", "edit", "preview", "printers"] : [],
);
let browser,
  w,
  page,
  seq = 0;
const pending = new Map();
async function test() {
  browser = await chromium.launch({
    executablePath: process.env.LL_TEST_CHROME || undefined,
    args: ["--disable-gpu"],
  });
  page = await browser.newPage({
    viewport: { width: 1480, height: 900 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.log("Browser error", e.message.slice(0, 180));
  });
  page.on("dialog", (d) => d.accept());
  page.setDefaultTimeout(35000);
  page.on("console", (m) => {
    if (m.type() === "error") console.log("Renderer", m.text().slice(0, 100));
  });
  await page.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "renderer.test") {
      const file = path.resolve(staticRoot, "." + u.pathname);
      if (!file.startsWith(staticRoot + path.sep) || !fs.existsSync(file))
        return route.abort();
      return route.fulfill({
        path: file,
        contentType:
          {
            ".js": "text/javascript",
            ".css": "text/css",
            ".html": "text/html",
            ".png": "image/png",
            ".woff2": "font/woff2",
            ".mjs": "text/javascript",
          }[path.extname(file)] || "application/octet-stream",
      });
    }
    if (u.pathname === "/auth/v1/user")
      return route.fulfill({
        json: user,
        headers: { "access-control-allow-origin": "*" },
      });
    if (u.pathname === "/auth/v1/token")
      return route.fulfill({
        json: {
          access_token: token,
          user,
          refresh_token: "fictional",
          expires_in: 3600,
          token_type: "bearer",
        },
        headers: { "access-control-allow-origin": "*" },
      });
    return route.abort();
  });
  await page.exposeFunction("desktopTest", async (cmd) => {
    if (faults.delete(cmd.type))
      throw Error("Fixture failure during " + cmd.type);
    if (cmd.type === "inspect")
      cmd.files = [path.join(fixtures, "Stipend_Test_10000.xlsx")];
    if (cmd.type === "run") cmd.dir = fixtures;
    if (cmd.type === "printers")
      return [
        { name: "Test queue", label: "Office printer · Demo", default: true },
      ];
    if (cmd.type === "open") return "";
    if (!w) {
      w = new Worker(path.resolve("electron/payroll/worker.cjs"), {
        workerData: { database: path.join(fixtures, "renderer-test.db") },
      });
      w.on("message", (m) => {
        if (m.progress) {
          page
            .evaluate((p) => window.deliverProgress(p), m.progress)
            .catch(() => {});
          return;
        }
        if (m.pages) {
          page
            .evaluate((p) => window.deliverPages(p), {
              token: "fixture",
              pages: m.pages,
            })
            .catch(console.error);
          return;
        }
        const t = pending.get(m.rid);
        pending.delete(m.rid);
        if (t) m.error ? t.reject(Error(m.error)) : t.resolve(m.result);
      });
    }
    if (["control", "printed"].includes(cmd.type)) {
      w.postMessage(cmd);
      return null;
    }
    return new Promise((resolve, reject) => {
      pending.set(++seq, { resolve, reject });
      w.postMessage({ ...cmd, rid: seq });
    });
  });
  await page.exposeFunction("fixturePrinted", async (ok) => {
    await page.pdf({
      path: path.join(fixtures, "Printed.pdf"),
      format: "A4",
      printBackground: true,
    });
    w.postMessage({ type: "printed", ok });
  });
  await page.addInitScript(
    ({ user }) => {
      const result = (data) => Promise.resolve({ ok: true, data });
      window.elv = {
        cloudAuthorize: () =>
          result({ id: user.id, profile: { name: "WILP Team" }, role: "HO" }),
        cloudWorkspace: () => result(true),
        cloudClear: () => result(true),
        cloudProgress: () => () => {},
        setDirty: () => result(true),
        secureGet: () => result(null),
        secureRemove: () => result(null),
        appInfo: () => result({ version: "8.2.1", packaged: false }),
        cloudCheck: () => result({ status: "current" }),
        getSettings: () => result({ firstRunDone: true }),
        pickPdfs: () =>
          result(
            Array.from({ length: 10000 }, (_, id) => ({
              id: String(id + 1),
              name: "Fixture-" + (id + 1) + ".pdf",
            })),
          ),
        getOutputDir: () => result(""),
      };
      window.desktop = { platform: "linux", action: () => Promise.resolve() };
      window.ojt = {
        onEvent: () => () => {},
        onMergeEvent: () => () => {},
        settings: async () => ({ outputRoot: "Test folder" }),
        mergeDefaults: async () => ({}),
        diagnostics: async () => ({}),
      };
      window.certiScan = { version: "1.1.0", getFolders: () => result({}) };
      window.lotTools = {
        portalTabs: () => () => {},
        portalZoom: async () => 1,
        portal: async () => {},
        portalVisible: async () => {},
        position: async () => {},
        portalError: () => () => {},
        progress: () => () => {},
        extract: () => () => {},
        closePortal: () => Promise.resolve(),
      };
      window.payroll = {
        request: window.desktopTest,
        onProgress: (cb) => {
          window.deliverProgress = cb;
          return () => {
            window.deliverProgress = () => {};
          };
        },
        onPages: (cb) => {
          window.deliverPages = cb;
          return () => {};
        },
        mounted: async (_, ok) => window.fixturePrinted(ok),
        control: (action) => window.desktopTest({ type: "control", action }),
      };
      window.longtasks = [];
      new PerformanceObserver((list) =>
        window.longtasks.push(...list.getEntries().map((e) => e.duration)),
      ).observe({ type: "longtask", buffered: true });
    },
    { user },
  );
  const click = (sel) => page.locator(sel).first().click();
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const snap = async (name) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(out, name + ".png") });
    console.log(name);
  };
  let t = performance.now();
  await page.goto("https://renderer.test/index.html");
  console.log(
    "Boot",
    await page
      .locator("body")
      .innerText()
      .then((s) => s.slice(0, 60)),
  );
  await page.waitForSelector("#auth-email");
  metrics.navigationToLoginMs = Math.round(performance.now() - t);
  if (studio) await snap("login");
  await page.locator("#auth-email").fill("demo@example.test");
  await page.locator("#auth-password").fill("Demo-test-data-123");
  t = performance.now();
  await click(".cyber-submit");
  await page.waitForSelector('[data-app="payslip"]');
  metrics.fakeSignInToDashboardMs = Math.round(performance.now() - t);
  assert.equal(await page.locator(".w-main .w-card").count(), 18);
  if (studio) {
    await require("./studio.cjs")({ page, button, click, snap });
    assert.deepEqual(errors, []);
    assert.equal(faults.size, 0);
    return;
  }
  if (process.argv.includes("--routes")) {
    const ids = await page
      .locator(".w-main .w-enter")
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.app));
    assert.equal(new Set(ids).size, 18);
    for (const id of ids) {
      await click('[data-app="' + id + '"]');
      await page.waitForSelector(".ll-crumb");
      await page.waitForSelector(".ll-deck .ll-skeleton", {
        state: "detached",
      });
      await page.waitForTimeout(600);
      const frame = page.frames()[1];
      if (id === "bulk-mail") {
        await frame
          .locator(".app-switch")
          .filter({ hasText: "JAIN Certificates" })
          .first()
          .waitFor({ timeout: 6000 });
      }
      if (frame && ["ojt", "certi", "bulk-mail"].includes(id)) {
        await frame.locator("body").press("Control+k");
        await page.waitForSelector(".ll-palette input", { timeout: 3500 });
        await page.keyboard.press("Escape");
        await page.waitForSelector(".ll-palette", { state: "detached" });
      }
      if (process.argv.includes("--capture-routes")) await snap("route-" + id);
      const body = await (
        frame ? frame.locator("body") : page.locator(".ll-deck")
      ).innerText();
      console.log("Opened", id, body.slice(0, 65).replaceAll("\n", " "));
      assert.ok(body.length > 10, id);
      if (["checker", "extraction"].includes(id)) {
        assert.equal(await page.locator(".account-menu").count(), 1);
        await click(".ll-top .account-trigger");
        await page.waitForSelector(".account-popover");
        await click(".ll-top .account-trigger");
      }
      if (id === "extraction") {
        await click(".extract-upload .extract-primary");
        await page.waitForSelector(".extract-file");
        const list = page.locator(".extract-file-list");
        const count = await page.locator(".extract-file").count();
        assert.ok(count > 0 && count < 40);
        await list.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await page
          .getByText("Fixture-10000.pdf", { exact: true })
          .waitFor({ timeout: 4000 });
        console.log("Extraction scrolled to 10000. Initially mounted", count);
      }
      if (id === "checker") {
        await click(".st-check-nav [title='Results & Reports']");
        await page.waitForSelector(
          ".st-check-nav [title='Results & Reports'][aria-current=page]",
        );
        await click(".st-check-nav [title='Verify Documents']");
      }
      if (id === "bulk-mail") {
        await theme("Light");
        await frame.waitForSelector("html[data-suite=light]");
        await theme("Dark");
        await frame.waitForSelector("html[data-suite=dark]");
      }
      await click(".ll-crumb button");
      await page.waitForSelector(".w-card");
    }
    assert.deepEqual(errors, []);
    return;
  }
  const interaction = process.argv.includes("--interactions");
  if (interaction) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await button("List view");
    await page.waitForSelector(".w-cards.rows");
    await snap("09-List");
    await page
      .getByRole("button", {
        name: "Favourite Payroll Studio",
        exact: true,
      })
      .click();
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".ll-palette input");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    assert.equal(
      await page.locator(".ll-options [aria-selected=true]").getAttribute("id"),
      "choice-payslip",
    );
    await snap("10-Search");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".ll-palette", { state: "detached" });
    await button("Grid view");
    assert.equal(
      await page
        .locator(".w-card")
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  await snap("02-Dashboard-Dark");
  await theme("Light");
  await snap("01-Dashboard-Light");
  await theme("Dark");
  await page.keyboard.press("Control+k");
  await page.locator(".ll-palette input").fill("stipend payslip generator");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".pay-drop");
  await snap("03-Import");
  await page.evaluate(() => {
    window.longtasks = [];
    let p = performance.now();
    window.intervals = [];
    window.timer = setInterval(() => {
      const t = performance.now();
      window.intervals.push(t - p);
      p = t;
    }, 50);
  });
  t = performance.now();
  await button("Browse files");
  await button("Import & review");
  await page.waitForSelector(".pay-vrow");
  metrics.reviewReadyMs = Math.round(performance.now() - t);
  assert.equal(await page.locator(".stat-total b").innerText(), "10,000");
  metrics.mountedRows = await page.locator(".pay-vrow").count();
  assert.ok(metrics.mountedRows < 60);
  await snap("04-Review");
  const t1 = performance.now();
  await page.locator(".pay-search input").fill("010000");
  await page.waitForFunction(
    () => document.querySelector(".pay-vrow code")?.innerText === "010000",
  );
  metrics.searchMs = Math.round(performance.now() - t1);
  if (interaction) {
    const first = page.locator(".pay-vrow").first();
    await first.locator('[title="Edit paid"]').click();
    const edit = first.getByRole("textbox");
    await edit.fill("22.5");
    const mark = performance.now();
    await edit.press("Enter");
    await page.waitForFunction(
      () =>
        document.querySelector(".pay-vrow [title='Edit paid']")?.textContent ===
        "22.5",
    );
    metrics.editToPaint = Math.round(performance.now() - mark);
    assert.equal(
      await page.locator(".pay-search input").inputValue(),
      "010000",
    );
    await button("Clear search");
    await page.waitForFunction(
      () => document.querySelector(".pay-vrow code")?.textContent === "000001",
    );
    const scroll = page.locator(".pay-scroll").first();
    await scroll.evaluate((el) => {
      el.scrollTop = 12000;
    });
    await page.waitForFunction(
      () => Number(document.querySelector(".pay-vrow code")?.textContent) > 200,
    );
    await page.locator(".pay-scroll [title='Edit paid']").nth(9).click();
    await page.getByRole("textbox", { name: "Edit paid" }).fill("20.25");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".pay-scroll [title='Edit paid']")].some(
        (el) => el.textContent === "20.25",
      ),
    );
    assert.ok(await scroll.evaluate((el) => el.scrollTop > 11500));
    await page.keyboard.press("Control+f");
    assert.ok(
      await page
        .locator(".pay-search input")
        .evaluate((el) => el === document.activeElement),
    );
    await page.locator(".pay-search input").fill("000001");
    await page.waitForFunction(
      () => document.querySelector(".pay-vrow code")?.textContent === "000001",
    );
    await page.locator(".pay-search input").fill("");
    await click(".pay-line .trainee");
    await page.waitForSelector(".pay-paper img");
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() =>
      document
        .querySelector(".pay-preview footer")
        ?.textContent.includes("000002"),
    );
    await button("Next");
    await page.waitForFunction(() =>
      document
        .querySelector(".pay-preview footer")
        ?.textContent.includes("000003"),
    );
    await page.waitForSelector(".pay-paper img");
    assert.equal(await page.locator(".pay-paper img").count(), 1);
    await click('[title="Toggle full screen"]');
    await page.waitForSelector(".pay-preview.enlarged");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".pay-preview.enlarged", { state: "detached" });
    console.log("Interactions verified", JSON.stringify(metrics));
    assert.deepEqual(errors, []);
    return;
  }
  await page.locator(".pay-search input").fill("");
  await page.waitForFunction(
    () => document.querySelector(".pay-vrow code")?.innerText === "000001",
  );
  await click(".pay-line .trainee");
  await page.waitForSelector(".pay-paper img");
  await snap("05-Preview");
  await button("Print & export");
  await button("Print");
  await page.locator(".pay-pair select").nth(1).selectOption("batch");
  await page.waitForSelector(".pay-paper img");
  await snap("06-Print");
  await page.locator(".pay-pair select").nth(1).selectOption("range");
  await page.getByLabel("Last row").fill("2");
  await button("Print 2 payslips");
  await button("Confirm print");
  await page.getByText("Sent to printer", { exact: true }).waitFor();
  await button("Done");
  await button("Export");
  await page.locator(".pay-pair select").first().selectOption("all");
  await button("Generate PDF");
  await button("Choose folder");
  await page.waitForFunction(
    () => document.querySelector(".pay-job progress")?.value > 12,
  );
  await snap("07-Processing");
  await page
    .getByText("Export complete", { exact: true })
    .waitFor({ timeout: 100000 });
  metrics.exportMs =
    Number(
      (await page.locator(".pay-job p").first().innerText()).match(
        /([\d.]+) seconds/,
      )[1],
    ) * 1000;
  await snap("08-Completion");
  Object.assign(
    metrics,
    await page.evaluate(() => {
      clearInterval(window.timer);
      return {
        maxLongTaskMs: Math.max(0, ...window.longtasks),
        maxTimerGapMs: Math.round(Math.max(...window.intervals)),
        p95TimerGapMs: Math.round(
          window.intervals.sort((a, b) => a - b)[
            Math.floor(0.95 * window.intervals.length)
          ],
        ),
      };
    }),
  );
  await button("Done");
  await button("Review data");
  await page.setViewportSize({ width: 1366, height: 768 });
  await button("Table").catch(() => {});
  await snap("test-1366");
  await click(".ll-crumb button");
  await page.waitForSelector(".w-card");
  await snap("test-1366-home");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await snap("test-1920-home");
  console.log(metrics);
  fs.writeFileSync(
    path.join(fixtures, "ui.json"),
    JSON.stringify(metrics, null, 2),
  );
  assert.deepEqual(errors, []);
}
test()
  .catch(async (e) => {
    console.error(e.message.slice(0, 620));
    if (page)
      await page
        .screenshot({ path: path.join(fixtures, "failure.png") })
        .catch(() => {});
    process.exitCode = 1;
  })
  .finally(async () => {
    await w?.terminate();
    await browser?.close();
  });
