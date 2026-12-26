'use strict';
// Bridge for the Exam Tracker window inside 6 Field Lot Lens. Channels match electron/main.cjs (prefix "et:").
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (ch) => async (...a) => { const r = await ipcRenderer.invoke(ch, ...a); if (r.error) throw new Error(r.error); return r.ok; };
const on = (ch) => (fn) => { const h = (_, d) => fn(d); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };
contextBridge.exposeInMainWorld('et', {
  info: call('et:app:info'), students: call('et:students:list'), importStudents: call('et:students:import'), clearStudents: call('et:students:clear'),
  exams: call('et:exams:list'), cards: call('et:exams:cards'), openList: call('et:list:open'), createExam: call('et:exams:create'), deleteExam: call('et:exams:delete'), exam: call('et:exams:get'),
  chooseShots: call('et:shots:choose'), decide: call('et:shots:decide'), liveStart: call('et:live:start'), liveStop: call('et:live:stop'), waShow: call('et:wa:show'), waHide: call('et:wa:hide'), waReload: call('et:wa:reload'), waGroup: call('et:wa:group'), waManual: call('et:wa:manual'), waSignOut: call('et:wa:signout'), waList: call('et:wa:list'), waTrack: call('et:wa:track'), saveReport: call('et:report:save'),
  studentRows: call('et:students:rows'), searchStudents: call('et:students:search'),
  updateExam: call('et:exams:update'), mark: call('et:row:mark'), call: call('et:row:call'), listCheck: call('et:list:check'), copy: call('et:text:copy'), insights: call('et:insights:get'), history: call('et:students:history'), full: call('et:win:full'),
  set: call('et:settings:set'), folder: call('et:settings:folder'), backup: call('et:backup:now'), restore: call('et:backup:restore'), showUpdate: call('et:update:show'), teamSave: call('et:team:save'), teamOpen: call('et:team:open'), savePdf: call('et:pdf:save'),
  dropShots: (id, files) => { const p = files.map((f) => webUtils.getPathForFile(f)).filter(Boolean); ipcRenderer.send('et:files-dropped', p); return call('et:shots:add')(id, p); },
  onExam: on('et:exam-changed'), onLive: on('et:live-changed'), onWa: on('et:wa-changed'), onError: on('et:error'), onNotice: on('et:notice'), onTheme: on('et:theme'),
});
