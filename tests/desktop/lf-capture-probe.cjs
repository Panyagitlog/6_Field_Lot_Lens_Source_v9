// Experiment: how a WebContentsView is photographed / frame-captured in each placement, on this computer.
// Run: npx electron tests/desktop/lf-capture-probe.cjs
const { app, BrowserWindow, WebContentsView, session, screen, protocol } = require("electron");
protocol.registerSchemesAsPrivileged([{ scheme: "probe", privileges: { standard: true, secure: true } }]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGE = (`<style>html,body{margin:0;height:100%}div{position:fixed;width:50%;height:50%}</style>
<div style="left:0;top:0;background:#f00"></div><div style="right:0;top:0;background:#0f0"></div><div style="left:0;bottom:0;background:#00f"></div><div style="right:0;bottom:0;background:#ff0"></div>`);
function corners(img) {
  const { width, height } = img.getSize(), bmp = img.toBitmap(); // BGRA
  const px = (x, y) => { const i = (y * width + x) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]].map((v) => (v > 128 ? 1 : 0)).join(""); };
  const m = 4;
  const got = [px(m, m), px(width - m, m), px(m, height - m), px(width - m, height - m)];
  return { width, height, ok: got.join() === "100,010,001,110", got: got.join(" ") };
}
app.whenReady().then(async () => {
  const sf = screen.getPrimaryDisplay().scaleFactor;
  console.log("scaleFactor", sf);
  const win = new BrowserWindow({ width: 1200, height: 800, show: true, webPreferences: { backgroundThrottling: false } });
  await win.loadURL("data:text/html,<body style='background:#333;margin:0;height:100vh'>");
  for (const p of ["probe", "probe-rec"]) session.fromPartition(p).protocol.handle("probe", (r) => new Response(r.url.includes("grid") ? PAGE : "<body>", { headers: { "content-type": "text/html" } }));
  const ses = session.fromPartition("probe");
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(true));
  const view = new WebContentsView({ webPreferences: { session: ses, backgroundThrottling: false } });
  win.contentView.addChildView(view);
  await view.webContents.loadURL("probe://app/grid");
  view.setBounds({ x: 50, y: 60, width: 600, height: 340 });
  // A capturing page (stands in for the recorder) in another window.
  const recSes = session.fromPartition("probe-rec");
  recSes.setPermissionRequestHandler((_w, _p, cb) => cb(true));
  recSes.setDisplayMediaRequestHandler((_r, cb) => cb({ video: view.webContents.mainFrame }), { useSystemPicker: false });
  const rec = new BrowserWindow({ show: false, webPreferences: { session: recSes, backgroundThrottling: false } });
  await rec.loadURL("probe://app/blank");
  console.log("start", await rec.webContents.executeJavaScript(`(async()=>{try{window.s=await navigator.mediaDevices.getDisplayMedia({video:{width:{ideal:1920,max:1920},height:{ideal:1080,max:1080},frameRate:{ideal:30}}});
    window.rd=new MediaStreamTrackProcessor({track:s.getVideoTracks()[0]}).readable.getReader();return s.getVideoTracks()[0].getSettings()}catch(e){return e.name+': '+e.message}})()`, true));
  const frame = async () => rec.webContents.executeJavaScript(`(async()=>{const t=s.getVideoTracks()[0];if(t.readyState!=="live")return "track "+t.readyState;let f=null;const end=Date.now()+1500;let n=0;window.pend=window.pend||null;
    while(Date.now()<end){if(!pend)pend=rd.read();const x=await Promise.race([pend,new Promise(k=>setTimeout(()=>k(null),200))]);if(!x)continue;pend=null;if(x.value){n++;if(f)f.close();f=x.value}}
    if(!f)return "no frames";const c=new OffscreenCanvas(f.displayWidth,f.displayHeight),g=c.getContext("2d");g.drawImage(f,0,0);const w=f.displayWidth,h=f.displayHeight;f.close();
    const p=(x,y)=>Array.from(g.getImageData(x,y,1,1).data.slice(0,3)).map(v=>v>128?1:0).join("");const m=4;const got=[p(m,m),p(w-m,m),p(m,h-m),p(w-m,h-m)];
    return {width:w,height:h,ok:got.join()==="100,010,001,110",got:got.join(" ")}})()`, true);
  const big = { width: Math.round(1920 / sf), height: Math.round(1080 / sf) };
  const under = (w, h) => { win.contentView.removeChildView(view); win.contentView.addChildView(view, 0); view.setVisible(true); view.setBounds({ x: 0, y: 0, width: w, height: h }); };
  const cases = [
    ["box 600x340 visible", () => { view.setVisible(true); view.setBounds({ x: 50, y: 60, width: 600, height: 340 }); }],
    ["hidden setVisible(false) 1280x800", () => { view.setBounds({ x: 0, y: 0, width: 1280, height: 800 }); view.setVisible(false); }],
    ["under main UI 1920x1080px", () => under(big.width, big.height)],
    ["back on top in box", () => { win.contentView.removeChildView(view); win.contentView.addChildView(view); view.setVisible(true); view.setBounds({ x: 50, y: 60, width: 600, height: 340 }); }],
    ["box again", () => { view.setVisible(true); view.setBounds({ x: 50, y: 60, width: 600, height: 340 }); }],
    ["minimized, under main UI", () => { under(big.width, big.height); win.minimize(); }],
    ["restored, full window visible", () => { win.restore(); const [w, h] = win.getContentSize(); view.setVisible(true); view.setBounds({ x: 0, y: 0, width: w, height: h }); }],
  ];
  for (const [name, setup] of cases) {
    setup();
    await sleep(1500);
    let shot;
    try { const img = await view.webContents.capturePage(undefined, { stayHidden: true }); shot = img.isEmpty() ? "empty" : corners(img); } catch (e) { shot = "error " + e.message; }
    let fr;
    try { fr = await frame(); } catch (e) { fr = "error " + e.message; }
    console.log(name.padEnd(44), "capturePage", JSON.stringify(shot), "| stream", JSON.stringify(fr));
  }
  app.quit();
});
