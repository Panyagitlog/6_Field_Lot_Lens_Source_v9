// LectureFlow media proof on this computer, through Electron (excluded from packaged builds).
// Run: npx electron tests/desktop/lectureflow-media.cjs
// It proves the mechanism LectureFlow uses for Google Meet, without Google: a page asks for something to present
// (getDisplayMedia, as Meet does) and receives the presentation window, picture AND sound; the recorder records the
// "meeting" with the lecture sound; the recording is checked; a hidden view can be photographed.
// Real Meet, sign-in and what remote participants receive still need the manual test in the user guide.
const { app, protocol, session, BrowserWindow, WebContentsView, ipcMain } = require("electron");
const path = require("node:path"), fs = require("node:fs"), os = require("node:os");
protocol.registerSchemesAsPrivileged([{ scheme: "lfmedia", privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);
const M = require("../../electron/workspace/lf-media.cjs");
const Q = require("../../electron/workspace/lf-quality.cjs");
const { meetUrl, allowedPage } = require("../../electron/workspace/lf-meet.cjs");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lf-media-"));
app.setPath("userData", temp);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " – " + detail : "")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  try {
    check("Meet link rules", meetUrl("https://meet.google.com/abc-defg-hij") && !meetUrl("https://evil.example/abc-defg-hij") && allowedPage("https://accounts.google.com/x") && !allowedPage("https://example.com"), "accepts Meet and Google sign-in, refuses other sites");

    // 1. A sample lecture video made by Chromium itself: moving picture and a 440 Hz tone, 8 seconds.
    const maker = new BrowserWindow({ show: false, webPreferences: { session: M.protect(session.fromPartition("lf-test-make", { cache: false })), autoplayPolicy: "no-user-gesture-required", backgroundThrottling: false } });
    await maker.loadURL("lfmedia://app/probe.html");
    const made = await maker.webContents.executeJavaScript(`(async()=>{
      const c=document.createElement("canvas");c.width=640;c.height=360;const g=c.getContext("2d");let f=0;
      const draw=()=>{g.fillStyle="hsl("+(f*3%360)+",60%,40%)";g.fillRect(0,0,640,360);g.fillStyle="#fff";g.font="48px sans-serif";g.fillText("Lecture frame "+f++,40,190);};
      const t=setInterval(draw,33);draw();
      const ac=new AudioContext();await ac.resume();const o=ac.createOscillator();o.frequency.value=440;const d=ac.createMediaStreamDestination();o.connect(d);o.start();
      const s=new MediaStream([...c.captureStream(30).getVideoTracks(),...d.stream.getAudioTracks()]);
      const types=${JSON.stringify(Q.LIVE_TYPES)};const mime=types.find(x=>MediaRecorder.isTypeSupported(x));
      const r=new MediaRecorder(s,{mimeType:mime,videoBitsPerSecond:1500000});const parts=[];r.ondataavailable=e=>parts.push(e.data);
      r.start(1000);await new Promise(k=>setTimeout(k,8000));await new Promise(k=>{r.onstop=k;r.stop()});clearInterval(t);
      const b=new Uint8Array(await new Blob(parts).arrayBuffer());let bin="";for(let i=0;i<b.length;i+=32768)bin+=String.fromCharCode.apply(null,b.subarray(i,i+32768));
      return {mime,data:btoa(bin)};})()`, true);
    await M.shut(maker);
    const video = path.join(temp, "sample-lecture" + (made.mime.startsWith("video/mp4") ? ".mp4" : ".webm"));
    fs.writeFileSync(video, Buffer.from(made.data, "base64"));
    check("Sample lecture video created", fs.statSync(video).size > 10000, made.mime + ", " + (fs.statSync(video).size / 1024).toFixed(0) + " KB");

    // 2. Probe: Chromium opens the file like a viewer.
    const probe = M.createProbe({ BrowserWindow, session });
    const p = await probe(video);
    check("Video probe (duration, size, sound)", !p.error && p.duration > 6 && p.width === 640 && p.audio === true, JSON.stringify(p));

    // 3. Presentation window plays the lecture.
    const pres = M.createPresentation({ BrowserWindow, session, app });
    await pres.open({ show: true });
    await pres.load([{ path: video }], { autoNext: true, badge: "Prerecorded lecture · This session is recorded", opening: { title: "Test", text: "Opening" }, closing: { title: "Thanks" } });
    await pres.slide("opening");
    const r = await pres.play(0, 0);
    await sleep(2500);
    const st = await pres.status();
    check("Presentation plays the video", r.ok && st.time > 1.5 && !st.paused && st.state === "playing", "time " + st.time.toFixed(2) + " s, state " + st.state);

    // 4. The "meeting" page asks to present and receives the presentation window with its sound (Method A).
    const meetSes = M.protect(session.fromPartition("lf-test-meet", { cache: false }));
    meetSes.setPermissionRequestHandler((_w, perm, cb, d) => cb(perm === "display-capture" || (perm === "media" && !(d?.mediaTypes || []).length)));
    meetSes.setDisplayMediaRequestHandler((req, cb) => cb(req.audioRequested ? { video: pres.frame(), audio: pres.frame() } : { video: pres.frame() }), { useSystemPicker: false });
    const meet = new BrowserWindow({ show: false, width: 800, height: 500, webPreferences: { session: meetSes, autoplayPolicy: "no-user-gesture-required", backgroundThrottling: false } });
    await meet.loadURL("lfmedia://app/probe.html");
    const got = await meet.webContents.executeJavaScript(`(async()=>{
      let s;try{s=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});}catch(e){return {error:e.name+": "+e.message};}
      const v=document.createElement("video");v.muted=true;v.srcObject=s;document.body.appendChild(v);await v.play();
      let frames=0;(async()=>{const rd=new MediaStreamTrackProcessor({track:s.getVideoTracks()[0].clone()}).readable.getReader();const end=Date.now()+2000;while(Date.now()<end){const x=await Promise.race([rd.read(),new Promise(k=>setTimeout(()=>k({}),300))]);if(x.done)break;if(x.value){frames++;x.value.close()}}rd.cancel()})();
      const ac=new AudioContext();await ac.resume();const an=ac.createAnalyser();an.fftSize=2048;ac.createMediaStreamSource(s).connect(an);
      const buf=new Float32Array(an.fftSize);let peak=0;for(let i=0;i<20;i++){await new Promise(k=>setTimeout(k,100));an.getFloatTimeDomainData(buf);let sum=0;for(const x of buf)sum+=x*x;peak=Math.max(peak,Math.sqrt(sum/buf.length));}
      const set=s.getVideoTracks()[0].getSettings();window.__stream=s;
      return {video:s.getVideoTracks().length,audio:s.getAudioTracks().length,frames,width:set.width,height:set.height,rms:peak};})()`, true);
    if (got.error) check("Meeting page may ask to present", false, got.error);
    check("Meeting page receives the presentation picture", got.video === 1 && got.frames > 20, got.frames + " frames in 2 s at " + got.width + "×" + got.height);
    check("Meeting page receives the lecture SOUND (audible, not silent)", got.audio === 1 && got.rms > 0.01, "audio tracks " + got.audio + ", RMS level " + got.rms.toFixed(4));

    // 5. Recorder: meeting picture plus lecture sound, 8 seconds, then checks.
    const rec = M.createRecorder({ BrowserWindow, session, ipcMain, app });
    const plan = Q.plan({ resolution: "720p", fps: 30, limitMB: 500, ffmpeg: false }, 3600);
    const events = [];
    const info = await rec.start({ file: path.join(temp, "Google_Meet_Recording.mp4"), meetFrame: meet.webContents.mainFrame, lectureFrame: pres.frame(), plan, event: (e) => events.push(e) });
    check("Recorder started", info.ok, info.mime + ", " + info.width + "×" + info.height + ", sound sources " + info.audioSources);
    await sleep(8000);
    const segs = await rec.stop();
    const f = segs[0]?.path;
    const size = f && fs.existsSync(f) ? fs.statSync(f).size : 0;
    check("Recording file written", size > 20000, f ? path.basename(f) + ", " + (size / 1024).toFixed(0) + " KB" : "no file");
    if (f && /\.mp4$/.test(f)) { const b = M.mp4Info(f); check("Recording MP4 has video and sound tracks", b.ok && b.video && b.audio, JSON.stringify({ ok: b.ok, video: b.video, audio: b.audio, fragmented: b.fragmented })); }
    const v = f ? await probe(f) : { error: "missing" };
    check("Recording plays, with sound, about 8 s long", !v.error && v.audio === true && v.duration > 6, JSON.stringify(v));
    check("Recording bitrate respects the 500 MB per hour cap", size > 0 && (size * 8) / (v.duration || 8) < Q.budget(500, 3600).total * 1.35, ((size * 8) / (v.duration || 8) / 1e6).toFixed(2) + " Mbit/s; cap " + (Q.budget(500, 3600).total / 1e6).toFixed(2) + " Mbit/s (short recordings carry header overhead)");
    if (events.some((e) => e.type === "error")) check("Recorder errors", false, JSON.stringify(events.filter((e) => e.type === "error")));

    // 6. Screenshot of a hidden view (the meeting view is hidden while another application is open).
    const host = new BrowserWindow({ show: true, width: 900, height: 600 });
    const view = new WebContentsView({ webPreferences: { session: M.protect(session.fromPartition("lf-test-shot", { cache: false })), backgroundThrottling: false } });
    host.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    await view.webContents.loadURL("lfmedia://app/probe.html");
    await view.webContents.executeJavaScript("document.body.style.background='#aaffaa';document.body.innerHTML='<h1 style=\"font:40px sans-serif\">Meeting view</h1>'");
    view.setVisible(false);
    await sleep(500);
    const img = await view.webContents.capturePage(undefined, { stayHidden: true });
    const shot = path.join(temp, "Screenshot_001.png");
    if (!img.isEmpty()) fs.writeFileSync(shot, img.toPNG());
    check("Screenshot of the hidden meeting view", !img.isEmpty() && fs.statSync(shot).size > 1000, img.isEmpty() ? "empty picture" : img.getSize().width + "×" + img.getSize().height + ", " + fs.statSync(shot).size + " bytes");

    // 6b. Recording and screenshots of a meeting view that sits in a small panel box, then moves under the application page
    // at the full stage size (what LectureFlow does while a lecture runs). Four coloured quarters show any cropping.
    {
      const quarters = "document.body.style.margin=0;document.body.innerHTML=['#f00','#0f0','#00f','#ff0'].map((c,i)=>'<div style=\"position:fixed;width:50%;height:50%;background:'+c+';'+(i%2?'right':'left')+':0;'+(i<2?'top':'bottom')+':0\"></div>').join('')+'<div id=t style=\"position:fixed;left:45%;top:45%;font:20px sans-serif\">0</div>';let n=0;setInterval(()=>t.textContent=++n,100);0";
      const corners = (bmp, w, h) => { const px = (x, y) => { const i = (y * w + x) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]].map((c) => (c > 128 ? 1 : 0)).join(""); }; return [px(4, 4), px(w - 5, 4), px(4, h - 5), px(w - 5, h - 5)].join(" "); };
      const FULL = "100 010 001 110";
      const boxView = new WebContentsView({ webPreferences: { session: M.protect(session.fromPartition("lf-test-box", { cache: false })), backgroundThrottling: false } });
      const boxHost = new BrowserWindow({ show: true, width: 1000, height: 700, webPreferences: { backgroundThrottling: false } });
      await boxHost.loadURL("data:text/html,<body style='margin:0;height:100vh;background:%23333'>");
      boxHost.contentView.addChildView(boxView);
      boxView.setBounds({ x: 40, y: 60, width: 600, height: 340 });
      await boxView.webContents.loadURL("lfmedia://app/probe.html");
      await boxView.webContents.executeJavaScript(quarters);
      const rec2 = rec; // One recorder per application, as in LectureFlow.
      const plan2 = Q.plan({ resolution: "1080p", fps: 30, limitMB: 0, ffmpeg: false }, 3600);
      const info2 = await rec2.start({ file: path.join(temp, "Box_Recording.mp4"), meetFrame: boxView.webContents.mainFrame, lectureFrame: null, plan: plan2, event: () => {} });
      await sleep(2500);
      const page = await boxView.webContents.capturePage(undefined, { stayHidden: true });
      const snapBox = await rec2.snap("png");
      const imgBox = snapBox && require("electron").nativeImage.createFromBuffer(snapBox.buffer);
      check("Screenshot from the recorder while the meeting is in a small box: whole picture", imgBox && corners(imgBox.toBitmap(), imgBox.getSize().width, imgBox.getSize().height) === FULL, snapBox ? snapBox.width + "×" + snapBox.height + " (photographing the page instead gives " + page.getSize().width + "×" + page.getSize().height + ", quarters " + corners(page.toBitmap(), page.getSize().width, page.getSize().height) + ")" : "no frame");
      // Under the application page at the stage size (1920×1080 real pixels).
      const sf = require("electron").screen.getPrimaryDisplay().scaleFactor;
      boxHost.contentView.removeChildView(boxView); boxHost.contentView.addChildView(boxView, 0);
      boxView.setBounds({ x: 0, y: 0, width: Math.round(1920 / sf), height: Math.round(1080 / sf) });
      await sleep(2500);
      const snapStage = await rec2.snap("png");
      const imgStage = snapStage && require("electron").nativeImage.createFromBuffer(snapStage.buffer);
      check("Meeting under the application page is recorded at full size", imgStage && snapStage.width >= 1900 && corners(imgStage.toBitmap(), imgStage.getSize().width, imgStage.getSize().height) === FULL, snapStage ? snapStage.width + "×" + snapStage.height : "no frame");
      const segs2 = await rec2.stop();
      const v2 = segs2[0] ? await probe(segs2[0].path) : { error: "no file" };
      check("Recording keeps one exact size while the meeting view moves", !v2.error && v2.width === 1920 && v2.height === 1080 && info2.width === 1920, JSON.stringify({ width: v2.width, height: v2.height, duration: v2.duration, source: info2.source }));
      await M.shut(boxHost);
    }

    // 7. Reading the Meet page: the real detection script against copies of Meet's wording for each state.
    const L = require("../../electron/workspace/lf-meet.cjs");
    const reader = new BrowserWindow({ show: false, webPreferences: { session: M.protect(session.fromPartition("lf-test-read", { cache: false })) } });
    await reader.loadURL("lfmedia://app/probe.html");
    const read = async (html) => { await reader.webContents.executeJavaScript("document.body.innerHTML=" + JSON.stringify(html) + ";0"); return reader.webContents.executeJavaScript("(()=>{const location={hostname:'meet.google.com',href:'https://meet.google.com/phd-anks-xkm'};return " + L.script(L._page.meetState) + "})()"); };
    const pages = [
      ["denied", "<h1>You can\u2019t join this video call</h1><button>Return to home screen</button><p>Your meeting is safe. No one can join a meeting unless invited or admitted by the host</p>"],
      ["prejoin", "<div>Ready to join?</div><button aria-label='Turn off microphone (ctrl + d)'>m</button><button>Ask to join</button>"],
      ["waiting", "<div>Asking to be let in\u2026</div><div>You\u2019ll join the call when someone lets you in</div>"],
      ["invalid", "<div>Check your meeting code</div><button>Return to home screen</button>"],
      ["signin", "<div>To join this call, sign in</div><button>Sign in</button>"],
      ["incall", "<button aria-label='Leave call'>x</button><button aria-label='Show everyone'>7</button><div>You are presenting</div>"],
    ];
    for (const [want, html] of pages) {
      const s = await read(html);
      check("Meet page reading: " + want, s.state === want && (want !== "incall" || (s.presenting === true && s.count === 7)), JSON.stringify(s));
    }
    // Zoom web client wording (app.zoom.us/wc), read by the same entry point.
    const readZoom = async (html) => { await reader.webContents.executeJavaScript("document.body.innerHTML=" + JSON.stringify(html) + ";0"); return reader.webContents.executeJavaScript("(()=>{const location={hostname:'app.zoom.us',pathname:'/wc/81234567890/join',href:'https://app.zoom.us/wc/81234567890/join'};return " + L.script(L._page.meetState) + "})()"); };
    const zoomPages = [
      ["prejoin", "<input value='Trainer Bot' id='input-for-name' placeholder='Your Name'><button>Mute</button><button>Stop Video</button><button>Join</button>"],
      ["waiting", "<div>Please wait, the meeting host will let you in soon.</div>"],
      ["invalid", "<div>Invalid meeting ID. Please check and try again.</div>"],
      ["ended", "<div>This meeting has been ended by host</div>"],
      ["signin", "<div>This meeting is for authorized attendees only. Sign in to join</div>"],
      ["incall", "<button aria-label='open the participants list pane,[5] particpants'>Participants 5</button><button>Stop Share</button><button aria-label='Leave'>Leave</button>"],
    ];
    for (const [want, html] of zoomPages) {
      const s = await readZoom(html);
      check("Zoom page reading: " + want, s.state === want && (want !== "incall" || (s.presenting === true && s.count === 5)), JSON.stringify(s));
    }
    // Zoom join: preserves the name, keeps the microphone and camera off, presses Join.
    await reader.webContents.executeJavaScript("document.body.innerHTML=\"<input value='Trainer Bot' id='input-for-name' placeholder='Your Name'><button onclick=\\\"this.textContent='Unmute'\\\">Mute</button><button onclick=\\\"this.textContent='Start Video'\\\">Stop Video</button><button onclick=\\\"window.joined=document.getElementById('input-for-name').value\\\">Join</button>\";0");
    const zj = await reader.webContents.executeJavaScript("(()=>{const location={hostname:'app.zoom.us',pathname:'/wc/1/join'};return " + L.script(L._page.meetJoin, { mic: false, camera: false, name: "Trainer Bot" }) + "})()");
    const zjDone = await reader.webContents.executeJavaScript("({joined:window.joined,buttons:[...document.querySelectorAll('button')].map(b=>b.textContent)})");
    check("Zoom join: name preserved, microphone and camera off, Join pressed", zj.ok && zjDone.joined === "Trainer Bot" && zjDone.buttons.includes("Unmute") && zjDone.buttons.includes("Start Video"), JSON.stringify({ zj, zjDone }));
    check("Zoom links", L.platform("https://us05web.zoom.us/j/81234567890?pwd=abc") === "zoom" && L.zoomWeb("https://us05web.zoom.us/j/81234567890?pwd=abc") === "https://us05web.zoom.us/j/81234567890?pwd=abc" && !L.meetingUrl("https://zoom.evil.com/j/81234567890") && L.allowedPage("https://app.zoom.us/wc/1/join"), "Zoom invitations retain their original host and parameters");
    await M.shut(reader);

    const t = M.findTools("");
    check("FFmpeg on this computer (optional)", true, t.ffmpeg ? t.version : "not installed: the size-limited final encode and conversions are off until it is installed");
    pres.close(); await M.shut(meet); await M.shut(host);
  } catch (e) {
    check("Unexpected error", false, (e && (e.stack || e.message)) || JSON.stringify(e) || String(e));
  }
  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(temp, "results.json"), JSON.stringify(results, null, 2));
  console.log("\n" + (results.length - failed.length) + " of " + results.length + " checks passed. Files: " + temp);
  app.exit(failed.length ? 1 : 0);
});
