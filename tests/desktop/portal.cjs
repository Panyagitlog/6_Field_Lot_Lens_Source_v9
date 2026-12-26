"use strict";
const assert = require("node:assert/strict");

// Input is delivered to the native child view, never by calling HTMLElement.click
// on a portal control. Each target is positioned relative to the page's own edges.
module.exports = async function testPortal({ w, wc, c, js, test, delay }) {
  const view = w.contentView.children.at(-1),
    page = view.webContents;
  const run = (code) => page.executeJavaScript(code);
  const initialSize = w.getContentSize(),
    initialZoom = wc.getZoomFactor();
  const btn = (label) => c('[aria-label="' + label + '"]');
  const visible = async (v, expected) => {
    for (let i = 0; i < 40 && v.getVisible() !== expected; i++) await delay(50);
    assert.equal(
      v.getVisible(),
      expected,
      "Visibility of the native SIDH page",
    );
  };
  await visible(view, true);
  await run(`(()=>{
    const corners=["tl","tr","br","bl"];
    for(const id of corners) {
      const target=document.createElement("div");
      Object.assign(target.style,{position:"fixed",width:"44px",height:"44px",zIndex:10,
         [id[0]==='t'?'top':'bottom']:"0px",[id[1]==='l'?'left':'right']:"0px"});
      target.setAttribute('data-probe',id);
      target.onclick=()=>document.body.dataset.hit=id;
      document.body.append(target);
    }
 })()`);
  const check = async (name) => {
    await delay(390);
    const bounds = await js(
      '(()=>{const r=document.querySelector(".ll-portal").getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]})()',
    );
    const [l, t, r, b] = bounds.map((px) =>
      Math.round(px * wc.getZoomFactor()),
    );
    const { x, y, width, height } = view.getBounds();
    assert.ok(view.getVisible(), name + " should be visible");
    assert.ok(
      height > 200 && width > 360,
      name + " should have space to use the page",
    );
    const actual = [x, y, x + width, y + height];
    assert.ok(
      [l, t, r, b].every((edge, i) => Math.abs(edge - actual[i]) <= 1),
      name +
        " edge offset: " +
        JSON.stringify({ bounds, actual, zoom: wc.getZoomFactor() }),
    );
    page.focus();
    for (const id of ["tl", "tr", "br", "bl"]) {
      const pt = {
        x: (id[1] === "l" ? l + 14 : r - 14) - x,
        y: (id[0] === "t" ? t + 14 : b - 14) - y,
      };
      page.sendInputEvent({ type: "mouseMove", ...pt });
      for (const type of ["mouseDown", "mouseUp"])
        page.sendInputEvent({ type, button: "left", clickCount: 1, ...pt });
      for (let i = 0; i < 20; i++) {
        if ((await run("document.body.dataset.hit")) == id) break;
        await delay(30);
      }
      assert.equal(
        await run("document.body.dataset.hit"),
        id,
        name + " corner click " + id,
      );
    }
    console.log("SIDH edges and clicks", name, width, height);
  };
  w.setContentSize(1366, 768);
  wc.setZoomFactor(1);
  await check("laptop");
  wc.setZoomFactor(1.25);
  await check("host 125%");
  wc.setZoomFactor(1.5);
  await check("host 150%");
  wc.setZoomFactor(0.8);
  await check("host 80%");
  wc.setZoomFactor(1);
  w.setContentSize(820, 600);
  await check("compact");
  await btn("Focus mode");
  await check("focus");
  page.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  page.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await test('!document.querySelector(".sid-full")');
  w.setContentSize(1060, 650);
  await check("resized");
  w.setContentSize(1366, 768);
  await test("document.querySelector(\"[aria-label='Hide files']\")");
  await btn("Hide files");
  await check("files hidden");
  await btn("Show files");
  await btn("Theme");
  await visible(view, false);
  await btn("Theme");
  await visible(view, true);
  const prev = page.getZoomFactor();
  await btn("Zoom in");
  assert.ok(page.getZoomFactor() > prev);
  await check("manual zoom");
  await c(".sid-controls [aria-pressed]");
  await check("auto-fit");
  await c(".account-trigger");
  await visible(view, false);
  await c(".account-trigger");
  await visible(view, true);
  page.focus();
  for (const type of ["keyDown", "keyUp"])
    page.sendInputEvent({ type, keyCode: "K", modifiers: ["control"] });
  await test('document.querySelector("dialog[open]")');
  await visible(view, false);
  await js(
    'document.querySelector("dialog[open]").dispatchEvent(new Event("cancel",{cancelable:true}))',
  );
  await visible(view, true);
  await btn("New tab");
  const second = w.contentView.children.at(-1);
  assert.notEqual(second, view);
  await test(
    'document.querySelector(".sid-start[role=alert]")?.innerText.includes("503")',
  );
  await visible(view, false);
  await visible(second, false);
  await c(".sid-launch");
  await visible(second, true);
  await btn("Close tab 2");
  await visible(view, true);
  assert.equal(w.contentView.children.at(-1), view);
  await run(
    'document.querySelectorAll("[data-probe]").forEach(el=>el.remove())',
  );
  w.setContentSize(...initialSize);
  wc.setZoomFactor(initialZoom);
  await delay(400);
  console.log(
    "SIDH shortcuts, menu occlusion, second-tab HTTP 503 and retry passed",
  );
};
