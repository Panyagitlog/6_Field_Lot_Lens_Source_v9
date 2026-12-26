'use strict';
/** Independently recheck PDFs already saved in the output folders.
 * Does not declare a document verified unless BOTH its embedded PDF field text
 * and independently rendered OCR match the imported Excel row.
 * Never overwrites a source PDF, including on regeneration.
 */
const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {constants}=require('node:fs');
const engine=require('./engine.cjs');
const verify=require('./verify.cjs');
const {codeOf}=require('./assemble.cjs');
let stopped=false,paused=false;
parentPort.on('message',m=>{if(m==='stop'){stopped=true;paused=false;}if(m==='pause')paused=true;if(m==='resume')paused=false;});
async function gate(){while(paused&&!stopped)await new Promise(r=>setTimeout(r,100));return !stopped;}
const isPdf=f=>/\.pdf$/i.test(f)&&!f.startsWith('~');
async function groupFiles(folder){const map=new Map();for(const name of await fs.readdir(folder).catch(()=>[])){
  if(!isPdf(name))continue;const code=codeOf(name);if(!code)continue;
  const entries=map.get(code)||[];entries.push(path.join(folder,name));map.set(code,entries);
}return map;}
function codeFromExcel(raw){const m=String(raw??'').replace(/\s/g,'').toUpperCase().match(/^(?:DMCFSJU)?(\d{3,})$/);return m?'DMCFSJU'+m[1]:null;}
async function archive(folder,source,code){
  await fs.mkdir(folder,{recursive:true});
  const target=path.join(folder,code+'_'+crypto.randomUUID()+'_'+path.basename(source));
  await fs.copyFile(source,target,constants.COPYFILE_EXCL);
  return target;
}
async function promote({source,original,code,verified,review,archiveDir,regenerated}){
  const dest=path.join(verified,code+'.pdf');
  const cameFromVerified=path.dirname(original)===verified;
  // If a previously 'verified' source proved incorrect, quarantine a full copy
  // before putting a newly regenerated PDF into that same official location.
  let quarantined='';
  if(cameFromVerified){
    quarantined=path.join(review,code+'_QUARANTINED_'+crypto.randomUUID().slice(0,8)+'.pdf');
    await fs.copyFile(original,quarantined,constants.COPYFILE_EXCL);
    await fs.rm(original);
  }
  // Atomic exclusive creation. Never overwrite a different student's output.
  await fs.copyFile(source,dest,constants.COPYFILE_EXCL);
  let warning='';
  if(path.dirname(original)===review){
    try{await archive(archiveDir,original,code);await fs.rm(original);}
    catch(err){warning='Source archival failed: '+err.message+'; original review PDF preserved.';}
  }
  if(regenerated)warning=[warning,'Incorrect PDF text regenerated from the Excel row. Original source retained in review/archive.'].filter(Boolean).join(' ');
  if(quarantined)warning=[warning,'Old verified PDF quarantined: '+path.basename(quarantined)].filter(Boolean).join(' ');
  return {file:path.basename(dest),warning};
}
async function processBatch(){
  const {data,dir}=workerData;
  const verified=path.join(dir,'01_Verified_PDFs'),review=path.join(dir,'02_Manual_Review'),reports=path.join(dir,'04_Reports');
  const archiveDir=path.join(reports,'Rechecked_Source_Archive');
  for(const d of [verified,review,reports])await fs.mkdir(d,{recursive:true});
  const results=[],audit=[];
  let ready=false,notReady='';
  try{await verify.preflight();ready=true;}catch(err){notReady=err.message;parentPort.postMessage({type:'warning',message:notReady});}
  const [verifiedByCode,reviewByCode]=await Promise.all([groupFiles(verified),groupFiles(review)]);
  const counts=new Map();for(const r of data.rows){if(!r.empty){const c=codeFromExcel(r.values[2]);if(c)counts.set(c,1+(counts.get(c)||0));}}
  const tmp=await fs.mkdtemp(path.join(dir,'.ojt-recheck-'));
  try{
    for(const student of data.rows){
      const result={...student,warnings:[...(student.warnings||[])],status:'Failed',filename:'',error:'',attempt:0};
      if(!await gate()){result.status='Cancelled';results.push(result);break;}
      if(student.empty){result.status='Skipped';}
      else{
        const code=codeFromExcel(student.values[2]);
        const existingVerified=code?(verifiedByCode.get(code)||[]):[];
        const existingReview=code?(reviewByCode.get(code)||[]):[];
        const current=existingVerified.length?existingVerified:existingReview;
        let candidate=current[0];
        try{
          if(!code)throw Error('Excel row has no valid DMCFSJU code.');
          if(counts.get(code)>1)throw Error('Duplicate DMCFSJU code in Excel.');
          if(current.length!==1)throw Error(current.length?'Multiple PDFs with the same code in source folder. Resolve manually.':'No generated PDF exists with enrollment code '+code);
          if(!ready){
            result.status='Review';
            result.error='OCR NOT RUN: '+notReady;
            result.filename=path.basename(candidate);
            // Recheck requested but cannot verify: the existing PDF must not
            // continue to appear in the verified folder as an approved result.
            if(existingVerified.length===1){
              const source=existingVerified[0];
              const target=path.join(review,code+'_RECHECK_PENDING_'+crypto.randomUUID().slice(0,8)+'.pdf');
              await fs.copyFile(source,target,constants.COPYFILE_EXCL);
              await fs.rm(source);
              result.filename=path.basename(target);
              result.warnings.push('Previously verified PDF moved to Manual Review because OCR tools were unavailable.');
            }
          }
          else{
            let regenerated=false;
            for(let attempt=0;attempt<=3;attempt++){
              if(!await gate()){result.status='Cancelled';break;}
              parentPort.postMessage({type:'stage',stage:attempt?'Regenerating PDF text':'Rechecking existing PDF',row:student.row,attempt});
              let fields;
              try{fields=await verify.verify(candidate,student.values,attempt);}
              catch(err){result.status='Review';result.error='Verification tool error: '+err.message;break;}
              audit.push(...fields.map(f=>({...f,row:student.row,attempt})));
              const bad=fields.filter(f=>f.status==='PDF_MISMATCH');
              const uncertain=fields.filter(f=>f.status==='OCR_REVIEW');
              if(!bad.length&&!uncertain.length){
                if(existingVerified.includes(candidate)){
                  result.filename=path.basename(candidate);result.status='Success';
                } else {
                  const promoted=await promote({source:candidate,original:current[0],code,verified,review,archiveDir,regenerated});
                  result.filename=promoted.file;result.status='Success';if(promoted.warning)result.warnings.push(promoted.warning);
                }
                break;
              }
              if(!bad.length){result.status='Review';result.error='PDF text matches Excel but image OCR remains uncertain: '+uncertain.map(f=>engine.headers[f.index]).join('; ');break;}
              result.error='PDF embedded text differs from Excel: '+bad.map(f=>engine.headers[f.index]).join('; ');
              if(attempt===3){result.status='Review';break;}
              const file=path.join(tmp,`${code}-${student.row}-retry${attempt+1}.pdf`);
              await fs.writeFile(file,await engine.render(student.values,attempt+1),{flag:'wx'});
              candidate=file;regenerated=true;
            }
            // Keep the latest regenerated candidate for human review, not merely
            // the incorrect original. Archive the old source before replacing it.
            if(result.status==='Review'&&regenerated){
              const previous=current[0];
              const backedUp=await archive(archiveDir,previous,code);
              await fs.rm(previous);
              const destination=path.join(review,code+'.pdf');
              try{await fs.copyFile(candidate,destination,constants.COPYFILE_EXCL);}
              catch(err){
                result.warnings.push('Previous PDF safely archived at '+backedUp);
                throw err;
              }
              result.filename=path.basename(destination);
              result.warnings.push('Regenerated candidate retained in Manual Review; previous source archived in 04_Reports.');
            }
            // A previously verified PDF with uncertain OCR cannot remain in
            // the approved directory simply because rechecking was inconclusive.
            else if(result.status==='Review'&&existingVerified.length===1){
              const source=existingVerified[0];
              const target=path.join(review,code+'_RECHECK_REQUIRED_'+crypto.randomUUID().slice(0,8)+'.pdf');
              await fs.copyFile(source,target,constants.COPYFILE_EXCL);
              await fs.rm(source);
              result.filename=path.basename(target);
              result.warnings.push('Previously verified PDF quarantined after failed recheck.');
            }
            if(result.status==='Review'&&!result.filename)result.filename=path.basename(current[0]);
          }
        }catch(err){result.status='Failed';result.error=err.code==='EEXIST'?'Verified PDF destination already exists; no files overwritten.':err.message;result.filename=candidate?path.basename(candidate):'';}
      }
      results.push(result);
      parentPort.postMessage({type:'progress',result:{row:result.row,status:result.status,filename:result.filename,error:result.error},done:results.length,total:data.rows.length});
    }
    const report=await engine.report(reports,results,data.missing,audit);
    parentPort.postMessage({type:'complete',mode:'recheck',report,results:{verified:results.filter(x=>x.status==='Success').length,review:results.filter(x=>x.status==='Review').length,failed:results.filter(x=>x.status==='Failed').length}});
  }finally{await fs.rm(tmp,{recursive:true,force:true});}
}
processBatch().catch(err=>parentPort.postMessage({type:'error',message:'PDF recheck failed: '+err.message})).finally(()=>parentPort.close());
