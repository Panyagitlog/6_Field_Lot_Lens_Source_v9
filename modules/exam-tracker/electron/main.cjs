'use strict';
/*
 * DMCFS Exam Tracker inside 6 Field Lot Lens.
 * The host opens it from the launcher with createExamTracker(...).open(). It runs in its own window with its own sessions:
 *   persist:exam-tracker           the screens (local files and shot:// images only)
 *   persist:exam-tracker-whatsapp  WhatsApp Web, separate from the WhatsApp Scheduler sign-in
 * Data lives in <Lot Lens data>/exam-tracker. Channels are prefixed "et:" so they never meet the host's channels.
 * Closing the window stops reading, the live folder and WhatsApp; screenshots not yet read are read on the next opening.
 * The host must register the "shot" scheme as privileged before the app is ready (see SCHEME).
 */
const { app, BrowserWindow, ipcMain, dialog, shell, net, session, WebContentsView, nativeImage, clipboard, Notification } = require('electron');
const path = require('node:path'), fs = require('node:fs'), { pathToFileURL, fileURLToPath } = require('node:url');
const { openDb } = require('../core/db.cjs');
const { nameKey, tightKey } = require('../core/text.cjs');
const { evaluate } = require('../core/match.cjs');
const { readBook, guessYear } = require('../core/sheets.cjs');
const { writeReport } = require('../core/report.cjs');
const { insights, history, listCheck } = require('../core/insights.cjs');
const { summaryHtml } = require('../core/summary.cjs');
const { writeExamFile, readExamFile, backup, inspect, copyNew, newer } = require('../core/share.cjs');
const { makeIntake, watchFolder } = require('../core/intake.cjs');
const { makeOcr } = require('../core/ocr.cjs');

const VERSION = '1.3.0';
const SCHEME = { scheme: 'shot', privileges: { standard: true, secure: true } };
const PARTITION = 'persist:exam-tracker', WA_PARTITION = 'persist:exam-tracker-whatsapp';
const WA = (!app.isPackaged && process.env.EXAM_TRACKER_TEST_WA) || 'https://web.whatsapp.com';
const DEV = !app.isPackaged && process.env.EXAM_TRACKER_DEV;

/*
 * Runs inside WhatsApp Web (with the kit of the WhatsApp Scheduler as K). Collects new pictures from the selected
 * groups: the open chat if it is one of them, and, when allowed, each selected group that shows unread messages.
 * Pictures are the images WhatsApp already shows in the chat (blob: addresses); nothing is sent or deleted.
 */
async function pageScan(K, groups, seen, openUnread) {
  const same = (a, b) => K.tidy(a) === K.tidy(b), out = [], max = 15;
  const scanOpen = async () => {
    const t = K.opened()[0], g = t && groups.find((x) => same(x, t));
    if (!g || !K.main()) return;
    await K.loaded();
    const msgs = [...K.main().querySelectorAll('[data-id]')].filter((e) => !e.parentElement?.closest('[data-id]'));
    for (const m of msgs.slice(-60)) {
      const id = m.dataset.id;
      if (out.length >= max || seen.includes(id) || id.startsWith('true_')) continue;
      const img = [...m.querySelectorAll('img[src^="blob:"]')].find((i) => i.naturalWidth >= 240 && i.naturalHeight >= 240);
      if (!img) continue;
      try {
        const b = await (await fetch(img.src)).blob();
        if (b.size < 6000) continue;
        const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(b); });
        const pre = m.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text') || '';
        out.push({ id, group: g, type: b.type, data, sender: ((pre.match(/\]\s*([^:]+):/) || [])[1] || '').trim() });
      } catch { /* a picture that cannot be read is tried again next time */ }
    }
  };
  await scanOpen();
  if (openUnread) for (const r of K.rows()) {
    if (out.length >= max) break;
    const t = K.title(r), g = t && groups.find((x) => same(x, t));
    if (!g || K.opened().some((x) => same(x, t)) || !r.querySelector('[aria-label*="unread" i]')) continue;
    K.press(r.querySelector('span[title]'));
    if (await K.wait(() => K.opened().some((x) => same(x, t)), 6000)) { await new Promise((ok) => setTimeout(ok, 900)); await scanOpen(); }
  }
  return { items: out, open: K.opened()[0] || '' };
}

/**
 * `dataDir`: where the database, screenshots and reader models are kept.
 * `page`: the built index.html of the screens.
 * `workerPath`: the host's plain Node OCR thread (electron/workspace/ocr-worker.cjs, outside the asar).
 */
function createExamTracker({ dataDir, page, workerPath, whatsappPage, host, onNotice = () => {} }) {
  // The screens are a view inside the Lot Lens window, placed over the box of the Exam Tracker page (place()).
  let screen = null, spot = null, db = null, intake = null, ocr = null, store = '', waDir = '', live = null, openedList = null, ready = false, gen = 0;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
  const parent = () => { const h = host?.(); return h && !h.isDestroyed() ? h : null; };
  const alive = () => !!screen && !screen.webContents.isDestroyed();
  const send = (ch, d) => { if (alive()) screen.webContents.send(ch, d); };
  const picked = new Set(); // only files the person chose in a dialog or dropped may be read

  /* ---------- reading queue ---------- */
  const queue = [], queued = new Set();
  let running = false;
  const cache = new Map(); // evaluated exams, dropped whenever something in them changes
  const due = new Map();
  /** Tells the screens about a change at most twice a second, also while a big batch is being read. */
  const changed = (id) => { cache.delete(id); if (!due.has(id)) due.set(id, setTimeout(() => { due.delete(id); send('et:exam-changed', id); }, 450)); };
  const names = new Map(); // exam id -> names in its list, for checking a quick read
  function knownName(job, p) {
    if (!db) return false;
    if (!names.has(job.exam_id)) names.set(job.exam_id, new Set(db.roster(job.exam_id).flatMap((r) => [nameKey(r.name), tightKey(r.name)])));
    const s = names.get(job.exam_id); return s.has(nameKey(p.name)) || s.has(tightKey(p.name));
  }
  /** `first`: live screenshots are read before anything left from a big ZIP. */
  function enqueue(first) {
    if (!db) return;
    for (const s of db.pending()) if (!queued.has(s.id)) { queued.add(s.id); queue[first ? 'unshift' : 'push']({ ...s, file: path.join(store, `${s.sha}.${s.ext}`) }); }
    if (!running && queue.length) {
      running = true;
      const mine = gen; // a reading started before the window closed must not write afterwards
      ocr.run(() => (mine === gen ? queue.shift() : undefined), (j, p) => { if (mine !== gen) return; queued.delete(j.id); if (!db.shot(j.id)) return; db.readShot(j.id, p); changed(j.exam_id); if (fromWa.delete(j.orig_name)) tell(j, p); })
        .then(() => { if (mine !== gen) return; running = false; if (queue.length) enqueue(); }, (e) => { if (mine !== gen) return; running = false; queue.length = 0; queued.clear(); send('et:error', `Reading stopped: ${e.message}`); });
    }
  }
  const scale = (file, f) => {
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return null;
    const target = Math.round(Math.max(720 * f, Math.min(img.getSize().width, 2400)));
    return img.resize({ width: target, quality: 'good' }).toJPEG(92);
  };

  /* ---------- pop-up after a WhatsApp picture is read ---------- */
  const fromWa = new Set(); // file names of pictures taken by tracking, until they are read
  function tell(j, p) {
    const ok = p && !p.error && p.submitted && p.name && knownName(j, p);
    const text = ok ? `${p.name}: exam submitted, found in the list.` : p?.name ? `${p.name}: needs review (${p.submitted ? 'name, date or subject unclear' : '"Exam Submitted" not found'}).` : 'A new screenshot could not be read. Check it in Need review.';
    send('et:notice', `New screenshot${j.grp ? ` from ${j.grp}` : ''} – ${text}`);
    onNotice({ title: 'Exam Tracker – new screenshot' + (j.grp ? ' from ' + j.grp : ''), text, ok }); // Lot Lens shows it in every application
    if (Notification.isSupported() && (!parent() || !parent().isFocused())) { const n = new Notification({ title: 'Exam Tracker – new screenshot', body: text, silent: !ok }); n.on('click', () => { const h = parent(); if (h) { if (h.isMinimized()) h.restore(); h.show(); h.focus(); } }); n.show(); }
  }

  /* ---------- live folder ---------- */
  function stopLive() { live?.stop(); live = null; send('et:live-changed', null); }
  function startLive(examId, dir) {
    stopLive();
    live = { examId, dir, added: 0 };
    live.stop = watchFolder(dir, async (files, err) => {
      if (err) { send('et:error', `Cannot read the live folder: ${err.message}`); return stopLive(); }
      try { const t = await intake.add(examId, files); if (live) { live.added += t.added; send('et:live-changed', liveInfo()); } enqueue(true); changed(examId); }
      catch (e) { send('et:error', `${path.basename(files[0])}: ${e.message}`); }
    });
    send('et:live-changed', liveInfo());
    return liveInfo();
  }
  const liveInfo = () => (live ? { examId: live.examId, dir: live.dir, added: live.added } : null);

  /* ---------- WhatsApp Web inside the window ----------
     The page is used by a person. The app never clicks, scrolls, sends or collects anything in it. It reads one thing,
     the name of the chat that is open on screen, so that images saved from chats that are not selected are refused. */
  let wa = null; // { view, examId, chat, manual, recent }
  const waInfo = () => wa && { examId: wa.examId, chat: wa.chat, manual: wa.manual, groups: db.groups(wa.examId), recent: wa.recent, status: wa.status, unread: wa.unread, track: !!wa.track, scanned: wa.scanned || 0, taken: wa.taken || 0 };
  /** Run one function of the WhatsApp Scheduler kit in this page (the same code that lists and opens groups there). */
  const waRun = (fn, ...args) => {
    if (!whatsappPage) throw new Error('Listing groups needs Lot Lens.');
    const code = '(async()=>{const K=(' + whatsappPage.kit + ')();return (' + fn + ')(K,' + args.map((a) => JSON.stringify(a)).join(',') + ')})()';
    return wa.view.webContents.executeJavaScript(code, true);
  };
  /** Tracking: every few seconds new pictures of the selected groups are taken, read and announced. */
  async function waScan() {
    if (!wa || !wa.track || wa.scanning || wa.status !== 'ready' || !db) return;
    const groups = db.groups(wa.examId);
    if (!groups.length) return;
    wa.scanning = true;
    const exam = wa.examId;
    try {
      const r = await waRun(pageScan, groups, [...wa.seen], !wa.typing);
      wa.scanned = Date.now();
      for (const it of r.items || []) {
        wa.seen.add(it.id);
        const ext = /png/.test(it.type) ? 'png' : /webp/.test(it.type) ? 'webp' : 'jpg', name = 'wa-' + it.id.replace(/[^\w.-]+/g, '_').slice(-80) + '.' + ext;
        const dir = fs.mkdtempSync(path.join(waDir, 'scan-')), file = path.join(dir, name);
        try {
          fs.writeFileSync(file, Buffer.from(it.data, 'base64'));
          const t = await intake.add(exam, [file], it.group);
          if (t.added) { fromWa.add(name); wa.taken = (wa.taken || 0) + 1; wa.recent = [{ k: Date.now() + Math.random(), name: it.sender ? it.sender + ' (picture)' : name, group: it.group, ...t }, ...wa.recent].slice(0, 30); }
        } catch (x) { send('et:error', `${it.group}: ${x.message}`); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
      if (r.items?.length) { enqueue(true); changed(exam); }
      waPush();
    } catch { /* WhatsApp was busy or reloading; the next round tries again */ } finally { if (wa) wa.scanning = false; }
  }
  const waSet = (o) => { if (!wa) return; Object.assign(wa, o); wa.view.setVisible(!!spot && wa.want && wa.status === 'ready'); waPush(); };
  /** WhatsApp sits over its box on the Exam Tracker page: the box is measured in the page, the page sits at spot. */
  const waPlace = () => { if (!wa || !wa.rel || !spot) return; const r = wa.rel, x = Math.max(0, Math.min(r.x, spot.width)), y = Math.max(0, Math.min(r.y, spot.height)); wa.view.setBounds({ x: spot.x + x, y: spot.y + y, width: Math.max(0, Math.min(r.width, spot.width - x)), height: Math.max(0, Math.min(r.height, spot.height - y)) }); };
  const waPush = () => { if (wa) send('et:wa-changed', waInfo()); };
  const sameGroup = (a, b) => a.normalize('NFC').replace(/\s+/g, ' ').trim() === b.normalize('NFC').replace(/\s+/g, ' ').trim();
  const openChatName = `(() => { const h = document.querySelector('#main header'); if (!h) return '';
    const e = h.querySelector('[data-testid="conversation-info-header-chat-title"]') || h.querySelector('span[dir="auto"]'); return e ? e.textContent.trim().slice(0, 200) : ''; })()`;
  /** The selected group an image belongs to right now, or a reason to refuse it. */
  function waTarget() {
    const groups = db.groups(wa.examId);
    if (wa.chat) { const g = groups.find((x) => sameGroup(x, wa.chat)); return g ? { group: g } : { why: `"${wa.chat}" is not a selected group, so this image was not taken. Add the group first.` }; }
    if (wa.manual && groups.includes(wa.manual)) return { group: wa.manual };
    return { why: groups.length ? 'Choose which group you are saving from, then download again.' : 'Add a group first, then download the image again.' };
  }
  function waDrop() {
    if (!wa) return;
    clearInterval(wa.timer); clearInterval(wa.scanner);
    try { parent()?.contentView.removeChildView(wa.view); } catch { /* already removed */ }
    if (!wa.view.webContents.isDestroyed()) wa.view.webContents.close();
    wa = null;
  }
  function waCreate(examId) {
    const ses = session.fromPartition(WA_PARTITION);
    ses.setSpellCheckerEnabled(false);
    // The same clean browser name as the WhatsApp Scheduler: only the standard Chromium parts.
    ses.setUserAgent(ses.getUserAgent().replace(/\s(?!Mozilla|AppleWebKit|Chrome|Safari)[^\s/()]+\/[\d.]+(?=\s|$)/g, ''));
    ses.setPermissionRequestHandler((_, p, cb) => cb(p === 'notifications'));
    const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
    wa = { view, examId, chat: '', manual: '', recent: [], status: 'loading', unread: 0, want: false, track: false, seen: new Set() };
    ses.removeAllListeners('will-download');
    ses.on('will-download', (e, item) => {
      if (!wa || !db) { e.preventDefault(); return; }
      const t = waTarget(), name = path.basename(item.getFilename()).replace(/[<>:"/\\|?*]/g, '_'), exam = wa.examId;
      if (t.why) { e.preventDefault(); return send('et:error', t.why); }
      if (!/\.(jpe?g|png|webp|zip)$/i.test(name)) { e.preventDefault(); return send('et:error', `${name} is not a screenshot, so it was not taken.`); }
      const dir = fs.mkdtempSync(path.join(waDir, 'in-')), file = path.join(dir, name);
      item.setSavePath(file);
      item.once('done', async (_, st) => {
        try {
          if (st !== 'completed') throw new Error('the download did not finish');
          if (!db) throw new Error('Exam Tracker was closed before the download finished');
          const r = await intake.add(exam, [file], t.group);
          if (wa) wa.recent = [{ k: Date.now() + Math.random(), name, group: t.group, ...r }, ...wa.recent].slice(0, 30);
          waPush(); enqueue(true); changed(exam);
        } catch (x) { send('et:error', `${name}: ${x.message}`); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      });
    });
    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    wc.on('will-navigate', (e, url) => { if (new URL(url).origin !== new URL(WA).origin) e.preventDefault(); });
    wc.on('did-fail-load', (_, code, text, url, main) => { if (main && code !== -3) waSet({ status: 'failed' }); });
    wc.on('dom-ready', () => wc.setZoomFactor(0.85));
    wc.on('did-finish-load', () => { if (wa?.status === 'loading') waSet({ status: 'ready' }); });
    wc.on('render-process-gone', () => waSet({ status: 'failed' }));
    wc.on('page-title-updated', (_, x) => waSet({ unread: Number(x.match(/^\((\d+)\)/)?.[1] || 0) })); // the count shown on the tab
    wa.timer = setInterval(async () => {
      if (!wa || !view.getVisible()) return;
      const c = await wc.executeJavaScript(openChatName).catch(() => '');
      if (wa && c !== wa.chat) { wa.chat = c; waPush(); }
    }, 700);
    wa.scanner = setInterval(() => waScan(), 4000);
    // While the person types in WhatsApp, tracking reads only the open chat and does not switch chats.
    wc.on('before-input-event', () => { if (wa) { wa.typing = true; clearTimeout(wa.typed); wa.typed = setTimeout(() => { if (wa) wa.typing = false; }, 15000); } });
    view.setVisible(false);
    parent().contentView.addChildView(view);
    wc.loadURL(WA).catch(() => {});
  }

  /* ---------- requests from the screen ---------- */
  const state = (id) => {
    if (!cache.has(id)) { const e = db.exam(id); if (!e) return undefined; cache.set(id, { exam: e, ...evaluate(e, db.roster(id), db.shots(id), db.master()) }); }
    return cache.get(id);
  };
  const fresh = (id) => { cache.delete(id); return state(id); };
  const allStates = () => db.exams().map((e) => state(e.id));
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const me = () => (db.settings().operator || '').slice(0, 60);
  const fileName = (s) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/ +/g, ' ').trim();
  async function saveAs(title, name, ext, kindName) {
    const r = await dialog.showSaveDialog(parent(), { title, defaultPath: path.join(app.getPath('documents'), `${fileName(name)}.${ext}`), filters: [{ name: kindName, extensions: [ext] }] });
    return r.canceled ? null : r.filePath;
  }
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const examFields = (e) => {
    const T = /^([01]\d|2[0-3]):[0-5]\d$/, start_time = T.test(e.start) ? e.start : '', end_time = T.test(e.end) ? e.end : '';
    if (!String(e.name || '').trim() || !DATE.test(e.date)) throw new Error('Give the exam a name and a date.');
    if (start_time && end_time && end_time <= start_time) throw new Error('The end time must be after the start time.');
    return { name: String(e.name).trim().slice(0, 120), date: e.date, check_subject: e.checkSubject, start_time, end_time };
  };
  async function runBackup(dir) { const f = await backup(db, store, dir, today()); db.set('lastBackup', new Date().toISOString()); return path.basename(f); }
  const update = () => { const d = db.settings().updateDir; try { return d ? newer(d, VERSION) : null; } catch { return null; } };
  const cleanStore = (shots) => { for (const s of shots) if (!db.shaUsed(s.sha)) fs.rmSync(path.join(store, `${s.sha}.${s.ext}`), { force: true }); };
  const pick = async (o) => { const r = await dialog.showOpenDialog(parent(), o); r.filePaths.forEach((f) => picked.add(f)); return r.canceled ? [] : r.filePaths; };
  const allowed = (files) => files.filter((f) => typeof f === 'string' && picked.has(f));
  const dbFile = () => path.join(dataDir, 'exam-tracker.db');

  const api = {
    'app:info': () => ({ version: VERSION, data: dataDir, live: liveInfo(), settings: db.settings(), update: update()?.version || '' }),
    'students:list': () => ({ count: db.studentCount(), batches: db.batches() }),
    'students:import': async () => {
      const done = [];
      for (const f of await pick({ title: 'Choose result sheets', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Excel', extensions: ['xlsx'] }] })) {
        let sheets;
        try { sheets = (await readBook(f)).filter((s) => s.rows.length); } catch { throw new Error(`${path.basename(f)} could not be opened. Save it again as .xlsx and retry.`); }
        if (!sheets.length) throw new Error(`${path.basename(f)} has no "Student Name" column.`);
        db.addStudents(path.basename(f), guessYear(f), sheets);
        done.push({ file: path.basename(f), rows: sheets.reduce((n, s) => n + s.rows.length, 0) });
      }
      cache.clear();
      return done;
    },
    'students:clear': () => { db.clearStudents(); cache.clear(); },
    'exams:list': () => db.exams(),
    /** Exams for the home page: totals, and one letter per student (d, r, m, a) for the small hall picture. */
    'exams:cards': () => allStates().map((s) => ({ ...s.exam, totals: s.totals, hall: s.rows.filter((r) => r.status !== 'duplicate').map((r) => r.status[0]).join('') })),
    'list:open': async () => {
      const [f] = await pick({ title: 'Choose the exam list', properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
      if (!f) return null;
      let sheets;
      try { sheets = (await readBook(f)).filter((s) => s.rows.length); } catch { throw new Error('This file could not be opened. Save it again as .xlsx and retry.'); }
      if (!sheets.length) throw new Error('No "Student Name" column found in this file.');
      openedList = { file: path.basename(f), sheets };
      return { file: openedList.file, sheets: sheets.map((s) => ({ sheet: s.sheet, count: s.rows.length, sample: s.rows.slice(0, 3).map((r) => r.name) })) };
    },
    'exams:create': (_, e) => {
      const f = examFields(e);
      const rows = e.batch ? db.batch(e.batch.file, e.batch.sheet) : openedList?.sheets.find((s) => s.sheet === e.sheet)?.rows;
      if (!rows?.length) throw new Error('Choose the exam list first.');
      return db.addExam({ ...f, list_name: e.batch ? e.batch.sheet : `${openedList.file}, ${e.sheet}` }, db.enrich(rows));
    },
    'exams:delete': async (_, id) => {
      const r = await dialog.showMessageBox(parent(), { type: 'warning', buttons: ['Keep exam', 'Delete exam'], defaultId: 0, cancelId: 0, message: 'Delete this exam?', detail: 'Its list, screenshots and decisions are removed from this computer. This cannot be undone. Your student database stays.' });
      if (r.response !== 1) return false;
      if (live?.examId === id) stopLive();
      if (wa?.examId === id) waDrop();
      const s = db.shots(id);
      for (let i = queue.length; i--; ) if (queue[i].exam_id === id) queue.splice(i, 1);
      db.deleteExam(id); cache.delete(id); names.delete(id); cleanStore(s); return true;
    },
    'exams:get': (_, id) => state(id),
    'shots:choose': async (_, id, folder) => {
      const files = await pick(folder ? { title: 'Choose a folder of screenshots', properties: ['openDirectory'] } : { title: 'Choose a ZIP or screenshots', properties: ['openFile', 'multiSelections'], filters: [{ name: 'ZIP or images', extensions: ['zip', 'jpg', 'jpeg', 'png', 'webp'] }] });
      return files.length ? api['shots:add'](_, id, files) : null;
    },
    'shots:add': async (_, id, files) => { try { return await intake.add(id, allowed(files)); } finally { enqueue(); changed(id); } },
    'shots:decide': (_, id, d, rid) => {
      if (![null, 'assign', 'ignore', 'notlisted'].includes(d)) throw new Error('Unknown choice');
      const s = db.shot(id); if (!s) return;
      if (d === 'assign' && !db.roster(s.exam_id).some((r) => r.id === rid)) throw new Error('That student is not in this exam list.');
      db.decide(id, d, rid); return fresh(s.exam_id);
    },
    'live:start': async (_, id) => {
      const [d] = await pick({ title: 'Choose the folder to watch', properties: ['openDirectory'] });
      return d ? startLive(id, d) : liveInfo();
    },
    'students:rows': (_, s) => db.studentRows(s || {}),
    'students:search': (_, t) => (String(t).trim().length > 1 ? db.search(String(t).trim().toUpperCase()) : []),
    'wa:show': (_, examId, r) => {
      if (!db.exam(examId)) throw new Error('Open an exam first.');
      if (!wa) waCreate(examId);
      if (wa.examId !== examId) Object.assign(wa, { examId, manual: '', recent: [] });
      const n = (v) => Math.max(0, Math.round(Number(v) || 0));
      wa.rel = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) };
      waPlace();
      waSet({ want: true });
      return waInfo();
    },
    'wa:hide': () => waSet({ want: false }),
    /** Every group of the signed-in WhatsApp account, for choosing instead of typing names. */
    'wa:list': async () => {
      if (!wa || wa.status !== 'ready') throw new Error('Open WhatsApp and sign in first.');
      const r = await waRun(whatsappPage.pageGroups);
      if (r?.error) throw new Error('WhatsApp did not show its group list. Click Groups in WhatsApp once, then try again.');
      return (r.names || []).sort((a, b) => a.localeCompare(b));
    },
    'wa:track': (_, examId, on) => {
      if (!wa) throw new Error('Open WhatsApp first.');
      if (on && !db.groups(examId).length) throw new Error('Choose at least one group first.');
      if (wa.examId !== examId) Object.assign(wa, { examId, manual: '', recent: [], seen: new Set() });
      wa.track = !!on;
      if (on) setTimeout(() => waScan(), 300);
      return waInfo();
    },
    'wa:reload': () => { if (wa) { waSet({ status: 'loading' }); wa.view.webContents.loadURL(WA).catch(() => {}); } },
    'wa:group': (_, examId, name, on) => {
      const g = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!g) throw new Error('Type the group name.');
      if (on) { if (!db.groups(examId).some((x) => sameGroup(x, g))) db.addGroup(examId, g); } else { db.removeGroup(examId, g); if (wa?.manual === g) wa.manual = ''; }
      return waInfo();
    },
    'wa:manual': (_, name) => { if (wa) wa.manual = String(name || ''); return waInfo(); },
    'wa:signout': async () => {
      const r = await dialog.showMessageBox(parent(), { type: 'question', buttons: ['Stay signed in', 'Sign out'], defaultId: 0, cancelId: 0, message: 'Sign out of WhatsApp on this computer?', detail: 'You will scan the QR code again next time. Also remove this computer under Linked devices on your phone. The WhatsApp Scheduler sign-in is separate and stays.' });
      if (r.response !== 1 || !wa) return;
      await wa.view.webContents.session.clearStorageData(); wa.chat = ''; waSet({ status: 'loading', unread: 0 }); wa.view.webContents.loadURL(WA).catch(() => {});
    },
    'live:stop': () => stopLive(),
    'exams:update': (_, id, e) => { db.updateExam(id, examFields(e)); return fresh(id); },
    'row:mark': (_, id, kindOf, note) => {
      const r = db.row(id), text = String(note || '').trim().slice(0, 200);
      if (!r || !['', 'done', 'absent'].includes(kindOf)) throw new Error('Student not found.');
      if (kindOf && !text) throw new Error('Write a short reason first.');
      db.mark(id, kindOf, text, me()); return fresh(r.exam_id);
    },
    'row:call': (_, id, status, note) => {
      const r = db.row(id);
      if (!r || !['', 'Called', 'No answer', 'Will submit', 'Wrong number'].includes(status)) throw new Error('Student not found.');
      db.call(id, status, String(note || '').trim().slice(0, 200), me()); return fresh(r.exam_id);
    },
    'list:check': (_, id) => listCheck(state(id).rows, db.master()),
    'text:copy': (_, t) => clipboard.writeText(String(t).slice(0, 60000)),
    'insights:get': () => insights(allStates(), today()),
    'students:history': (_, s) => history(allStates(), s || {}, today()),
    'win:full': () => { const h = parent(); h.setFullScreen(!h.isFullScreen()); return h.isFullScreen(); },
    'settings:set': (_, k, v) => { if (!['operator', 'sound', 'msgLang', 'theme'].includes(k)) throw new Error('Unknown setting'); db.set(k, String(v).slice(0, 200)); return db.settings(); },
    'settings:folder': async (_, k, clear) => {
      if (!['backupDir', 'updateDir'].includes(k)) throw new Error('Unknown setting');
      if (clear) { db.set(k, ''); return db.settings(); }
      const [d] = await pick({ title: k === 'backupDir' ? 'Choose where backups are kept' : 'Choose the folder with new versions', properties: ['openDirectory', 'createDirectory'] });
      if (d) db.set(k, d); return db.settings();
    },
    'backup:now': async () => { const d = db.settings().backupDir; if (!d) throw new Error('Choose a backup folder first.'); try { await runBackup(d); } catch (e) { throw new Error(`Backup not made: ${e.message}`); } return db.settings(); },
    /** Also brings data over from the separate DMCFS Exam Tracker app: choose one of its backups. */
    'backup:restore': async () => {
      const [f] = await pick({ title: 'Choose a backup', defaultPath: db.settings().backupDir || undefined, properties: ['openFile'], filters: [{ name: 'Exam Tracker backup', extensions: ['db'] }] });
      if (!f) return false;
      const c = inspect(f);
      const r = await dialog.showMessageBox(parent(), { type: 'warning', buttons: ['Cancel', 'Restore and reopen'], defaultId: 0, cancelId: 0, message: 'Replace the Exam Tracker data on this computer with this backup?', detail: `The backup has ${c.exams} exams, ${c.shots} screenshots and ${c.students} student rows. The current data is first saved as a separate file in the data folder.` });
      if (r.response !== 1) return false;
      // Lot Lens keeps running: only Exam Tracker closes its database, swaps the file and opens it again.
      stopLive(); waDrop(); gen++; running = false; queue.length = 0; queued.clear(); cache.clear(); names.clear();
      await copyNew(path.join(path.dirname(f), 'screenshots'), store);
      const now = dbFile(), next = `${now}.restore`;
      fs.copyFileSync(f, next);
      db.snapshot(path.join(dataDir, `before-restore-${Date.now()}.db`));
      db.close(); db = null;
      for (const x of ['-wal', '-shm']) fs.rmSync(now + x, { force: true });
      fs.renameSync(next, now);
      db = openDb(now); intake = makeIntake(db, store);
      enqueue();
      later(() => { if (alive()) screen.webContents.reload(); }, 50);
      return true;
    },
    'update:show': () => { const u = update(); if (u) shell.showItemInFolder(u.file); },
    'team:save': async (_, id) => {
      const s = state(id), f = await saveAs('Save exam file for a teammate', `${s.exam.name} ${s.exam.date}${me() ? ` ${me()}` : ''}`, 'dmcfsexam', 'Exam Tracker exam');
      if (!f) return null;
      await writeExamFile(db, id, store, f); shell.showItemInFolder(f); return path.basename(f);
    },
    'team:open': async () => {
      const [f] = await pick({ title: 'Choose an exam file from a teammate', properties: ['openFile'], filters: [{ name: 'Exam Tracker exam', extensions: ['dmcfsexam'] }] });
      if (!f) return null;
      const r = await readExamFile(db, f, store); names.delete(r.id); enqueue(); changed(r.id); return r;
    },
    'pdf:save': async (_, id) => {
      const s = state(id), f = await saveAs('Save PDF summary', `${s.exam.name} ${s.exam.date} Summary`, 'pdf', 'PDF');
      if (!f) return null;
      const ses = session.fromPartition('exam-tracker-print', { cache: false });
      ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('data:') }));
      const w = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, javascript: false, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
      try {
        await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(summaryHtml(s))}`);
        fs.writeFileSync(f, await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true }));
      } catch (e) { throw new Error(['EBUSY', 'EPERM'].includes(e.code) ? 'The PDF is open. Close it and save again.' : `PDF not saved: ${e.message}`); } finally { w.destroy(); }
      shell.showItemInFolder(f); return path.basename(f);
    },
    'report:save': async (_, id) => {
      const s = state(id);
      const f = await saveAs('Save Excel report', `${s.exam.name} ${s.exam.date} Report`, 'xlsx', 'Excel');
      if (!f) return null;
      try { await writeReport(f, s.exam, s); } catch (e) { throw new Error(['EBUSY', 'EPERM'].includes(e.code) ? 'The report is open in Excel. Close it and save again.' : `Report not saved: ${e.message}`); }
      shell.showItemInFolder(f);
      return path.basename(f);
    },
  };

  /** Once per run of Lot Lens: the screens' session, the shot:// images and the channels. */
  function prepare() {
    if (ready) return;
    ready = true;
    const ses = session.fromPartition(PARTITION);
    ses.setSpellCheckerEnabled(false); // otherwise a dictionary is fetched online
    ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    // The screens use nothing from the internet: only their own files, the screenshots and the dev server.
    // Windows paths ignore case: D:\ and d:\ are one folder.
    const norm = (p) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
    const base = norm(path.dirname(page));
    ses.webRequest.onBeforeRequest((d, cb) => {
      const u = d.url;
      let ok = u.startsWith('shot:') || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('devtools:') || !!(DEV && u.startsWith(DEV));
      if (u.startsWith('file:')) { try { const p = norm(fileURLToPath(u)); ok = p === base || p.startsWith(base + path.sep); } catch { ok = false; } }
      cb({ cancel: !ok });
    });
    ses.protocol.handle('shot', (req) => {
      const s = db?.shot(Number(new URL(req.url).pathname.slice(1)));
      return s ? net.fetch(pathToFileURL(path.join(store, `${s.sha}.${s.ext}`)).href) : new Response('', { status: 404 });
    });
    for (const [ch, fn] of Object.entries(api)) ipcMain.handle(`et:${ch}`, async (e, ...a) => {
      if (!alive() || e.sender !== screen.webContents || !db) return { error: 'Not allowed' };
      try { return { ok: await fn(e, ...a) }; } catch (x) { return { error: x.message }; }
    });
    ipcMain.on('et:files-dropped', (e, files) => { if (alive() && e.sender === screen.webContents && Array.isArray(files)) files.forEach((f) => typeof f === 'string' && picked.add(f)); });
  }

  /** Database, reader and folders; made at each opening, released when the window closes. */
  function start() {
    store = path.join(dataDir, 'screenshots'); waDir = path.join(dataDir, 'whatsapp-downloads');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.rmSync(waDir, { recursive: true, force: true }); // only unfinished downloads can be left here
    fs.mkdirSync(waDir, { recursive: true });
    db = openDb(dbFile());
    intake = makeIntake(db, store);
    ocr = makeOcr({ workDir: dataDir, scale, known: knownName, workerPath });
  }

  function stop() {
    gen++;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    for (const t of due.values()) clearTimeout(t);
    due.clear();
    live?.stop(); live = null;
    waDrop();
    running = false; queue.length = 0; queued.clear(); cache.clear(); names.clear(); picked.clear(); openedList = null;
    ocr?.close().catch(() => {}); ocr = null;
    try { db?.close(); } catch { /* already closed */ }
    db = null; intake = null;
  }

  /** Make the screens (once) and start the database and reader. The view shows where place() puts it. */
  function open() {
    if (alive()) return true;
    const h = parent();
    if (!h) throw new Error('The Lot Lens window is not open.');
    if (!fs.existsSync(page) && !DEV) throw new Error('Exam Tracker is not built. Run "npm run build:exam-tracker" and try again.');
    prepare();
    start();
    screen = new WebContentsView({ webPreferences: { partition: PARTITION, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged } });
    screen.setVisible(false);
    screen.setBackgroundColor('#00000000');
    const wc = screen.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('render-process-gone', () => send('et:error', 'Exam Tracker restarted its screen.'));
    h.contentView.addChildView(screen);
    if (DEV) wc.loadURL(DEV); else wc.loadFile(page);
    enqueue();
    later(() => ocr?.warm(), 1200); // so the first screenshot does not wait
    // One automatic backup a day, shortly after Exam Tracker opens
    later(() => { if (!db) return; const s = db.settings(); if (s.backupDir && new Date(s.lastBackup || 0).toDateString() !== new Date().toDateString()) runBackup(s.backupDir).catch((e) => send('et:error', `Automatic backup failed: ${e.message}`)); }, 15000);
    return true;
  }
  /** rect: where the page box is in the Lot Lens window, or null when the page is left or covered. Reading and tracking go on. */
  function place(rect) {
    if (!alive()) return;
    const h = parent();
    spot = rect;
    if (rect) {
      screen.setBounds(rect);
      // Bring to the top: the screens over the Lot Lens page, WhatsApp over the screens.
      h.contentView.addChildView(screen);
      if (wa) { h.contentView.addChildView(wa.view); waPlace(); }
    }
    screen.setVisible(!!rect);
    if (wa) waSet({});
  }
  function theme(t) { send('et:theme', t === 'dark' ? 'dark' : 'light'); if (db) db.set('theme', t === 'dark' ? 'dark' : 'light'); }
  function close() {
    if (alive()) { try { parent()?.contentView.removeChildView(screen); } catch { /* gone */ } screen.webContents.close(); }
    screen = null; spot = null;
    stop();
  }
  return { open, close, place, theme, isOpen: () => alive(), tracking: () => !!wa?.track };
}

module.exports = { createExamTracker, SCHEME, VERSION };
