'use strict';
// Evidence-only handwriting scan. OCR cannot authenticate a person, seal, or signature.
// Runs offline with Tesseract and Poppler; never uploads student documents.
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const verify=require('./verify.cjs');
async function execute(name,args,env=process.env){return run(verify.executable(name,env),args,verify.options(env));}
function codesFromText(text){
  const hits=[...String(text).toUpperCase().matchAll(/D\s*M\s*C\s*F\s*S\s*J\s*U\s*[-:]?\s*(\d{4,})/g)];
  return [...new Set(hits.map(m=>'DMCFSJU'+m[1]))];
}
function words(text){return String(text||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).filter(Boolean);}
async function identity(handwrittenPdf,generatedPdf,enrollment,env=process.env){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'ojt-id-'));
  try{
    const first=path.join(tmp,'first');
    await execute('pdftoppm',['-f','1','-l','1','-r','170','-singlefile','-gray','-png',handwrittenPdf,first],env);
    const raw=await execute('tesseract',[first+'.png','stdout','-l','eng','--psm','6'],env);
    const text=String(raw.stdout||'');
    const scale=170/72,x=214,y=184.94+2,w=339,h=222.26-184.94-4;
    const crop=['-x',String(Math.round(x*scale)),'-y',String(Math.round(y*scale)),
      '-W',String(Math.round(w*scale)),'-H',String(Math.round(h*scale))];
    const expected=await execute('pdftotext',['-f','1','-l','1','-r','170',...crop,'-layout',generatedPdf,'-'],env);
    const expectedName=String(expected.stdout||'').replace(/\f/g,'').trim();
    const foundCodes=codesFromText(text);const handwritingWords=words(text),nameWords=words(expectedName);
    const nameMatched=nameWords.length>=2&&nameWords.every(w=>handwritingWords.includes(w));
    const codeMatched=foundCodes.includes(enrollment);
    const codeConflict=foundCodes.length>0&&!codeMatched;
    const status=codeConflict?'IDENTITY_MISMATCH':codeMatched&&nameMatched?'OCR_IDENTITY_MATCH':'IDENTITY_UNCONFIRMED';
    const reason=codeConflict
      ?'Handwritten first page contains a different enrollment number: '+foundCodes.join(', ')
      :status==='OCR_IDENTITY_MATCH'?'Handwritten name and enrollment number recognized by OCR; check authenticity separately.'
      :'Could not independently confirm both handwritten name and enrollment number by OCR.';
    return {status,reason,expectedName,expectedCode:enrollment,ocrCodes:foundCodes,ocrNameMatched:nameMatched,ocrTextSnippet:text.slice(0,700)};
  } finally {await fs.rm(tmp,{recursive:true,force:true});}
}
function parsePPM(buffer){
  let offset=0;
  function token(){
    while(offset<buffer.length&&(buffer[offset]<=32||buffer[offset]===35)){
      if(buffer[offset]===35){while(offset<buffer.length&&buffer[offset]!==10)offset++;}
      else offset++;
    }
    const start=offset;
    while(offset<buffer.length&&buffer[offset]>32)offset++;
    return buffer.toString('ascii',start,offset);
  }
  if(token()!=='P6')throw Error('Poppler did not return a P6 color image');
  const width=Number(token()),height=Number(token()),max=Number(token());
  if(!width||!height||max!==255||width*height>20000000)throw Error('Unsupported image size');
  // Poppler emits exactly one whitespace delimiter after maxval.
  offset++;
  if(buffer.length-offset<width*height*3)throw Error('Incomplete PPM image');
  return {width,height,rgb:buffer.subarray(offset,offset+width*height*3)};
}
function parseTsv(tsv){return String(tsv).split(/\r?\n/).slice(1).map(line=>{
  const a=line.split('\t');return {left:+a[6],top:+a[7],width:+a[8],height:+a[9],confidence:+a[10],text:(a.slice(11).join('\t')||'').toUpperCase()};
}).filter(w=>w.text&&w.confidence>=20);}
function inspectRegion(image,side,anchorY){
  const {width:w,height:h,rgb}=image;
  const fromX=Math.floor(w*(side==='facilitator'?0.055:0.535));
  const toX=Math.floor(w*(side==='facilitator'?0.49:0.97));
  const top=Math.max(0,Math.round(anchorY-0.155*h));
  const bottom=Math.min(h,Math.round(anchorY+0.018*h));
  const colored=[];let nonLineInk=0,sigRows=0,signatures=[];
  for(let y=top;y<bottom;y+=2){
    let rowInk=0;
    for(let x=fromX;x<toX;x+=2){
      const i=(y*w+x)*3,r=rgb[i],g=rgb[i+1],b=rgb[i+2],max=Math.max(r,g,b),min=Math.min(r,g,b);
      const isColored=max-min>35&&min<225&&max>75;
      const isInk=(r+g+b)/3<165||isColored;
      if(isColored){colored.push([x,y]);}
      if(isInk)rowInk++;
    }

    // Suppress long straight printed frame borders.
    if(rowInk<(toX-fromX)/2*0.50){nonLineInk+=rowInk;
      if(y < anchorY-0.025*h&&rowInk>6){sigRows++;signatures.push([y,rowInk]);}}
  }
  let colorBounds=null;
  if(colored.length){let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const [x,y] of colored){minX=Math.min(x,minX);minY=Math.min(y,minY);maxX=Math.max(x,maxX);maxY=Math.max(y,maxY);}
    colorBounds={width:maxX-minX,height:maxY-minY};}
  // Colored circular stamps are common, but color alone cannot prove it is a seal.
  // Separate colored marks into locally connected components. A long blue
  // handwritten line must not masquerade as a round stamp simply because
  // it spans a large rectangle. These are *visual clues*, never authenticity.
  const coloredSet=new Set(colored.map(([x,y])=>`${x/2},${y/2}`));
  const groups=[];
  while(coloredSet.size){
    const first=coloredSet.values().next().value;coloredSet.delete(first);
    const queue=[first];let cursor=0,minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    while(cursor<queue.length){
      const at=queue[cursor++];const [xx,yy]=at.split(',').map(Number);
      minX=Math.min(minX,xx*2);maxX=Math.max(maxX,xx*2);
      minY=Math.min(minY,yy*2);maxY=Math.max(maxY,yy*2);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        if(!dx&&!dy)continue;
        const next=`${xx+dx},${yy+dy}`;
        if(coloredSet.delete(next))queue.push(next);
      }
    }
    if(queue.length>=18)groups.push({pixels:queue.length,width:maxX-minX,height:maxY-minY});
  }
  // Detect plausible compact stamp shapes, not a document-wide color count.
  const sealCandidates=groups.filter(c=>{
    const aspect=c.width/Math.max(1,c.height);
    return c.pixels>=40&&c.width>=22&&c.height>=22
      &&c.width<(toX-fromX)*0.48&&c.height<h*0.18
      &&aspect>0.48&&aspect<2.15;
  });
  const sealLikely=sealCandidates.length>0;
  const signatureLikely=nonLineInk>95&&sigRows>8;
  return {seal:sealLikely?'MARK_LIKELY':'NOT_CONFIRMED',signature:signatureLikely?'MARK_LIKELY':'NOT_CONFIRMED',
    evidence:{coloredPixels:colored.length,nonLineInkPixels:nonLineInk,strokeRows:sigRows,sealSpan:colorBounds,sealCandidates:sealCandidates.length}};
}
async function marks(handwrittenPdf,pageCount,env=process.env){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'ojt-marks-'));
  try{
    const img=path.join(tmp,'last');
    await execute('pdftoppm',['-f',String(pageCount),'-l',String(pageCount),'-r','140','-singlefile',handwrittenPdf,img],env);
    const ppm=await fs.readFile(img+'.ppm');
    const image=parsePPM(ppm);
    const tsv=await execute('tesseract',[img+'.ppm','stdout','-l','eng','--psm','6','tsv'],env);
    let wordList=parseTsv(tsv.stdout);
    // Some scanned sign-off labels are partially obscured by a real signature.
    // For example SUPERVISOR/MANAGER may OCR as VISOR/MANAGER or NAGER.
    // Only accept such anchors near the document's bottom and on the correct
    // side, so ordinary handwritten body text cannot become a false anchor.
    function findAnchors(list){
      const bottom=list.filter(w=>w.top>image.height*.73&&w.top<image.height*.99);
      const f=bottom.find(w=>w.left<image.width*.54&&/FACIL(?:I)?TAT|FACILIT/.test(w.text));
      const s=bottom.find(w=>w.left>image.width*.45&&/SUPERV|VISOR|MANAGER|NAGER/.test(w.text));
      return {f,s};
    }
    let {f,s}=findAnchors(wordList);
    if(!f||!s){
      // Sparse-text mode is more reliable when a stamp covers part of the label.
      const sparse=await execute('tesseract',[img+'.ppm','stdout','-l','eng','--psm','11','tsv'],env);
      wordList=wordList.concat(parseTsv(sparse.stdout));
      ({f,s}=findAnchors(wordList));
    }
    const anchorFound=!!f&&!!s;
    const anchorY={facilitator:f?.top??Math.floor(image.height*.965),supervisor:s?.top??Math.floor(image.height*.965)};
    const facilitator=inspectRegion(image,'facilitator',anchorY.facilitator);
    const supervisor=inspectRegion(image,'supervisor',anchorY.supervisor);
    const allDetected=anchorFound&&[facilitator,supervisor].every(r=>r.seal==='MARK_LIKELY'&&r.signature==='MARK_LIKELY');
    return {status:allDetected?'MARKS_LIKELY_PRESENT':'MARKS_NEED_REVIEW',anchorFound,facilitator,supervisor,
      note:'Visual ink evidence near printed labels only; signatures and seals are not authenticated.'};
  } finally {await fs.rm(tmp,{recursive:true,force:true});}
}
async function inspect(handwrittenPdf,generatedPdf,enrollment,pageCount,env=process.env){
  const report={identity:null,marks:null,inspectionErrors:[]};
  try{report.identity=await identity(handwrittenPdf,generatedPdf,enrollment,env);}catch(err){report.inspectionErrors.push('Identity OCR: '+err.message);}
  try{report.marks=await marks(handwrittenPdf,pageCount,env);}catch(err){report.inspectionErrors.push('Signature/seal scan: '+err.message);}
  return report;
}
module.exports={codesFromText,words,identity,marks,inspect,parsePPM,inspectRegion,parseTsv};
