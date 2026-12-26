'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {Worker}=require('node:worker_threads');
const root=path.resolve(__dirname,'../..');
async function runScenario(t,mode,sourceDir){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ojt-recheck-test-'));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const folders=['01_Verified_PDFs','02_Manual_Review','04_Reports'];
  for(const name of folders)await fs.mkdir(path.join(dir,name),{recursive:true});
  const original=path.join(dir,sourceDir,'DMCFSJU90001.pdf');
  await fs.writeFile(original,'PDF ORIGINAL BEFORE RECHECK');
  const mock=path.join(dir,'stub.cjs');
  await fs.writeFile(mock,`
    const path=require('node:path');const fs=require('node:fs/promises');
    const engine=path.join(${JSON.stringify(root)},'electron/ojt/engine.cjs');
    const verification=path.join(${JSON.stringify(root)},'electron/ojt/verify.cjs');
    require.cache[engine]={id:engine,filename:engine,loaded:true,exports:{
      headers:['Name','Skill','JU','Role','Period','Contact','Company','Supervisor'],
      render:async()=>Buffer.from('PDF REGENERATED FROM EXCEL'),
      report:async(dir,rows,missing,audit)=>{const f=path.join(dir,'test-result.json');await fs.writeFile(f,JSON.stringify({rows,audit}));return f;}
    }};
    require.cache[verification]={id:verification,filename:verification,loaded:true,exports:{
      preflight:async()=>{if(${JSON.stringify(mode)}==='missing')throw Error('OCR tools not installed');return {ready:true}},
      verify:async(file,values,attempt)=>{
        const mode=${JSON.stringify(mode)};
        let status='MATCH';
        if(mode==='uncertain')status='OCR_REVIEW';
        if((mode==='wrong-first'||mode==='wrong-then-uncertain') && attempt===0)status='PDF_MISMATCH';
        if(mode==='wrong-then-uncertain' && attempt>0)status='OCR_REVIEW';
        return Array.from({length:8},(_,index)=>({index,expected:values[index]||'',embedded:'',ocr:'',status,ocrPass:'MOCK'}));
      }
    }};
  `);
  const rows=[{row:2,values:['Test Student','','DMCFSJU90001','','','','',''],empty:false,warnings:[]}];
  const w=new Worker(path.join(root,'electron/ojt/recheck-worker.cjs'),{
    workerData:{data:{rows,missing:[]},dir},execArgv:['--require',mock]
  });
  const messages=[];
  await new Promise((resolve,reject)=>{
    w.on('message',msg=>messages.push(msg));w.on('error',reject);
    w.on('exit',code=>code===0?resolve():reject(Error('Worker exited with status '+code)));
  });
  return {dir,messages,original,verified:path.join(dir,'01_Verified_PDFs','DMCFSJU90001.pdf'),review:path.join(dir,'02_Manual_Review')};
}
test('Verify existing: correct manual-review PDF promoted and archived, no overwrite',async t=>{
  const x=await runScenario(t,'correct','02_Manual_Review');
  assert.equal((x.messages.find(m=>m.type==='complete')||{}).results.verified,1);
  assert.equal(await fs.readFile(x.verified,'utf8'),'PDF ORIGINAL BEFORE RECHECK');
  assert.equal((await fs.readdir(path.join(x.dir,'04_Reports','Rechecked_Source_Archive'))).length,1);
  assert.equal((await fs.readdir(x.review)).length,0);
});
test('Verify existing: incorrect verified PDF quarantined; regenerate from Excel',async t=>{
  const x=await runScenario(t,'wrong-first','01_Verified_PDFs');
  const complete=x.messages.find(m=>m.type==='complete');
  assert.equal(complete.results.verified,1);
  assert.equal(await fs.readFile(x.verified,'utf8'),'PDF REGENERATED FROM EXCEL');
  const quarantined=(await fs.readdir(x.review)).find(n=>n.includes('QUARANTINED'));
  assert.ok(quarantined);
  assert.equal(await fs.readFile(path.join(x.review,quarantined),'utf8'),'PDF ORIGINAL BEFORE RECHECK');
});
test('Verify existing: uncertain OCR on verified file quarantines instead of approving',async t=>{
  const x=await runScenario(t,'uncertain','01_Verified_PDFs');
  assert.equal(x.messages.find(m=>m.type==='complete').results.review,1);
  await assert.rejects(fs.access(x.verified));
  assert.equal((await fs.readdir(x.review)).filter(x=>x.endsWith('.pdf')).length,1);
});

test('Verify existing: missing OCR quarantines already-verified PDF and records why',async t=>{
  const x=await runScenario(t,'missing','01_Verified_PDFs');
  assert.equal(x.messages.find(m=>m.type==='complete').results.review,1);
  await assert.rejects(fs.access(x.verified));
  const quarantined=(await fs.readdir(x.review)).find(n=>n.includes('RECHECK_PENDING'));
  assert.ok(quarantined);
  const detail=JSON.parse(await fs.readFile(path.join(x.dir,'04_Reports','test-result.json'),'utf8'));
  assert.match(detail.rows[0].error,/OCR NOT RUN/);
});

test('Verify existing: after regeneration with uncertain OCR, retain regenerated PDF for review and archive original',async t=>{
  const x=await runScenario(t,'wrong-then-uncertain','01_Verified_PDFs');
  const completed=x.messages.find(m=>m.type==='complete');
  assert.equal(completed.results.review,1);
  await assert.rejects(fs.access(x.verified));
  const reviewed=path.join(x.review,'DMCFSJU90001.pdf');
  assert.equal(await fs.readFile(reviewed,'utf8'),'PDF REGENERATED FROM EXCEL');
  const backups=await fs.readdir(path.join(x.dir,'04_Reports','Rechecked_Source_Archive'));
  assert.equal(backups.length,1);
  assert.equal(await fs.readFile(path.join(x.dir,'04_Reports','Rechecked_Source_Archive',backups[0]),'utf8'),'PDF ORIGINAL BEFORE RECHECK');
});
