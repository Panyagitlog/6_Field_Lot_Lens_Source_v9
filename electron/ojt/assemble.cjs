'use strict';
// Merge: replace handwritten OJT first page with the generated OJT page.
// Source documents are NEVER modified. Filename matching is not identity verification.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { constants } = require('node:fs');
const inspector = require('./inspect-handwritten.cjs');
const checkTools = require('./verify.cjs');

const MERGED_FOLDER = '03_Merged_PDFs';
const USUAL_PAGES = 7; // Other page counts are merged too, with a note.
const CODE_RE = /(?:^|[^A-Z0-9])DMCFSJU\s*[-_]?\s*(\d{3,})(?=$|[^0-9])/i;
function codeOf(name) {
  const found = path.basename(String(name)).match(CODE_RE);
  return found ? 'DMCFSJU' + found[1] : null;
}
const isPdf = n => /\.pdf$/i.test(n) && !path.basename(n).startsWith('~');
const sortNames = (a, b) => a.localeCompare(b, 'en', {numeric: true});
function isInside(folder, location) {
  const rel = path.relative(path.resolve(folder), path.resolve(location));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
async function getPdfs(folder, maxDepth = 0) {
  const found = [];
  async function visit(d, level) {
    for (const ent of await fs.readdir(d, {withFileTypes: true})) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(d, ent.name);
      if (ent.isFile() && isPdf(ent.name)) found.push(full);
      else if (ent.isDirectory() && level < maxDepth) await visit(full, level + 1);
    }
  }
  await visit(folder, 0);
  return found.sort(sortNames);
}
async function resolveGenerated(folder) {
  const root = path.resolve(folder);
  const b = path.basename(root).toLowerCase();
  const folders = [];
  if (b === '01_verified_pdfs' || b === '02_manual_review') {
    folders.push({folder: root, source: b === '01_verified_pdfs' ? 'OCR_VERIFIED' : 'MANUAL_REVIEW'});
  } else {
    for (const [part, source] of [['01_Verified_PDFs','OCR_VERIFIED'],['02_Manual_Review','MANUAL_REVIEW']]) {
      const d = path.join(root, part);
      if ((await fs.stat(d).catch(() => null))?.isDirectory()) folders.push({folder: d, source});
    }
    if (!folders.length) folders.push({folder: root, source: 'UNCONFIRMED'});
  }
  const files = [];
  for (const {folder: dir, source} of folders) {
    for (const f of await getPdfs(dir)) files.push({path: f, source});
  }
  return files;
}
function groupByCode(files) {
  const groups = new Map();
  const withoutCode = [];
  for (const f of files) {
    const code = codeOf(f.path);
    if (!code) { withoutCode.push(f); continue; }
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(f);
  }
  return {groups, withoutCode};
}
async function scanFolders(generatedDir, handwrittenDir) {
  const genRoot = path.resolve(generatedDir);
  const handRoot = path.resolve(handwrittenDir);
  if (genRoot === handRoot) throw new Error('Generated and handwritten PDF folders must be different.');
  for (const d of [genRoot, handRoot]) {
    if (!(await fs.stat(d).catch(() => null))?.isDirectory()) throw new Error('Not a folder: ' + d);
  }
  const gens = await resolveGenerated(genRoot);
  const hands = (await getPdfs(handRoot, 1)).map(p => ({path: p, source: 'HANDWRITTEN'}));
  const gg = groupByCode(gens), hh = groupByCode(hands);
  const codes = [...new Set([...gg.groups.keys(), ...hh.groups.keys()])].sort(sortNames);
  const rows = [];
  for (const code of codes) {
    const g = gg.groups.get(code) || [], h = hh.groups.get(code) || [];
    // A verified source takes priority when both verified and manual-review PDFs exist.
    const verified = g.filter(f => f.source === 'OCR_VERIFIED');
    const best = verified.length ? verified : g;
    const duplicateGenerated = best.length > 1 || (!verified.length && g.length > 1);
    const duplicateHandwritten = h.length > 1;
    let status = 'READY'; const notes = [];
    if (!h.length) {status='MISSING_HANDWRITTEN';notes.push('No handwritten PDF has this code.');}
    else if (!g.length) {status='MISSING_GENERATED';notes.push('No generated OJT PDF has this code.');}
    else if (duplicateGenerated || duplicateHandwritten) {status='DUPLICATE';notes.push('Ambiguous filename match; document not assembled.');}
    else if (best[0].source !== 'OCR_VERIFIED') {status='SOURCE_PENDING_OCR';notes.push('Generated PDF is in Manual Review or outside the verified folder. It can still be merged.');}
    if (g.length > 1 && verified.length === 1) notes.push('OCR-verified generated PDF was preferred over a manual-review copy.');
    notes.push('Enrollment filenames matched; page 1 will be replaced when merging.');
    rows.push({code, handwritten:h[0]?.path||null, generated:best[0]?.path||null, generatedSource:best[0]?.source||null, status, notes});
  }
  for (const f of gg.withoutCode) rows.push({code:'',handwritten:null,generated:f.path,generatedSource:f.source,status:'NO_CODE_GENERATED',notes:['Generated PDF filename contains no DMCFSJU number.']});
  for (const f of hh.withoutCode) rows.push({code:'',handwritten:f.path,generated:null,generatedSource:null,status:'NO_CODE_HANDWRITTEN',notes:['Handwritten PDF filename contains no DMCFSJU number.']});
  const ready = rows.filter(r => ['READY','SOURCE_PENDING_OCR'].includes(r.status)).length;
  return { generatedDir:genRoot, handwrittenDir:handRoot, rows, summary:{handwritten:hands.length,generated:gens.length,matched:ready,verifiedSource:rows.filter(r=>r.status==='READY').length,reviewSource:rows.filter(r=>r.status==='SOURCE_PENDING_OCR').length,issues:rows.length-ready} };
}
function cleanName(n) {return n.replace(/[^A-Za-z0-9_-]/g, '_').slice(0,96);}
async function copyUnique(dir, base, content) {
  await fs.mkdir(dir, {recursive: true});
  const temp = path.join(dir, '.assembling-' + crypto.randomUUID() + '.tmp');
  try {
    await fs.writeFile(temp,content,{flag:'wx'});
    for (let i=0; i<1; i++) {
      const dest = path.join(dir, base + '.pdf');
      try {
        await fs.copyFile(temp, dest, constants.COPYFILE_EXCL);
        return dest;
      } catch (err) { if (err.code === 'EEXIST') throw new Error('Already merged: ' + base + '.pdf. Existing output preserved.');
        throw err; }
    }
    throw new Error('Too many filenames already exist for ' + base);
  } finally {await fs.rm(temp,{force:true});}
}
async function assemblePair(generated, handwritten) {
  const {PDFDocument} = require('pdf-lib');
  const [newSrc, oldSrc] = await Promise.all([fs.readFile(generated),fs.readFile(handwritten)]);
  let next,prev;
  try {
    next = await PDFDocument.load(newSrc, {ignoreEncryption: false});
    prev = await PDFDocument.load(oldSrc, {ignoreEncryption: false});
  } catch (err) {throw new Error('Cannot open source PDF: ' + err.message);}
  if (next.getPageCount() !== 1) throw new Error('Generated OJT PDF must have exactly 1 page; found ' + next.getPageCount());
  const output = await PDFDocument.create();
  const [first] = await output.copyPages(next,[0]);
  output.addPage(first);
  if (prev.getPageCount() > 1) {
    const rest = await output.copyPages(prev,Array.from({length: prev.getPageCount()-1},(_,i)=>i+1));
    for (const p of rest) output.addPage(p);
  }
  const bytes = Buffer.from(await output.save({useObjectStreams:true}));
  // Structural validation - output should retain handwritten input's page count.
  const check = await PDFDocument.load(bytes);
  if (check.getPageCount() !== prev.getPageCount()) throw new Error('Output page count differs from handwritten original.');
  return {bytes, originalPages:prev.getPageCount(), outputPages:check.getPageCount()};
}
function csvValue(v) {const s=String(v??'').replace(/^[=+@\-\t\r]/,'\'$&');return '"'+s.replace(/"/g,'""')+'"';}
async function writeReport(root, results) {
  const dir=path.join(root,'04_Reports');await fs.mkdir(dir,{recursive:true});
  const columns=['Enrollment ID','Outcome','Generated PDF status','Identity OCR','Handwritten OCR codes','Expected student',
    'Input pages','Output pages','Handwritten source','Generated source','Merged PDF','Notes'];
  const lines=[columns.map(csvValue).join(',')];
  for(const r of results){
    const id=r.inspection?.identity||{};
    const detail=[r.code,r.resultStatus||r.status,r.generatedSource,id.status||'NOT_CHECKED',(id.ocrCodes||[]).join('; '),id.expectedName||'',
      r.originalPages,r.outputPages,r.handwritten,r.generated,r.destination,
      [...(r.notes||[]),id.reason||'',...(r.inspection?.inspectionErrors||[])].filter(Boolean).join(' | ')];
    lines.push(detail.map(csvValue).join(','));
  }
  const report=path.join(dir,'OJT_Merge_Audit_'+Date.now()+'.csv');
  await fs.writeFile(report,'\uFEFF'+lines.join('\r\n')+'\r\n','utf8');
  return report;
}
async function assembleBatch({generatedDir,handwrittenDir,outputRoot,onProgress=()=>{},shouldStop=()=>false}) {
  const scan=await scanFolders(generatedDir,handwrittenDir);
  const root=path.resolve(outputRoot);
  if(isInside(scan.handwrittenDir,root))throw new Error('The output location cannot be inside the handwritten source folder.');
  let ocrReady=false;
  try{await checkTools.preflight();ocrReady=true;}catch{ /* Merging works without OCR; only the wrong-student check is skipped. */ }
  const results=[];
  for(const [i,src] of scan.rows.entries()){
    const row={...src,destination:'',originalPages:0,outputPages:0,inspection:null};
    if(shouldStop()){row.resultStatus='CANCELLED';results.push(row);break;}
    if(src.status==='READY'||src.status==='SOURCE_PENDING_OCR'){
      try{
        // Only block when the handwritten page 1 clearly shows another student's enrollment number.
        // An unreadable page, or missing OCR tools, never stops the merge.
        row.inspection={identity:{status:'NOT_CHECKED'},inspectionErrors:[]};
        if(ocrReady){
          try{row.inspection.identity=await inspector.identity(src.handwritten,src.generated,src.code);}
          catch(err){row.inspection.inspectionErrors.push('Identity OCR: '+err.message);}
          if(row.inspection.identity.status==='IDENTITY_MISMATCH'){
            row.resultStatus='BLOCKED_IDENTITY_MISMATCH';
            row.error=row.inspection.identity.reason;
          }
        }
        if(row.resultStatus!=='BLOCKED_IDENTITY_MISMATCH'){
          const merged=await assemblePair(src.generated,src.handwritten);
          row.originalPages=merged.originalPages;row.outputPages=merged.outputPages;
          row.destination=await copyUnique(path.join(root,MERGED_FOLDER),cleanName(src.code),merged.bytes);
          row.resultStatus='MERGED';
          if(merged.originalPages!==USUAL_PAGES){
            row.message='Handwritten PDF has '+merged.originalPages+' pages instead of the usual '+USUAL_PAGES+'; all pages after page 1 were kept.';
            row.notes.push(row.message);
          }
        }
      }catch(err){row.resultStatus='FAILED';row.notes.push(err.message);row.error=err.message;}
    }else row.resultStatus=src.status;
    results.push(row);
    onProgress({done:i+1,total:scan.rows.length,row:{code:row.code,status:row.resultStatus,output:row.destination,message:row.error||row.message||(row.resultStatus==='MERGED'?'':row.notes[0]||'')}});
  }
  const report=await writeReport(root,results);
  return {report,outputRoot:root,results,summary:{assembled:results.filter(r=>r.resultStatus==='MERGED').length,
    blocked:results.filter(r=>r.resultStatus==='BLOCKED_IDENTITY_MISMATCH').length,
    failed:results.filter(r=>r.resultStatus==='FAILED').length,
    skipped:results.filter(r=>!['MERGED','BLOCKED_IDENTITY_MISMATCH','FAILED'].includes(r.resultStatus)).length}};
}
module.exports={codeOf,getPdfs,scanFolders,assemblePair,assembleBatch,writeReport,isInside};
