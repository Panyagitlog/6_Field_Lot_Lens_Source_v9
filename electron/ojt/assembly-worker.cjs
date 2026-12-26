'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {assembleBatch}=require('./assemble.cjs');
let stopped=false;
parentPort.on('message',msg=>{if(msg==='stop') stopped=true;});
assembleBatch({...workerData,shouldStop:()=>stopped,onProgress:p=>parentPort.postMessage({type:'progress',...p})})
 .then(result=>parentPort.postMessage({type:'complete',...result,results:undefined}))
 .catch(err=>parentPort.postMessage({type:'error',message:err.message}))
 .finally(()=>parentPort.close());
