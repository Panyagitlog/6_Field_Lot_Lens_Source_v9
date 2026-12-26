// Interactive recovery checks against the production renderer and local worker.
const assert = require("node:assert/strict");
module.exports = async ({ page, button, click, snap }) => {
  page.setDefaultTimeout(8500);
  const text = (name) =>
    page.getByText(name, { exact: true }).first().waitFor();
  const esc = () => page.keyboard.press("Escape");
  const desktop = { width: 1480, height: 900 };
  const viewport = async (width, height, name, sel) => {
    await page.setViewportSize({ width, height });
    await snap(name);
    const widths = await page
      .locator(sel)
      .evaluateAll((els) => els.map((e) => [e.scrollWidth, e.clientWidth]));
    assert.ok(
      widths.length > 0 && widths.every(([a, b]) => a <= b + 2),
      name + " overflows " + JSON.stringify(widths),
    );
  };
  await click(".ll-top nav [aria-label='Activity'], .ll-top nav button:has-text('Activity')");
  await text("Live jobs");
  await click(".ll-crumb button");
  await page.keyboard.press("Control+k");
  await page.locator(".ll-palette input").fill("nomatchingtool");
  await page.locator(".ll-palette").getByText(/No (results|matches)/).first().waitFor();
  await page.locator(".ll-palette input").fill("payroll studio");
  await esc();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await viewport(1280, 800, "hub1280", ".w-page,.ll-top");
  await viewport(390, 844, "hub390", ".w-page,.ll-top");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await click("[data-app=payslip]");
  await button("Retry opening payroll");
  await page.waitForSelector(".pay-drop");
  await viewport(390, 844, "import390", ".pay,.ll-top");
  await page.setViewportSize(desktop);
  await button("Browse files");
  await button("Retry");
  await button("Import & review");
  await page.waitForSelector(".pay-vrow", { timeout: 30000 });
  await page.locator(".pay-search input").fill("nonexistent");
  await button("Clear filters");
  await page.waitForSelector(".pay-vrow");
  await viewport(390, 844, "review390", ".pay,.ll-top");
  const clipped = await page
    .locator(".pay-summary b")
    .evaluateAll(
      (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length,
    );
  assert.equal(clipped, 0);
  await page.setViewportSize(desktop);
  await click(".pay-scroll [title='Edit row']");
  await button("Retry");
  const field = page.getByLabel("Find a field");
  await field.fill("Site Name");
  await page.locator(".st-correction-grid input").fill("Pune West");
  await field.fill("Payable Days");
  await page.locator(".st-correction-grid input").fill("23.5");
  await esc();
  await button("Keep editing");
  await button("Review changes (2)");
  await snap("changes");
  assert.ok((await page.locator(".st-diff strong").count()) === 2);
  await button("Save corrections");
  await button("Retry save");
  await page.waitForFunction(
    () =>
      document.querySelector(".pay-vrow [title='Edit site']")?.textContent ===
      "Pune West",
  );
  await click(".pay-line .trainee");
  await button("Retry preview");
  await page.waitForSelector(".pay-paper img");
  await button("Print & export");
  await button("Print");
  await button("Retry printers");
  await page.waitForFunction(() =>
    [...document.querySelectorAll("select")].some(
      (e) => e.value === "Test queue",
    ),
  );
  await button("Export");
  await page.locator(".pay-pair select").first().selectOption("all");
  await button("Generate PDF");
  await button("Choose folder");
  await page.waitForFunction(
    () => document.querySelector(".pay-job progress")?.value > 5,
    null,
    { timeout: 30000 },
  );
  await button("Pause");
  await text("Processing paused");
  await button("Cancel");
  await button("Keep job");
  await button("Resume");
  await page.waitForFunction(
    () => document.querySelector(".pay-job progress")?.value > 10,
  );
  await button("Pause");
  await button("Cancel");
  await button("Cancel remaining");
  await text("Job cancelled");
  await snap("recovery");
  await button("Retry remaining");
  await button("Continue");
  await page.locator(".st-plot").first().waitFor();
  await page
    .getByText("Export complete", { exact: true })
    .waitFor({ timeout: 100000 });
  const chart = page.locator(".st-plot");
  await chart.press("Home");
  assert.equal(await chart.getAttribute("aria-valuenow"), "1");
  await chart.press("End");
  assert.equal(
    await chart.getAttribute("aria-valuenow"),
    await chart.getAttribute("aria-valuemax"),
  );
  await page.getByLabel("Graph replay speed").selectOption("500");
  await button("Replay graph");
  await button("Pause replay");
  await button("Resume replay");
  await button("Done");
  await button("Import Excel");
  await button("Clear data");
  await button("Keep records");
  // Activity opens beside the application, so imported records stay in place.
  await click(".ll-top nav [aria-label='Activity'], .ll-top nav button:has-text('Activity')");
  await text("Live jobs");
  await snap("activity");
  await esc();
  await button("Clear data");
  await button("Clear 10,000 records");
  await page.waitForSelector(".pay-drop");
  assert.equal(
    await page.getByRole("button", { name: "Review data" }).first().isEnabled(),
    false,
  );
  console.log(
    "Verified empty, narrow, retry, comparison, job controls, cancellation, replay, scope checks and reset.",
  );
};
