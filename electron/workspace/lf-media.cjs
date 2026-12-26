"use strict";
// LectureFlow media: the presentation window that Google Meet presents, the recorder, recording checks and FFmpeg.
//
// Presenting: when Meet asks for something to present (getDisplayMedia), lf-meet.cjs answers with the main frame of
// the presentation window for picture AND sound. Participants therefore receive exactly this window and its audio,
// like a shared browser tab, with no screen capture and no mirror effect.
// Recording: a hidden local page captures the Meet view (picture and the sound of the meeting) and the sound of the
// presentation, mixes both sounds and records with MediaRecorder. Bytes go straight to disk in small pieces.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const os = require("node:os");
const { Readable } = require("node:stream");
const Q = require("./lf-quality.cjs");

const SCHEME = "lfmedia";
const VIDEO = ["mp4", "m4v", "mov", "mkv", "webm", "avi"];
// Chromium decides by content; these types let it try. AVI is not decoded by Chromium and needs a conversion.
const MIME = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", mkv: "video/webm", webm: "video/webm", avi: "video/x-msvideo", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const grants = new Map();
/** A one-off address for a file the operator chose. Only granted files can be loaded by LectureFlow pages. */
function grant(file) {
  for (const [t, f] of grants) if (f === file) return SCHEME + "://file/" + t;
  const t = crypto.randomBytes(12).toString("hex");
  grants.set(t, file);
  return SCHEME + "://file/" + t;
}
async function serveFile(file, req) {
  const st = await fsp.stat(file);
  const size = st.size, type = MIME[path.extname(file).slice(1).toLowerCase()] || "application/octet-stream";
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") || "");
  const head = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status: 206, headers: { ...head, "Content-Range": "bytes " + start + "-" + end + "/" + size, "Content-Length": String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...head, "Content-Length": String(size) } });
}
const CSP = "default-src 'none'; media-src lfmedia: blob: mediastream:; img-src lfmedia: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";
const html = (body) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CSP } });

// Pages. They use no remote content and no Node; the presentation page shows only the lecture.
const PRESENT = `<!doctype html><html><head><meta charset="utf-8"><title>LectureFlow presentation</title><style>
html,body{margin:0;height:100%;background:#000;overflow:hidden;font-family:Segoe UI,Inter,Arial,sans-serif}
video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000}
#slide{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:radial-gradient(circle at 30% 20%,#1d3b2b,#08130d 70%);color:#eafff0;padding:6vh 8vw;box-sizing:border-box}
#slide h1{font-size:5.2vh;margin:0 0 2vh;color:#aaffaa;font-weight:700}#slide p{font-size:2.8vh;margin:.6vh 0;opacity:.92;max-width:80vw}
#slide .notice{margin-top:4vh;font-size:2.3vh;border:1px solid #aaffaa66;border-radius:1.2vh;padding:1.4vh 2.4vh;background:#aaffaa14}
#badge{position:absolute;left:1.4vh;bottom:1.4vh;font-size:1.6vh;color:#eafff0;background:#000a;border:1px solid #aaffaa55;border-radius:1vh;padding:.6vh 1.2vh}
.hide{display:none!important}</style></head><body>
<video id="v" playsinline preload="auto"></video>
<div id="slide"><h1 id="t"></h1><p id="s"></p><div class="notice" id="n"></div></div><div id="badge" class="hide"></div>
<script>
const v=document.getElementById("v"),slide=document.getElementById("slide"),badge=document.getElementById("badge");
const LF=window.LF={list:[],i:0,meta:{},state:"idle",shown:"",error:"",
 load(list,meta){this.list=list;this.meta=meta||{};this.i=0;this.state="loaded";badge.textContent=this.meta.badge||"";badge.classList.toggle("hide",!this.meta.badge);return true},
 slide(kind){const m=this.meta[kind]||{};document.getElementById("t").textContent=m.title||"";document.getElementById("s").textContent=m.text||"";const n=document.getElementById("n");n.textContent=m.notice||"";n.classList.toggle("hide",!m.notice);slide.classList.remove("hide");v.classList.add("hide");this.shown=kind;if(kind!=="none"){v.pause()}return true},
 async play(i,at){if(!this.list[i])return{error:"No video at position "+(i+1)};this.i=i;this.error="";const want=this.list[i].url;if(v.getAttribute("src")!==want){v.src=want;await new Promise((ok,no)=>{v.onloadedmetadata=ok;v.onerror=()=>no(Error("decode"));setTimeout(()=>no(Error("timeout")),20000)}).catch(e=>{this.error=e.message})}if(this.error){this.state="error";return{error:this.error}}
  if(at)v.currentTime=Math.min(at,(v.duration||at)-0.5);slide.classList.add("hide");v.classList.remove("hide");this.shown="video";try{await v.play();this.state="playing";return{ok:true}}catch(e){this.state="error";this.error=e.message;return{error:e.message}}},
 pause(){v.pause();this.state="paused";return true},async resume(){await v.play();this.state="playing";return true},
 seek(t){v.currentTime=Math.max(0,t);return true},rate(r){v.playbackRate=r;return true},volume(x){v.volume=Math.max(0,Math.min(1,x));return true},
 stop(){v.pause();this.state="stopped";return true},
 status(){return{state:this.state,index:this.i,count:this.list.length,time:v.currentTime||0,duration:isFinite(v.duration)?v.duration:0,paused:v.paused,ended:v.ended,ready:v.readyState,error:this.error||(v.error?("media error "+v.error.code):""),slide:this.shown,volume:v.volume,rate:v.playbackRate}}};
v.addEventListener("ended",()=>{if(LF.meta.autoNext&&LF.i+1<LF.list.length)LF.play(LF.i+1,0);else{LF.state="finished"}});
v.addEventListener("error",()=>{LF.state="error";LF.error="media error "+(v.error&&v.error.code)});
</script></body></html>`;

const RECORDER = `<!doctype html><html><head><meta charset="utf-8"><title>LectureFlow recorder</title></head><body><script>
let rec=null,seg=0,streams=[],ctx=null,timer=0,opts=null,stopping=null,mime="",last=null,gen=null,frames=0,nodes={},mic=null,gateTimer=0,gate={on:false,floor:0.03,open:0.004};
// Speaker voice only: speech band filters, presence lift, levelling, and a gate that closes between words so
// fans, traffic and room noise stay out. Chromium's own noise suppression (and voice isolation on Strong) runs first.
const GATE={off:null,standard:{floor:0.03,open:0.0035},strong:{floor:0.008,open:0.006}};
function voice(level){if(level==="off")return[];const hp=ctx.createBiquadFilter();hp.type="highpass";hp.frequency.value=level==="strong"?120:85;hp.Q.value=0.7;
 const lp=ctx.createBiquadFilter();lp.type="lowpass";lp.frequency.value=level==="strong"?7500:11000;const pk=ctx.createBiquadFilter();pk.type="peaking";pk.frequency.value=3000;pk.Q.value=1;pk.gain.value=3;
 const cp=ctx.createDynamicsCompressor();cp.threshold.value=-24;cp.ratio.value=3;cp.knee.value=12;cp.attack.value=0.005;cp.release.value=0.2;
 const an=ctx.createAnalyser();an.fftSize=512;const g=ctx.createGain();Object.assign(gate,GATE[level],{on:true});const b=new Float32Array(an.fftSize);
 clearInterval(gateTimer);gateTimer=setInterval(()=>{an.getFloatTimeDomainData(b);let s=0;for(const x of b)s+=x*x;const rms=Math.sqrt(s/b.length),open=!gate.on||rms>gate.open;g.gain.setTargetAtTime(open?1:gate.floor,ctx.currentTime,open?0.01:0.15)},20);
 return[hp,lp,pk,cp,an,g]}
function add(name,stream,chain){const src=ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));const g=ctx.createGain();g.gain.value=opts.gains&&opts.gains[name]!=null?opts.gains[name]:1;
 const an=ctx.createAnalyser();an.fftSize=1024;let node=src;for(const n of chain||[]){node.connect(n);node=n}node.connect(g);g.connect(an);g.connect(dest);nodes[name]={g,an}}
let dest=null;
// The meeting picture changes size when the operator moves it (panel, full screen, off screen). Every frame is drawn onto
// a canvas of exactly the recording size (letterboxed, high-quality scaling), so the file keeps one sharp size throughout.
function fixed(track,W,H){const proc=new MediaStreamTrackProcessor({track});gen=new MediaStreamTrackGenerator({kind:"video"});
 const cv=new OffscreenCanvas(W,H),g=cv.getContext("2d",{alpha:false});g.imageSmoothingEnabled=true;g.imageSmoothingQuality="high";const wr=gen.writable.getWriter();
 (async()=>{const rd=proc.readable.getReader();for(;;){let x;try{x=await rd.read()}catch{break}if(x.done)break;const f=x.value;frames++;
  const fw=f.displayWidth,fh=f.displayHeight,k=Math.min(W/fw,H/fh),dw=Math.round(fw*k),dh=Math.round(fh*k);
  g.fillStyle="#000";g.fillRect(0,0,W,H);g.drawImage(f,(W-dw)>>1,(H-dh)>>1,dw,dh);
  if(last)last.close();last=f;
  const nf=new VideoFrame(cv,{timestamp:f.timestamp});try{await wr.write(nf)}catch{nf.close();break}}})();
 return gen}
async function grab(audio){return navigator.mediaDevices.getDisplayMedia({video:{width:{ideal:opts.width,max:opts.width},height:{ideal:opts.height,max:opts.height},frameRate:{ideal:opts.fps,max:opts.fps}},audio})}
function begin(out){seg++;const r=new MediaRecorder(out,{mimeType:mime,videoBitsPerSecond:opts.video,audioBitsPerSecond:opts.audio});const n=seg;
 r.ondataavailable=async e=>{if(e.data&&e.data.size)lfRec.chunk(n,new Uint8Array(await e.data.arrayBuffer()))};
 r.onstop=()=>{lfRec.event({type:"segment-end",seg:n,at:Date.now()});if(r.__done)r.__done()};
 r.onerror=e=>lfRec.event({type:"error",message:String(e.error&&e.error.message||"recorder error")});
 r.start(2000);lfRec.event({type:"segment-start",seg:n,at:Date.now(),mime});return r}
window.REC={async start(o){opts=o;mime=o.types.find(t=>MediaRecorder.isTypeSupported(t))||"";if(!mime)return{error:"This engine cannot record video."};
 const meet=await grab(true);streams.push(meet);let lecture=null;
 if(o.lecture){try{lecture=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});streams.push(lecture);lecture.getVideoTracks().forEach(t=>t.stop())}catch(e){lfRec.event({type:"warning",message:"Lecture sound could not be added: "+e.message})}}
 ctx=new AudioContext({sampleRate:48000});await ctx.resume();dest=ctx.createMediaStreamDestination();nodes={};
 if(meet.getAudioTracks().length)add("meet",meet);
 if(lecture&&lecture.getAudioTracks().length)add("lecture",lecture);
 if(o.mic){try{mic=await navigator.mediaDevices.getUserMedia({audio:{deviceId:o.mic.device?{exact:o.mic.device}:undefined,channelCount:1,sampleRate:48000,echoCancellation:true,autoGainControl:true,noiseSuppression:o.mic.noise!=="off",voiceIsolation:o.mic.noise==="strong"}});streams.push(mic);add("mic",mic,voice(o.mic.noise))}catch(e){lfRec.event({type:"warning",message:"The microphone could not be added to the recording: "+e.message})}}
 const sources=Object.keys(nodes).length;
 const out=new MediaStream([fixed(meet.getVideoTracks()[0],o.width,o.height),...dest.stream.getAudioTracks()]);
 meet.getVideoTracks()[0].addEventListener("ended",()=>lfRec.event({type:"error",message:"The meeting picture ended."}));
 rec=begin(out);
 if(o.segmentMin>0)timer=setInterval(()=>{const old=rec;old.stop();rec=begin(out)},o.segmentMin*60000);
 const st=meet.getVideoTracks()[0].getSettings();return{ok:true,mime,width:o.width,height:o.height,source:st.width+"x"+st.height,fps:st.frameRate,audioSources:sources,micAudio:!!nodes.mic,meetAudio:meet.getAudioTracks().length>0,lectureAudio:!!(lecture&&lecture.getAudioTracks().length)}},
 gain(name,v){const n=nodes[name];if(!n)return false;n.g.gain.setTargetAtTime(Math.max(0,Math.min(2,v)),ctx.currentTime,0.05);return true},
 async noise(level){if(!mic)return false;const t=mic.getAudioTracks()[0];try{await t.applyConstraints({noiseSuppression:level!=="off",voiceIsolation:level==="strong",echoCancellation:true,autoGainControl:true})}catch{}if(level==="off")gate.on=false;else Object.assign(gate,GATE[level],{on:true});return true},
 levels(){const out={};for(const k in nodes){const a=nodes[k].an,b=new Float32Array(a.fftSize);a.getFloatTimeDomainData(b);let s=0,p=0;for(const x of b){s+=x*x;p=Math.max(p,Math.abs(x))}out[k]={rms:Math.sqrt(s/b.length),peak:p,gain:nodes[k].g.gain.value}}return out},
 async stop(){clearInterval(timer);clearInterval(gateTimer);mic=null;if(!rec)return{ok:true};const r=rec;rec=null;await new Promise(ok=>{r.__done=ok;r.requestData();r.stop();setTimeout(ok,8000)});streams.forEach(s=>s.getTracks().forEach(t=>t.stop()));if(gen)gen.stop();if(last){last.close();last=null}try{await ctx.close()}catch{};return{ok:true}},
 // The newest meeting frame at its own full size, as a picture. Used for screenshots while recording: photographing the
 // page during a capture returns only part of it on scaled displays (Chromium draws captured pages at a higher scale).
 async snap(type,quality){if(!last)return null;const c=new OffscreenCanvas(last.displayWidth,last.displayHeight);c.getContext("2d").drawImage(last,0,0);
  const b=await c.convertToBlob({type,quality});return await new Promise(ok=>{const r=new FileReader();r.onload=()=>ok({data:String(r.result).split(",")[1],width:c.width,height:c.height});r.readAsDataURL(b)})},
 state(){return{recording:!!rec&&rec.state==="recording",seg,frames}}};
</script></body></html>`;

const PROBE = `<!doctype html><html><head><meta charset="utf-8"></head><body><video id="v" muted preload="metadata"></video><script>
window.probe=(u)=>new Promise(ok=>{const v=document.getElementById("v");let done=false;const end=(r)=>{if(!done){done=true;ok(r)}};
 v.onerror=()=>end({error:"Chromium cannot decode this file"+(v.error?" (code "+v.error.code+")":"")});
 v.onloadedmetadata=async()=>{let d=v.duration;if(!isFinite(d)){v.currentTime=1e9;await new Promise(r=>{v.ontimeupdate=r;setTimeout(r,4000)});d=v.duration;v.currentTime=0}
  let audio=null;try{const s=v.captureStream();await new Promise(r=>setTimeout(r,300));audio=s.getAudioTracks().length>0}catch{}
  try{await v.play();await new Promise(r=>setTimeout(r,700));v.pause()}catch{}
  end({duration:isFinite(d)?d:0,width:v.videoWidth,height:v.videoHeight,audio,decoded:v.webkitDecodedFrameCount||0,audioBytes:v.webkitAudioDecodedByteCount||0})};
 setTimeout(()=>end({error:"The file did not open in time."}),30000);v.src=u});
</script></body></html>`;

const PLAYER = `<!doctype html><html><head><meta charset="utf-8"><title>LectureFlow recording</title><style>html,body{margin:0;height:100%;background:#000}video{width:100%;height:100%}</style></head><body><video id="v" controls autoplay></video><script>document.getElementById("v").src=decodeURIComponent(location.hash.slice(1))</script></body></html>`;

/** Serve LectureFlow pages and granted files in a session. */
function protect(ses) {
  if (ses.__lfmedia) return ses;
  ses.__lfmedia = true;
  ses.protocol.handle(SCHEME, async (req) => {
    const u = new URL(req.url);
    if (u.host === "app") return html({ "/present.html": PRESENT, "/rec.html": RECORDER, "/probe.html": PROBE, "/player.html": PLAYER }[u.pathname] || "Not found");
    if (u.host === "file") { const f = grants.get(u.pathname.slice(1)); if (!f) return new Response("Not allowed", { status: 403 }); try { return await serveFile(f, req); } catch { return new Response("Missing", { status: 404 }); } }
    return new Response("Not found", { status: 404 });
  });
  // These pages never reach the internet.
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(d.url.startsWith(SCHEME + ":") || d.url.startsWith("blob:") || d.url.startsWith("data:") || d.url.startsWith("devtools:")) }));
  return ses;
}

/** Read MP4/MOV boxes: tracks (video/sound), size of the picture and the declared duration. No decoding. */
function mp4Info(file) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, head = Buffer.alloc(16);
    let pos = 0, moov = null;
    while (pos + 8 <= size) {
      fs.readSync(fd, head, 0, 16, pos);
      let len = head.readUInt32BE(0), hdr = 8;
      const type = head.toString("latin1", 4, 8);
      if (len === 1) { len = Number(head.readBigUInt64BE(8)); hdr = 16; } else if (len === 0) len = size - pos;
      if (len < hdr) break;
      if (type === "moov") { if (len > 64 * 1048576) break; moov = Buffer.alloc(len - hdr); fs.readSync(fd, moov, 0, moov.length, pos + hdr); break; }
      pos += len;
    }
    if (!moov) return { ok: false, error: "No movie header was found. The file is damaged or not finished." };
    const boxes = (b) => { const out = []; for (let p = 0; p + 8 <= b.length;) { let l = b.readUInt32BE(p), h = 8; if (l === 1) { l = Number(b.readBigUInt64BE(p + 8)); h = 16; } if (l < h || p + l > b.length) break; out.push([b.toString("latin1", p + 4, p + 8), b.subarray(p + h, p + l)]); p += l; } return out; };
    const top = boxes(moov), tracks = [];
    let duration = 0;
    const mvhd = top.find((x) => x[0] === "mvhd")?.[1];
    if (mvhd) { const v1 = mvhd[0] === 1, ts = v1 ? mvhd.readUInt32BE(20) : mvhd.readUInt32BE(12), d = v1 ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16); duration = ts ? d / ts : 0; }
    const mehd = boxes(top.find((x) => x[0] === "mvex")?.[1] || Buffer.alloc(0)).find((x) => x[0] === "mehd")?.[1];
    for (const [t, b] of top) {
      if (t !== "trak") continue;
      const kids = boxes(b), tkhd = kids.find((x) => x[0] === "tkhd")?.[1], mdia = boxes(kids.find((x) => x[0] === "mdia")?.[1] || Buffer.alloc(0));
      const hdlr = mdia.find((x) => x[0] === "hdlr")?.[1];
      tracks.push({ kind: hdlr ? hdlr.toString("latin1", 8, 12) : "?", width: tkhd ? tkhd.readUInt32BE(tkhd.length - 8) / 65536 : 0, height: tkhd ? tkhd.readUInt32BE(tkhd.length - 4) / 65536 : 0 });
    }
    return { ok: true, fragmented: !!mehd || top.some((x) => x[0] === "mvex"), duration, video: tracks.some((t) => t.kind === "vide"), audio: tracks.some((t) => t.kind === "soun"), tracks };
  } finally { fs.closeSync(fd); }
}

let tools = null;
/** FFmpeg and FFprobe: from the configured folder, or from PATH. Checked once per run of the application. */
function findTools(folder = "") {
  if (tools && tools.folder === folder) return tools;
  const exe = (n) => (process.platform === "win32" ? n + ".exe" : n);
  const pick = (n) => {
    if (folder) { const f = path.join(folder, exe(n)); return fs.existsSync(f) ? f : ""; }
    const r = spawnSync(process.platform === "win32" ? "where" : "which", [n], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    return r.status === 0 ? r.stdout.split(/\r?\n/).find(Boolean) || "" : "";
  };
  const ffmpeg = pick("ffmpeg"), ffprobe = pick("ffprobe");
  let version = "";
  if (ffmpeg) { const r = spawnSync(ffmpeg, ["-hide_banner", "-version"], { encoding: "utf8", windowsHide: true, timeout: 8000 }); version = (r.stdout || "").split("\n")[0].trim(); }
  tools = { folder, ffmpeg: version ? ffmpeg : "", ffprobe, version, encoders: null };
  return tools;
}
/** Encoders that really work on this computer (a hardware encoder can be listed but have no driver). */
function workingEncoders(t = tools) {
  if (!t?.ffmpeg) return [];
  if (t.encoders) return t.encoders;
  const list = spawnSync(t.ffmpeg, ["-hide_banner", "-encoders"], { encoding: "utf8", windowsHide: true, timeout: 10000 }).stdout || "";
  const ok = [];
  for (const e of [...Q.ENCODERS.hevc, ...Q.ENCODERS.h264]) {
    if (!new RegExp("\\s" + e + "\\s").test(list)) continue;
    const r = spawnSync(t.ffmpeg, ["-hide_banner", "-nostdin", "-f", "lavfi", "-i", "color=c=black:s=640x360:d=1", "-frames:v", "10", "-c:v", e, "-f", "null", "-"], { windowsHide: true, timeout: 20000 });
    if (r.status === 0) ok.push(e);
  }
  return (t.encoders = ok);
}
function ffprobe(file, t = tools) {
  if (!t?.ffprobe) return null;
  const r = spawnSync(t.ffprobe, ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate", "-of", "json", file], { encoding: "utf8", windowsHide: true, timeout: 60000 });
  if (r.status !== 0) return { ok: false, error: (r.stderr || "FFprobe could not read the file").trim().slice(0, 300) };
  try {
    const j = JSON.parse(r.stdout), v = j.streams.find((s) => s.codec_type === "video"), a = j.streams.find((s) => s.codec_type === "audio");
    const [n, d] = String(v?.avg_frame_rate || "0/1").split("/").map(Number);
    return { ok: true, duration: Number(j.format?.duration) || 0, video: !!v, audio: !!a, width: v?.width || 0, height: v?.height || 0, fps: d ? n / d : 0, codec: v?.codec_name || "", audioCodec: a?.codec_name || "" };
  } catch { return { ok: false, error: "FFprobe gave an unreadable answer." }; }
}
/** Run FFmpeg passes with progress; the processor stays usable for the meeting (lower priority). */
function runFfmpeg(args, { seconds = 0, progress = () => {}, signal } = {}) {
  return new Promise((ok, no) => {
    const p = spawn(tools.ffmpeg, args, { windowsHide: true });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* Not allowed: runs at normal priority. */ }
    let err = "";
    p.stderr.on("data", (d) => { const s = d.toString(); err = (err + s).slice(-4000); const m = /time=(\d+):(\d+):(\d+\.\d+)/.exec(s); if (m && seconds) progress(Math.min(1, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / seconds)); });
    signal?.addEventListener("abort", () => p.kill());
    p.on("error", no);
    p.on("close", (code) => (code === 0 ? ok() : no(Error("FFmpeg stopped (" + code + "): " + err.split("\n").filter(Boolean).slice(-2).join(" ")))));
  });
}
/**
 * Encode a finished recording to fit the size limit. The original stays until the new file is checked.
 * Returns { path, size, encoder } or throws.
 */
async function fitSize({ input, output, plan, seconds, codec = "hevc", progress, signal }) {
  const enc = workingEncoders();
  const order = codec === "h264" ? Q.ENCODERS.h264 : [...Q.ENCODERS.hevc, ...Q.ENCODERS.h264];
  const encoder = order.find((e) => enc.includes(e));
  if (!encoder) throw Error("FFmpeg has no usable H.264 or HEVC encoder.");
  let video = plan.final.video;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const passlog = path.join(os.tmpdir(), "lf-pass-" + crypto.randomBytes(4).toString("hex"));
    const passes = Q.encodeArgs({ input, output, encoder, video, audio: plan.final.audio, width: plan.width, height: plan.height, fps: plan.fps, passlog });
    try {
      for (let i = 0; i < passes.length; i++) await runFfmpeg(passes[i], { seconds, signal, progress: (p) => progress?.((i + p) / passes.length * (attempt === 1 ? 1 : 1)) });
    } finally { for (const f of fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith(path.basename(passlog)))) fs.rmSync(path.join(os.tmpdir(), f), { force: true }); }
    const size = fs.statSync(output).size;
    if (size <= plan.final.limitBytes) return { path: output, size, encoder, video };
    video = Math.floor(video * (plan.final.limitBytes / size) * 0.93); // Hardware encoders drift: once more, lower.
  }
  throw Error("The encoded file is still larger than the size limit.");
}

/** The presentation window: only the lecture. Meet presents it; the operator may watch it. */
function createPresentation({ BrowserWindow, session, app, title = "LectureFlow – Presentation" }) {
  let win = null;
  const ses = () => protect(session.fromPartition("lectureflow-present", { cache: false }));
  async function open({ show = true } = {}) {
    if (win && !win.isDestroyed()) return win;
    const s = ses();
    s.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    win = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, title, show: false, autoHideMenuBar: true, backgroundColor: "#000000", icon: path.join(__dirname, "..", "..", "build", "icon.png"),
      webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required", devTools: !app.isPackaged } });
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    // Closing by hand would cut the presentation: it is hidden instead, and keeps drawing.
    win.on("close", (e) => { if (win && !win.__closing) { e.preventDefault(); win.hide(); } });
    await win.loadURL(SCHEME + "://app/present.html");
    if (typeof win.webContents.incrementCapturerCount === "function") win.webContents.incrementCapturerCount(undefined, true, true); // Electron 38: backgroundThrottling: false is enough.
    if (show) win.showInactive();
    return win;
  }
  const call = async (code) => { if (!win || win.isDestroyed()) throw Error("The presentation window is closed."); return win.webContents.executeJavaScript(code, true); };
  return {
    open,
    frame: () => (win && !win.isDestroyed() ? win.webContents.mainFrame : null),
    alive: () => !!win && !win.isDestroyed() && !win.webContents.isCrashed(),
    load: (items, meta) => call("LF.load(" + JSON.stringify(items.map((m) => ({ url: grant(m.path), name: path.basename(m.path) }))) + "," + JSON.stringify(meta) + ")"),
    slide: (k) => call("LF.slide(" + JSON.stringify(k) + ")"),
    play: (i, at) => call("LF.play(" + Number(i) + "," + Number(at || 0) + ")"),
    pause: () => call("LF.pause()"),
    resume: () => call("LF.resume()"),
    seek: (t) => call("LF.seek(" + Number(t) + ")"),
    rate: (r) => call("LF.rate(" + Number(r) + ")"),
    volume: (v) => call("LF.volume(" + Number(v) + ")"),
    stop: () => call("LF.stop()"),
    status: () => call("LF.status()"),
    show() { if (win && !win.isDestroyed()) { win.show(); win.focus(); } },
    capture: async () => (win && !win.isDestroyed() ? win.webContents.capturePage(undefined, { stayHidden: true }) : null),
    close() { if (win && !win.isDestroyed()) { win.__closing = true; shut(win); } win = null; },
  };
}

/**
 * Close a window and wait until it is gone. destroy() of a window that has just drawn media can leave the graphics
 * process in a broken state on some Intel graphics drivers (seen on UHD 620): later pages of this application then fail
 * to load. A normal close lets Chromium finish first; destroy() is only the fallback for a window that hangs.
 */
function shut(w) {
  if (!w || w.isDestroyed()) return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(() => { if (!w.isDestroyed()) w.destroy(); ok(); }, 5000);
    w.once("closed", () => { clearTimeout(t); ok(); });
    w.close();
  });
}

/** Hidden recorder window. One recording at a time. */
function createRecorder({ BrowserWindow, session, ipcMain, app }) {
  let win = null, files = new Map(), segs = [], onEvent = () => {}, base = "", ext = ".mp4", queue = [], micWanted = false;
  const s = () => {
    const x = protect(session.fromPartition("lectureflow-recorder", { cache: false }));
    if (!x.__lfrec) {
      x.__lfrec = true;
      // Electron reports getDisplayMedia as "media" without device types; only the recorder page may ask, never for camera or microphone.
      // The microphone only when the setup adds it to the recording.
      x.setPermissionRequestHandler((wc, p, cb, d) => { const t = d?.mediaTypes || []; cb(!!win && wc === win.webContents && (p === "display-capture" || (p === "media" && (!t.length || (micWanted && t.every((k) => k === "audio")))))); });
      x.setPermissionCheckHandler((wc, p) => !!win && wc === win.webContents && (p === "media" ? micWanted : true));
      x.setDisplayMediaRequestHandler((_req, cb) => { const t = queue.shift(); if (!t) return cb({}); cb(t.audio ? { video: t.video, audio: t.audio } : { video: t.video }); }, { useSystemPicker: false });
    }
    return x;
  };
  const fileFor = (seg) => base + (seg > 1 ? "_part" + String(seg).padStart(2, "0") : "") + ext;
  ipcMain.on("lf:rec", (e, { seg, data }) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || !Number.isInteger(seg) || !(data instanceof Uint8Array)) return;
    let w = files.get(seg);
    if (!w) { const p = fileFor(seg); w = fs.createWriteStream(p, { flags: "wx" }); w.on("error", (err) => onEvent({ type: "error", message: "The recording file could not be written: " + err.message })); files.set(seg, w); segs.push({ seg, path: p, started: Date.now() }); }
    w.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  });
  ipcMain.on("lf:rec-event", (e, m) => { if (win && e.sender === win.webContents && m && typeof m.type === "string") { if (m.type === "segment-end") { const x = segs.find((y) => y.seg === m.seg); if (x) x.ended = m.at; } onEvent(m); } });
  return {
    async start({ file, meetFrame, lectureFrame, plan, segmentMin = 0, event, mic = null, gains = null }) {
      if (win) throw Error("A recording is already running.");
      micWanted = !!mic;
      onEvent = event || (() => {});
      files = new Map(); segs = [];
      const live = plan.live;
      win = new BrowserWindow({ show: false, width: 320, height: 200, skipTaskbar: true, title: "LectureFlow recorder",
        webPreferences: { session: s(), preload: path.join(__dirname, "lf-rec-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required", devTools: !app.isPackaged } });
      win.webContents.on("render-process-gone", () => onEvent({ type: "error", message: "The recorder stopped unexpectedly." }));
      await win.loadURL(SCHEME + "://app/rec.html");
      queue = [{ video: meetFrame, audio: meetFrame }, ...(lectureFrame ? [{ video: lectureFrame, audio: lectureFrame }] : [])];
      const types = Q.LIVE_TYPES;
      const r = await win.webContents.executeJavaScript("REC.start(" + JSON.stringify({ width: plan.width, height: plan.height, fps: plan.fps, video: live.video, audio: live.audio, segmentMin, lecture: !!lectureFrame, types, mic, gains }) + ")", true);
      if (r.error) { this.close(); throw Error(r.error); }
      ext = r.mime.startsWith("video/mp4") ? ".mp4" : ".webm";
      base = file.replace(/\.(mp4|webm)$/i, "");
      return { ...r, ext };
    },
    async stop() {
      if (!win) return [];
      try { await win.webContents.executeJavaScript("REC.stop()", true); } catch { /* The page is gone; written parts stay. */ }
      await new Promise((r) => setTimeout(r, 600)); // Last pieces are on their way through IPC.
      await Promise.all([...files.values()].map((w) => new Promise((ok) => w.end(ok))));
      const out = segs.map((x) => ({ ...x, ended: x.ended || Date.now(), mime: ext === ".mp4" ? "video/mp4" : "video/webm" }));
      this.close();
      return out;
    },
    active: () => !!win,
    /** Live sound controls: volume of one source (0–2), noise cancelling of the microphone, and the current levels. */
    gain: (name, v) => (win ? win.webContents.executeJavaScript("REC.gain(" + JSON.stringify(name) + "," + Number(v) + ")", true) : false),
    noise: (level) => (win ? win.webContents.executeJavaScript("REC.noise(" + JSON.stringify(level) + ")", true) : false),
    levels: () => (win ? win.webContents.executeJavaScript("REC.levels()", true).catch(() => ({})) : {}),
    /** The newest recorded meeting frame as PNG or JPEG ({ buffer, width, height }), or null. */
    async snap(format = "png", quality = 90) {
      if (!win || win.isDestroyed()) return null;
      const r = await win.webContents.executeJavaScript("REC.snap(" + JSON.stringify(format === "jpeg" ? "image/jpeg" : "image/png") + "," + Math.max(0.4, Math.min(1, quality / 100)) + ")", true).catch(() => null);
      return r?.data ? { buffer: Buffer.from(r.data, "base64"), width: r.width, height: r.height } : null;
    },
    close() { if (win && !win.isDestroyed()) shut(win); win = null; queue = []; },
  };
}

/** Chromium opens the file as a viewer would: duration, picture size, sound. */
function createProbe({ BrowserWindow, session }) {
  return async function probe(file) {
    const w = new BrowserWindow({ show: false, width: 320, height: 200, webPreferences: { session: protect(session.fromPartition("lectureflow-present", { cache: false })), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" } });
    try {
      await w.loadURL(SCHEME + "://app/probe.html");
      return await w.webContents.executeJavaScript("probe(" + JSON.stringify(grant(file)) + ")", true);
    } catch (e) { return { error: e.message }; } finally { await shut(w); }
  };
}
/** Play a recording inside the application. */
function openPlayer({ BrowserWindow, session, file }) {
  const w = new BrowserWindow({ width: 1100, height: 660, title: "LectureFlow – " + path.basename(file), autoHideMenuBar: true, backgroundColor: "#000000", webPreferences: { session: protect(session.fromPartition("lectureflow-present", { cache: false })), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  w.setMenu(null);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.loadURL(SCHEME + "://app/player.html#" + encodeURIComponent(grant(file)));
  return w;
}
const sha256 = (file) => new Promise((ok, no) => { const h = crypto.createHash("sha256"); fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", no); });
module.exports = { SCHEME, VIDEO, grant, protect, shut, mp4Info, findTools, workingEncoders, ffprobe, runFfmpeg, fitSize, createPresentation, createRecorder, createProbe, openPlayer, sha256 };
