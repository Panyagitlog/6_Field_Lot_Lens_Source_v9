'use strict';
// Finds Windows OCR binaries whether or not an installer updates PATH.
// Supports explicit overrides via OJT_TESSERACT / OJT_PDFTOPPM / OJT_PDFTOTEXT.
const fs=require('node:fs');
const path=require('node:path');
function discover(env=process.env){
  const out={...env};
  if(process.platform!=='win32')return out;
  const root=path.parse(env.SystemRoot||process.execPath).root
  const pf=env.ProgramFiles||path.join(root,"Program Files")
  const local=env.LOCALAPPDATA
  const program86=env['ProgramFiles(x86)']||path.join(root,"Program Files (x86)")
  const roots=[pf,program86,local&&path.join(local,'Programs'),local&&path.join(local,'Microsoft','WinGet','Packages'),path.join(root,'poppler'),path.join(root,'tools','poppler')].filter(Boolean)
  const found={};
  const dirs=new Set();
  const pattern=/tesseract|poppler|ghostscript|^gs\d*|^library$|^bin$|^release|tools/i;
  function walk(current,depth){
    if(depth<0)return;
    let entries;
    try{entries=fs.readdirSync(current,{withFileTypes:true});}catch{return;}
    for(const item of entries){
      if(item.isFile() && /^(tesseract|pdftoppm|pdftotext)\.exe$/i.test(item.name)){
        const key='OJT_'+path.parse(item.name).name.toUpperCase();
        if(!found[key])found[key]=path.join(current,item.name);
        dirs.add(current);
      }
    }
    if(depth===0)return;
    for(const item of entries){
      if(!item.isDirectory()||!pattern.test(item.name))continue;
      walk(path.join(current,item.name),depth-1);
    }
  }
  for(const root of roots)walk(root,5);
  for(const key of Object.keys(found))if(!out[key])out[key]=found[key];
  const key=Object.keys(out).find(k=>k.toLowerCase()==='path')||'Path';
  out[key]=[...dirs,out[key]||''].join(path.delimiter);
  return out;
}
module.exports={discover};
