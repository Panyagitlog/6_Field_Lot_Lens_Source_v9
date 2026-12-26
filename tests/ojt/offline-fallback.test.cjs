'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const {Worker}=require('node:worker_threads');
const {diagnose}=require('../../electron/ojt/verify.cjs');
const root=path.resolve(__dirname,'../..');
test('OJT diagnosis reports missing executables without throwing',async()=>{
  const d=await diagnose({PATH:'',OJT_TESSERACT:'/not/a/tesseract',OJT_PDFTOPPM:'/not/a/pdftoppm',OJT_PDFTOTEXT:'/not/a/pdftotext'});
  assert.equal(d.ready,false);
  assert.equal(d.tools.filter(t=>!t.ok).length,3);
});
test('no OCR tools: generate PDF to review, never to verified, save audit',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ojt-safe-fallback-'));
  const fake=path.join(folder,'mock-preload.cjs');
  await fs.writeFile(fake,`
    const path=require('node:path'),root=${JSON.stringify(root)};
    const e=path.join(root,'electron/ojt/engine.cjs'),v=path.join(root,'electron/ojt/verify.cjs');
    require.cache[e]={id:e,filename:e,loaded:true,exports:{safe:s=>s,render:async()=>Buffer.from('%PDF-1.4 fake generated test'),saveUnique:async(dir,name,bytes)=>{const fs=require('node:fs/promises');const path=require('node:path');await fs.mkdir(dir,{recursive:true});const f=name+'.pdf';await fs.writeFile(path.join(dir,f),bytes);return f;},report:async(d,rows)=>{const fs=require('node:fs/promises');const path=require('node:path');const f=path.join(d,'test-audit.json');await fs.writeFile(f,JSON.stringify(rows));return f;},headers:['A','B','C','D','E','F','G','H']}};
    require.cache[v]={id:v,filename:v,loaded:true,exports:{preflight:async()=>{throw Error('OCR missing on this computer')},verify:async()=>{throw Error('should not call OCR')}}};
  `);
  const worker=new Worker(path.join(root,'electron/ojt/worker.cjs'),{workerData:{dir:folder,data:{missing:[],rows:[{row:2,values:['Test Person','','DMCFSJU90001','','','','',''],warnings:[],empty:false}]}},execArgv:['--require',fake]});
  const messages=[];
  await new Promise((resolve,reject)=>{worker.on('message',m=>messages.push(m));worker.on('error',reject);worker.on('exit',c=>c===0?resolve():reject(Error('Worker exited '+c)));});
  const completed=messages.find(m=>m.type==='complete');
  assert.ok(completed,'audit report should be written');
  assert.equal(completed.results.review,1);assert.equal(completed.results.verified,0);
  const review=await fs.readdir(path.join(folder,'02_Manual_Review'));
  const verified=await fs.readdir(path.join(folder,'01_Verified_PDFs'));
  assert.equal(review.length,1);assert.equal(verified.length,0);
  const audit=JSON.parse(await fs.readFile(completed.report,'utf8'));
  assert.match(audit[0].error,/OCR NOT RUN/);
  await fs.rm(folder,{recursive:true,force:true});
});
