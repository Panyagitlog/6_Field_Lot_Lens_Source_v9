'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {codeOf, scanFolders, assembleBatch, assemblePair} = require('../../electron/ojt/assemble.cjs');
let PDFDocument;
try { PDFDocument=require('pdf-lib').PDFDocument; } catch { /* Dependency checked below. */ }
async function setup(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'ojt-assemble-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const d of ['generated/01_Verified_PDFs','generated/02_Manual_Review','handwritten','outputs'])await fs.mkdir(path.join(root,d),{recursive:true});
  return root;
}
async function makePdf(pages) {
  const p=await PDFDocument.create();
  for(let i=0;i<pages;i++)p.addPage([400+i,600+i]);
  return Buffer.from(await p.save());
}
test('DMCFSJU matching is exact and ignores other file names',()=>{
  assert.equal(codeOf('DMCFSJU90001.pdf'),'DMCFSJU90001');
  assert.equal(codeOf('OJT_DMCFSJU90002_Aarav.pdf'),'DMCFSJU90002');
  assert.equal(codeOf('ANOTHER90001.pdf'),null);
  assert.equal(codeOf('XDMCFSJU90001.pdf'),null);
});
test('review inputs are separated, unmatched and duplicate IDs are reported',async t=>{
  const r=await setup(t);
  for(const f of ['generated/02_Manual_Review/OJT_DMCFSJU90001_Name.pdf','handwritten/DMCFSJU90001.pdf','handwritten/DMCFSJU90002.pdf','generated/01_Verified_PDFs/OJT_DMCFSJU90003_Name.pdf'])await fs.writeFile(path.join(r,f),Buffer.from('test'));
  const preview=await scanFolders(path.join(r,'generated'),path.join(r,'handwritten'));
  assert.deepEqual(preview.summary,{handwritten:2,generated:2,matched:1,verifiedSource:0,reviewSource:1,issues:2});
  assert.equal(preview.rows.find(x=>x.code==='DMCFSJU90001').status,'SOURCE_PENDING_OCR');
  assert.equal(preview.rows.find(x=>x.code==='DMCFSJU90002').status,'MISSING_GENERATED');
  assert.equal(preview.rows.find(x=>x.code==='DMCFSJU90003').status,'MISSING_HANDWRITTEN');
  await fs.writeFile(path.join(r,'generated/02_Manual_Review/OJT_DMCFSJU90001_Dupe.pdf'),Buffer.from('test'));
  const duplicate=await scanFolders(path.join(r,'generated'),path.join(r,'handwritten'));
  assert.equal(duplicate.rows.find(x=>x.code==='DMCFSJU90001').status,'DUPLICATE');
});
test('a verified generated copy takes priority over a review copy',async t=>{
  const r=await setup(t);
  for(const f of ['generated/01_Verified_PDFs/OJT_DMCFSJU90001_Name.pdf','generated/02_Manual_Review/OJT_DMCFSJU90001_Name.pdf','handwritten/DMCFSJU90001.pdf'])await fs.writeFile(path.join(r,f),'pdf');
  const found=await scanFolders(path.join(r,'generated'),path.join(r,'handwritten'));
  assert.equal(found.rows[0].status,'READY');
  assert.equal(found.rows[0].generatedSource,'OCR_VERIFIED');
});
test('replace only page 1, preserve original page count, keep inputs immutable', {skip:!PDFDocument && 'pdf-lib not installed in this environment'}, async t=>{
  const root=await setup(t), g=path.join(root,'generated/02_Manual_Review/OJT_DMCFSJU90001_Name.pdf'),h=path.join(root,'handwritten/DMCFSJU90001.pdf');
  const old=await makePdf(7);const newer=await makePdf(1);await fs.writeFile(h,old);await fs.writeFile(g,newer);
  const one=await assemblePair(g,h);
  assert.equal(one.outputPages,7);
  const doc=await PDFDocument.load(one.bytes);
  assert.deepEqual(doc.getPage(0).getSize(),{width:400,height:600});
  assert.deepEqual(doc.getPage(1).getSize(),{width:401,height:601});
  const result=await assembleBatch({generatedDir:path.join(root,'generated'),handwrittenDir:path.join(root,'handwritten'),outputRoot:path.join(root,'outputs')});
  assert.equal(result.summary.assembled,1);
  const outputs=await fs.readdir(path.join(root,'outputs/03_Merged_PDFs'));
  assert.equal(outputs.length,1);
  assert.deepEqual(await fs.readFile(h),old);
  assert.deepEqual(await fs.readFile(g),newer);
  // A repeat must not overwrite the first assembled output.
  await assembleBatch({generatedDir:path.join(root,'generated'),handwrittenDir:path.join(root,'handwritten'),outputRoot:path.join(root,'outputs')});
  assert.equal((await fs.readdir(path.join(root,'outputs/03_Merged_PDFs'))).length,1);
});
test('any handwritten page count merges, with a note when it is not 7', {skip:!PDFDocument && 'pdf-lib not installed in this environment'}, async t=>{
  const root=await setup(t),counts={DMCFSJU90001:6,DMCFSJU90002:7,DMCFSJU90003:8,DMCFSJU90004:14,DMCFSJU90005:21};
  for(const [code,pages] of Object.entries(counts)){
    await fs.writeFile(path.join(root,'generated/01_Verified_PDFs/OJT_'+code+'_Name.pdf'),await makePdf(1));
    await fs.writeFile(path.join(root,'handwritten/'+code+'.pdf'),await makePdf(pages));
  }
  const seen=[];
  const result=await assembleBatch({generatedDir:path.join(root,'generated'),handwrittenDir:path.join(root,'handwritten'),outputRoot:path.join(root,'outputs'),onProgress:p=>seen.push(p.row)});
  assert.deepEqual(result.summary,{assembled:5,blocked:0,failed:0,skipped:0});
  for(const [code,pages] of Object.entries(counts)){
    const doc=await PDFDocument.load(await fs.readFile(path.join(root,'outputs/03_Merged_PDFs',code+'.pdf')));
    assert.equal(doc.getPageCount(),pages);
    const row=seen.find(r=>r.code===code);
    assert.equal(row.status,'MERGED');
    if(pages===7)assert.equal(row.message,'');else assert.match(row.message,new RegExp('has '+pages+' pages'));
  }
});
test('a handwritten page showing another enrollment number is still blocked', {skip:!PDFDocument && 'pdf-lib not installed in this environment'}, async t=>{
  const root=await setup(t),inspector=require('../../electron/ojt/inspect-handwritten.cjs'),tools=require('../../electron/ojt/verify.cjs');
  t.mock.method(tools,'preflight',async()=>{});
  t.mock.method(inspector,'identity',async()=>({status:'IDENTITY_MISMATCH',reason:'different number'}));
  await fs.writeFile(path.join(root,'generated/01_Verified_PDFs/OJT_DMCFSJU90001_Name.pdf'),await makePdf(1));
  await fs.writeFile(path.join(root,'handwritten/DMCFSJU90001.pdf'),await makePdf(7));
  const result=await assembleBatch({generatedDir:path.join(root,'generated'),handwrittenDir:path.join(root,'handwritten'),outputRoot:path.join(root,'outputs')});
  assert.deepEqual(result.summary,{assembled:0,blocked:1,failed:0,skipped:0});
  await assert.rejects(fs.readdir(path.join(root,'outputs/03_Merged_PDFs')));
});
