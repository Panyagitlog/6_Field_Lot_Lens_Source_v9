'use strict';
const $=id=>document.getElementById(id),api=window.parent.ojt;
const unsubscribe=[];
window.addEventListener('pagehide',()=>unsubscribe.forEach(off=>off()));
window.suiteState=()=>({busy:generationBusy||mergeBusy,dirty:false});
window.setSuiteTheme=v=>applyTheme(v);
let workbook=null,outputDir='',generationBusy=false,mergeBusy=false,pdfUrl=null,operation='generation';
let passed=0,pending=0,failed=0,mergePreview=null,mergeScanned=false;
function message(id,text,bad=false){const el=$(id);el.textContent=text;el.style.color=bad?'var(--error)':'';}
function bind(id,fn){$(id).addEventListener('click',async()=>{
 try{await fn();}catch(err){message(id.startsWith('merge')||id.startsWith('pick')?'mergeStatus':'status',err.message||String(err),true);}
});}
function mode(){return localStorage.getItem('ojt-theme')||'system';}
function applyTheme(v){
 localStorage.setItem('ojt-theme',v);
 const dark=v==='dark'||(v==='system'&&window.matchMedia('(prefers-color-scheme:dark)').matches);
 document.body.dataset.appearance=dark?'dark':'light';
 document.querySelectorAll('.theme-choice').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===v)));
}
document.querySelectorAll('.theme-choice').forEach(b=>b.addEventListener('click',()=>applyTheme(b.dataset.theme)));
window.matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>{if(mode()==='system')applyTheme('system');});
applyTheme(mode());
const navItems=[...document.querySelectorAll('.nav-item')];
navItems.forEach(item=>item.addEventListener('click',()=>{navItems.forEach(n=>n.classList.remove('active'));item.classList.add('active');}));
async function refreshSettings(){
 const current=await api.settings();
 outputDir=current.outputRoot;
 $('dir').textContent=outputDir;
 $('folderBadge').textContent='Saved location';
 await refreshMergeDefaults();
 updateControls();
}
function updateControls(){
 $('start').disabled=generationBusy||mergeBusy||!workbook||!workbook.rows.some(r=>!r.empty);
 $('recheck').disabled=generationBusy||mergeBusy||!workbook||!workbook.rows.some(r=>!r.empty);
 $('preview').disabled=!workbook||!$('student').value;
 for(const id of ['pause','resume','stop'])$(id).disabled=!generationBusy;
 for(const id of ['import','folder','sheet'])$(id).disabled=generationBusy||mergeBusy||(id==='sheet'&&!workbook);
 $('openFolder').disabled=!outputDir;
 $('inputBadge').textContent=workbook?'Workbook imported':'Awaiting workbook';
 $('runBadge').textContent=generationBusy?'Working':'Ready';
 $('mergeBadge').textContent=mergeBusy?'Merging':'Ready';
 for(const id of ['mergeScan','pickGenerated','resetGenerated','pickHandwritten'])$(id).disabled=generationBusy||mergeBusy;
 $('mergeStart').disabled=generationBusy||mergeBusy||!mergeScanned||!mergePreview?.summary?.matched;
 $('mergeStop').disabled=!mergeBusy;
}
function searchStudents(){
 const q=$('search').value.toLowerCase();
 const opts=(workbook?.rows||[]).filter(r=>!r.empty&&r.values.join(' ').toLowerCase().includes(q))
   .map(r=>new Option(`${r.row} · ${r.values[0]||'Unnamed student'} · ${r.values[2]||'No code'}`,String(r.row)));
 $('student').replaceChildren(...opts);
 updateControls();
}
function imported(data){
 if(!data)return;
 workbook=data;
 $('file').textContent=data.file;
 $('sheet').replaceChildren(...data.sheets.map(s=>new Option(s,s,s===data.sheet,s===data.sheet)));
 const available=data.rows.filter(r=>!r.empty);
 const missing=data.missing||[];
 message('validation',`${available.length} student rows ready · ${missing.length?'Missing columns: '+missing.join(', '):'All 8 column headings recognized'}`);
 message('status','Workbook imported. Ready to generate.');
 searchStudents();updateControls();
}
bind('import',async()=>imported(await api.import()));
$('sheet').addEventListener('change',async()=>{try{imported(await api.sheet($('sheet').value));}catch(err){message('status',err.message,true);}});
$('search').addEventListener('input',searchStudents);
bind('folder',async()=>{outputDir=await api.folder();await refreshSettings();message('status','The output folder will be used for generation, verification and merging.');mergeScanned=false;mergePreview=null;updateControls();});
bind('template',()=>api.template());
bind('preview',async()=>{
 const data=await api.preview(Number($('student').value));
 if(pdfUrl)URL.revokeObjectURL(pdfUrl);
 pdfUrl=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'application/pdf'}));
 $('pdf').src=pdfUrl;$('modal').showModal();
});
bind('close',async()=>{$('modal').close();$('pdf').removeAttribute('src');if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=null;});
function resetGeneration(){
 passed=pending=failed=0;
 for(const id of ['verifiedCount','reviewCount','failedCount'])$(id).textContent='0';
 $('percent').textContent='0%';$('progress').max=1;$('progress').value=0;$('log').textContent='';
}
bind('start',async()=>{
 resetGeneration();operation='generation';generationBusy=true;updateControls();
 try{await api.start();message('status','Generating and independently verifying PDFs…');}
 catch(err){generationBusy=false;updateControls();throw err;}
});
bind('recheck',async()=>{
 resetGeneration();operation='recheck';generationBusy=true;updateControls();
 try{await api.recheck();message('status','Verifying existing PDFs against Excel + image OCR…');}
 catch(err){generationBusy=false;updateControls();throw err;}
});
for(const c of ['pause','resume','stop'])bind(c,()=>api.control(c));
bind('openFolder',()=>api.open('folder'));
bind('openReport',()=>api.open('report'));
unsubscribe.push(api.onEvent(evt=>{
 if(evt.type==='warning'){message('toolStatus',evt.message,true);return;}
 if(evt.type==='stage'){message('status',`${evt.stage} · Excel row ${evt.row}${evt.attempt?' · Regeneration '+evt.attempt+'/3':''}`);return;}
 if(evt.type==='progress'){
  passed+=Number(evt.result.status==='Success');pending+=Number(evt.result.status==='Review');failed+=Number(evt.result.status==='Failed');
  $('verifiedCount').textContent=String(passed);$('reviewCount').textContent=String(pending);$('failedCount').textContent=String(failed);
  const pct=evt.total?Math.round(evt.done/evt.total*100):100;
  $('progress').max=evt.total||1;$('progress').value=evt.done;$('percent').textContent=pct+'%';
  $('counts').textContent=`${evt.done}/${evt.total} processed · ${passed} verified · ${pending} review · ${failed} failed`;
  $('log').textContent=`Excel row ${evt.result.row} · ${evt.result.status} · ${evt.result.error||evt.result.filename||''}\n`+$('log').textContent.slice(0,12000);
  return;
 }
 generationBusy=false;updateControls();
 if(evt.type==='complete'){
  message('status',`${evt.mode==='recheck'?'Verification':'Generation'} complete · ${evt.results.verified} verified, ${evt.results.review} review, ${evt.results.failed} failed. Audit report saved.`);
  refreshMergeDefaults().catch(()=>{});
 }else message('status',evt.message||'Generation failed',true);
}));
async function checkTools(){
 try{
  const status=await api.diagnostics();
  const missing=status.tools.filter(t=>!t.ok).map(t=>t.name);
  message('toolStatus',status.ready?'Ready: Tesseract OCR, pdftoppm and pdftotext detected.':
    `Unavailable: ${missing.join(', ')}. PDF generation can continue, but unverified PDFs will stay in Manual Review.`,!status.ready);
 }catch(err){message('toolStatus','OCR diagnostics error: '+err.message,true);}
}
bind('checkTools',checkTools);
const descriptions={
 'READY':'Ready to merge.',
 'SOURCE_PENDING_OCR':'Generated PDF was not verified by OCR; it can still be merged.',
 'MISSING_HANDWRITTEN':'No scanned handwritten PDF with this enrollment number.',
 'MISSING_GENERATED':'No generated OJT PDF with this enrollment number.',
 'DUPLICATE':'More than one possible source PDF. Resolve duplicates before merging.',
 'NO_CODE_GENERATED':'Generated PDF filename does not contain a valid DMCFSJU code.',
 'NO_CODE_HANDWRITTEN':'Handwritten PDF filename does not contain a valid DMCFSJU code.'
};
const friendly={
 'READY':'Ready to merge',
 'SOURCE_PENDING_OCR':'Generated PDF unverified',
 'MISSING_HANDWRITTEN':'Handwritten PDF missing',
 'MISSING_GENERATED':'Generated PDF missing',
 'DUPLICATE':'Duplicate enrollment ID',
 'NO_CODE_GENERATED':'Generated filename missing code',
 'NO_CODE_HANDWRITTEN':'Handwritten filename missing code'
};
async function refreshMergeDefaults(){
 const d=await api.mergeDefaults();
 $('mergeGenerated').textContent=d.generatedDir||'—';
 $('mergeHandwritten').textContent=d.handwrittenDir||'No handwritten PDF folder chosen';
 $('mergeOutput').textContent=d.outputRoot||'—';
}
async function chooseMergeFolder(kind){
 const result=await api.mergePick(kind);
 if(result){mergeScanned=false;mergePreview=null;await refreshMergeDefaults();message('mergeStatus','Folder selected. Scan files to update the matching preview.');updateControls();}
}
bind('pickGenerated',()=>chooseMergeFolder('generated'));
bind('pickHandwritten',()=>chooseMergeFolder('handwritten'));
bind('resetGenerated',async()=>{await api.mergeResetGenerated();mergeScanned=false;mergePreview=null;await refreshMergeDefaults();message('mergeStatus','Generated source reset to your main output folder.');updateControls();});
bind('mergeScan',async()=>{
 message('mergeStatus','Reading filenames and checking duplicates…');
 const result=await api.mergeScan();mergePreview=result;mergeScanned=true;
 $('mergeRows').replaceChildren();
 for(const r of result.rows){
  const tr=document.createElement('tr');
  const id=document.createElement('td'),source=document.createElement('td'),status=document.createElement('td'),reason=document.createElement('td');
  id.textContent=r.code||'—';source.textContent=r.generatedSource==='OCR_VERIFIED'?'OCR-verified output':r.generatedSource==='MANUAL_REVIEW'?'Generated Manual Review':r.generatedSource||'—';
  const badge=document.createElement('span');badge.className='status-pill '+(r.status==='READY'?'':'warning');
  badge.textContent=friendly[r.status]||r.status;status.append(badge);
  reason.textContent=(r.notes||[]).find(x=>x!=='Matched by filename only; handwritten first-page identity is not OCR verified.')||descriptions[r.status]||'';
  tr.append(id,source,status,reason);$('mergeRows').append(tr);
 }
 const s=result.summary;
 message('mergeSummary',`${s.generated} generated PDFs · ${s.handwritten} handwritten PDFs · ${s.matched} filename matches · ${s.issues} missing/duplicate cases.`);
 message('mergeStatus',s.matched?`${s.matched} file pairs ready to merge.`:'No merge-ready file pairs found.',!s.matched);
 updateControls();
});
bind('mergeStart',async()=>{
 if(!mergeScanned)throw Error('Scan the PDF folders first.');
 mergeBusy=true;updateControls();$('mergeProgress').value=0;$('mergePct').textContent='0%';$('mergeLog').textContent='';
 try{await api.mergeStart();message('mergeStatus','Merging…');}
 catch(err){mergeBusy=false;updateControls();throw err;}
});
bind('mergeStop',()=>api.mergeStop());
bind('mergeOpen',()=>api.mergeOpen('folder'));
bind('mergeReport',()=>api.mergeOpen('report'));
unsubscribe.push(api.onMergeEvent(evt=>{
 if(evt.type==='progress'){
  $('mergeProgress').max=evt.total||1;$('mergeProgress').value=evt.done;
  $('mergePct').textContent=(evt.total?Math.round(100*evt.done/evt.total):100)+'%';
  const labels={MERGED:'Merged',
    BLOCKED_IDENTITY_MISMATCH:'Blocked · handwritten identity mismatch',FAILED:'Failed'};
  message('mergeStatus',`Processed ${evt.done}/${evt.total}: ${evt.row.code||'unknown'} · ${labels[evt.row.status]||evt.row.status}`);
  $('mergeLog').textContent=`${evt.row.code||'No code'}: ${labels[evt.row.status]||evt.row.status}. ${evt.row.message||''}\n`+$('mergeLog').textContent;
  return;
 }
 mergeBusy=false;updateControls();
 if(evt.type==='complete'){
  const s=evt.summary;
  message('mergeStatus',`Merge complete · ${s.assembled} merged · ${s.blocked} blocked (different student) · ${s.failed} failed · ${s.skipped} skipped. Files are in 03_Merged_PDFs.`);
  $('mergePct').textContent='100%';
 }else message('mergeStatus',evt.message||'Merge operation failed',true);
}));
refreshSettings().catch(err=>message('status','Unable to load saved folder: '+err.message,true));
checkTools();updateControls();
