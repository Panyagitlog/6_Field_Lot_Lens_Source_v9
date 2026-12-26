'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs/promises');
const path=require('node:path');
const e=require('./engine.cjs');
const v=require('./verify.cjs');
let paused=false,stopped=false;
parentPort.on('message',m=>{if(m==='pause')paused=true;if(m==='resume')paused=false;if(m==='stop'){stopped=true;paused=false;}});
async function gate(){while(paused&&!stopped)await new Promise(r=>setTimeout(r,100));return !stopped;}
function enrolmentCode(raw) {
  const match=String(raw??'').replace(/\s/g,'').toUpperCase().match(/^(?:DMCFSJU)?(\d{3,})$/);
  return match?'DMCFSJU'+match[1]:null;
}
async function saveOfficial(folder,code,bytes){
  const file=path.join(folder,code+'.pdf');
  // Never overwrite an earlier student PDF silently.
  await fs.writeFile(file,bytes,{flag:'wx'});
  return path.basename(file);
}
async function processBatch(){
  const {data,dir}=workerData;
  const results=[],audit=[];
  const verified=path.join(dir,'01_Verified_PDFs');
  const review=path.join(dir,'02_Manual_Review');
  const reports=path.join(dir,'04_Reports');
  for(const folder of [verified,review,reports])await fs.mkdir(folder,{recursive:true});
  let ocrReady=false,ocrError='';
  try{await v.preflight();ocrReady=true;}
  catch(err){ocrError=err.message;parentPort.postMessage({type:'warning',message:ocrError+' Generated files will be marked for review.'});}
  const codeCounts=new Map();
  for(const r of data.rows){if(r.empty)continue;const c=enrolmentCode(r.values[2]);if(c)codeCounts.set(c,(codeCounts.get(c)||0)+1);}
  const tmp=await fs.mkdtemp(path.join(dir,'.ojt-processing-'));
  try {
    for(const r of data.rows){
      const result={...r,status:'Failed',filename:'',error:'',warnings:[...(r.warnings||[])]};
      if(!await gate()) result.status='Cancelled';
      else if(r.empty) result.status='Skipped';
      else try {
        const code=enrolmentCode(r.values[2]);
        const candidate=path.join(tmp,`candidate-${r.row}.pdf`);
        if(code && codeCounts.get(code)>1){
          result.status='Failed';result.error='Duplicate enrollment code in Excel: '+code+'. Correct before generation.';
        } else if(!code) {
          const bytes=await e.render(r.values);
          result.filename=await e.saveUnique(review,`ROW_${r.row}_MISSING_DMCFSJU_CODE`,bytes);
          result.status='Review';result.error='Missing/invalid DMCFSJU enrollment number. Filename requires correction.';
        } else if(!ocrReady) {
          parentPort.postMessage({type:'stage',stage:'Generating (OCR unavailable)',row:r.row,attempt:0});
          const bytes=await e.render(r.values);
          result.filename=await saveOfficial(review,code,bytes);
          result.status='Review';result.error='OCR NOT RUN: '+ocrError;
          result.warnings.push('Independent OCR verification still required');
        } else {
          for(let attempt=0;attempt<=3;attempt++){
            if(!await gate()){result.status='Cancelled';break;}
            parentPort.postMessage({type:'stage',stage:attempt?'Regenerating incorrect PDF text':'Generating PDF',row:r.row,attempt});
            const bytes=await e.render(r.values,attempt);
            await fs.writeFile(candidate,bytes);
            parentPort.postMessage({type:'stage',stage:'Checking PDF text + OCR',row:r.row,attempt});
            let fields;
            try{fields=await v.verify(candidate,r.values,attempt);}
            catch(err){
              result.filename=await saveOfficial(review,code,bytes);
              result.status='Review';result.error='OCR FAILED: '+err.message;
              result.warnings.push('OCR tool error requires manual verification');break;
            }
            audit.push(...fields.map(f=>({...f,row:r.row,attempt})));
            result.attempt=attempt;
            if(!await gate()){result.status='Cancelled';break;}
            const pdfMismatches=fields.filter(f=>f.status==='PDF_MISMATCH');
            const ocrUncertain=fields.filter(f=>f.status==='OCR_REVIEW');
            if(!pdfMismatches.length && !ocrUncertain.length){
              result.filename=await saveOfficial(verified,code,bytes);
              result.status='Success';result.error='';break;
            }
            if(!pdfMismatches.length && ocrUncertain.length){
              result.filename=await saveOfficial(review,code,bytes);
              result.status='Review';
              result.error='PDF text matches Excel; OCR uncertain: '+ocrUncertain.map(f=>e.headers[f.index]).join('; ');
              result.warnings.push('OCR uncertain; no unnecessary PDF regeneration performed');break;
            }
            result.error='Generated text mismatch: '+pdfMismatches.map(f=>e.headers[f.index]).join('; ');
            if(attempt===3){
              result.filename=await saveOfficial(review,code,bytes);
              result.status='Review';result.warnings.push('PDF text mismatch after three regenerations');
            }
          }
        }
      }catch(err){result.status='Failed';result.error=err.code==='EEXIST'?`DMCFSJU PDF already exists in output. Existing file was not overwritten: ${err.path||''}`:err.message;}
      results.push(result);
      parentPort.postMessage({type:'progress',result:{row:r.row,status:result.status,filename:result.filename,error:result.error},done:results.length,total:data.rows.length});
      await new Promise(resolve=>setImmediate(resolve));
    }
    const report=await e.report(reports,results,data.missing,audit);
    parentPort.postMessage({type:'complete',report,ocrReady,results:{verified:results.filter(r=>r.status==='Success').length,review:results.filter(r=>r.status==='Review').length,failed:results.filter(r=>r.status==='Failed').length}});
  } finally {await fs.rm(tmp,{recursive:true,force:true});}
}
processBatch().catch(err=>{parentPort.postMessage({type:'error',message:'OJT batch failed: '+err.message});}).finally(()=>parentPort.close());
