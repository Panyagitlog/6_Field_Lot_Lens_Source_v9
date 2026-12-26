'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
let engine;
try{engine=require('../../electron/ojt/engine.cjs');}catch{ /* Dependency checked below. */ } // Requires npm install.
const verify=require('../../electron/ojt/verify.cjs');
test('Real PDF generation and OCR compare all eight populated fields',{timeout:300000},async t=>{
  if(!engine){t.skip('npm dependencies not installed');return;}
  const diagnostics=await verify.diagnose();
  if(!diagnostics.ready){t.skip('Tesseract / Poppler not installed');return;}
  const values=[
    'Aarav Patil','B.Voc. Manufacturing Technology','DMCFSJU90001',
    'Production - Trainee','01/06/2026 to 30/11/2026',
    '0000000000\nstudent1@example.com\nSample Colony, Pune, Maharashtra',
    'Demo Manufacturing Pvt. Ltd.\nSample Industrial Area, Pune','Demo Supervisor'
  ];
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ojt-real-ocr-'));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const pdf=path.join(dir,'DMCFSJU90001.pdf');
  await fs.writeFile(pdf,await engine.render(values));
  const fields=await verify.verify(pdf,values);
  assert.equal(fields.length,8);
  assert.deepEqual(fields.filter(x=>x.status!=='MATCH').map(x=>({field:x.index,status:x.status,ocr:x.ocr,embedded:x.embedded})),[]);
  const imported=await engine.read(path.join(__dirname,'../../OJT_Studio_Test_Input.xlsx'));
  assert.equal(imported.missing.length,0,'all eight Excel headers should be recognized');
  assert.ok(imported.rows.some(x=>!x.empty),'Excel contains sample student records');
});
