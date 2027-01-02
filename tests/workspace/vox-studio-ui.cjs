const { chromium } = require("playwright"),
  esbuild = require("esbuild"),
  path = require("node:path"),
  fs = require("node:fs"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const { createVox } = require("../../electron/workspace/vox.cjs");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "vox-ui-"));
const v = createVox({
  dir: temp,
  ui: { local: path.join(process.env.LOCALAPPDATA, "6 Field Lot Lens") },
  who: () => ({ id: "isolated-test", role: "SUPER_ADMIN" }),
  protect: { seal: (s) => Buffer.from(s), open: (b) => b.toString() },
  audit: { write() {} },
  emit() {},
});
(async () => {
  const b = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  try {
    const p = await b.newPage({ viewport: { width: 900, height: 690 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.exposeFunction("request", async (op, a) => {
      try {
        return { ok: true, data: await v.ops[op][1](a) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    });
    const bundle = await esbuild.build({
      stdin: {
        contents: `
 import React from "react";import {createRoot} from "react-dom/client";import Studio from "./src/applications/vox-studio/Studio";import {Ws} from "./src/workspace/ws.js";
 const state={jobs:[]};window.workspace={call:window.request};
 createRoot(document.getElementById("app")).render(<Ws.Provider value={{subscribe:()=>()=>{},current:()=>state}}><Studio light/></Ws.Provider>);`,
        loader: "tsx",
        resolveDir: process.cwd(),
      },
      outdir: "temp",
      bundle: true,
      write: false,
    });
    await p.route("https://localhost/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<style>body{margin:0}*{box-sizing:border-box}</style><div id="app"></div>',
      }),
    );
    await p.goto("https://localhost/");
    for (const f of bundle.outputFiles)
      if (f.path.endsWith(".css")) await p.addStyleTag({ content: f.text });
      else await p.addScriptTag({ content: f.text });
    await p.getByText(/CPU · ONNX/).waitFor({ timeout: 15000 });
    const button = (name) => p.getByRole("button", { name, exact: true });
    const input = p.locator("input[type=file]").first();
    await input.setInputFiles(
      path.resolve("test-output/vox-studio/en-base.wav"),
    );
    await p.getByText(/Speech level/).waitFor();
    assert.ok(await button("Save voice profile").isDisabled());
    await button("Audio Studio").click();
    await button("Fade in").click();
    await button("Undo").click();
    await button("Redo").click();
    for (const name of [
      "Voice Morph",
      "Script Studio",
      "Live Voice",
      "Voice Library",
      "Models",
      "Voice Lab",
    ])
      await button(name).click();
    await button("Record").click();
    await button("Stop").waitFor();
    await p.waitForTimeout(1200);
    await button("Stop").click();
    await p.getByText(/Speech level/).waitFor();
    for (const width of [640, 1100]) {
      await p.setViewportSize({ width, height: 760 });
      assert.equal(
        await p
          .locator(".vs")
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        true,
      );
      await p.screenshot({
        path: path.resolve("test-output/vox-studio/ui-" + width + ".png"),
      });
    }
    assert.deepEqual(errors, []);
    console.log(
      "All tabs, imported speech, consent gate, edit history, synthetic microphone and width checks passed",
    );
  } finally {
    await b.close();
    v.reset();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
