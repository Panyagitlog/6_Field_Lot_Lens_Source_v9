const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createCloud}=require('../electron/services/cloud.cjs');
const fakeUser={id:'12345678-1234-1234-1234-123456789abc',email:'fictional@example.com',last_sign_in_at:'2026-01-01T00:00:00Z'};
const origin='https://example.supabase.co';
async function scenario(role,active,fn,profileStatus='ACTIVE',apps=null,gifts=[]){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lotlens-access-'));const old=global.fetch;const calls=[];
 global.fetch=async(url,options)=>{calls.push(String(url));const p=new URL(url).pathname;assert.equal(options.headers.Authorization,'Bearer fictional-token');let result;
 if(p==='/auth/v1/user')result=fakeUser;else if(p==='/rest/v1/lotlens_user_access')result=role?[{role,is_active:active,allowed_apps:apps,surprise_apps:gifts}]:[];else if(p==='/rest/v1/users')result=[{name:'Fictional Employee',status:profileStatus}];else if(p==='/functions/v1/lotlens-update-check')result={release:null};else if(p==='/functions/v1/lotlens-admin')result={rows:[]};else throw Error('Unexpected request');return new Response(JSON.stringify(result),{status:200});};
 const cloud=createCloud({app:{getPath:()=>root,getVersion:()=> '2.1.0'},safeStorage:{isEncryptionAvailable:()=>false},dialog:{},getWindow:()=>null,origin,config:{anonKey:'fictional-public-key'},blocked:()=>false,emit:()=>{}});
 try{await fn(cloud,calls);}finally{global.fetch=old;fs.rmSync(root,{recursive:true,force:true});}
}
test('unassigned user is denied',()=>scenario(null,true,async c=>{await assert.rejects(()=>c.authorize('fictional-token'),/not authorized/);await assert.rejects(()=>c.requireAuth(),/Sign in/);}));
test('inactive HO is denied',()=>scenario('HO',false,async c=>{await assert.rejects(()=>c.authorize('fictional-token'),/not authorized/);}));
test('inactive employee is denied',()=>scenario('HO',true,async c=>{await assert.rejects(()=>c.authorize('fictional-token'),/inactive/);},'INACTIVE'));
test('HO profile loaded; admin endpoint never called',()=>scenario('HO',true,async(c,calls)=>{const a=await c.authorize('fictional-token');assert.equal(a.role,'HO');assert.equal(a.profile.name,'Fictional Employee');await assert.rejects(()=>c.admin({action:'history'}),/Administrator/);assert.ok(!calls.some(u=>u.includes('lotlens-admin')));assert.equal((await c.check()).status,'current');}));
test('superadmin can access release history',()=>scenario('SUPER_ADMIN',true,async c=>{assert.equal((await c.authorize('fictional-token')).role,'SUPER_ADMIN');assert.deepEqual(await c.admin({action:'history'}),{rows:[]});}));
test('sign out clears cached entitlement',()=>scenario('HO',true,async c=>{await c.authorize('fictional-token');c.clear();await assert.rejects(()=>c.requireAuth(),/Sign in/);}));
test('a lost connection denies access, then recovers without a new sign-in',()=>scenario('HO',true,async c=>{const good=global.fetch;await c.authorize('fictional-token');global.fetch=async()=>{throw new TypeError('fetch failed');};await assert.rejects(()=>c.authorize('fictional-token',true),{code:'OFFLINE'});await assert.rejects(()=>c.requireAuth(),{code:'OFFLINE'});global.fetch=good;assert.equal((await c.requireAuth()).role,'HO');}));
test('a refused session is cleared',()=>scenario('HO',true,async c=>{await c.authorize('fictional-token');global.fetch=async()=>new Response('{"message":"expired"}',{status:401});await assert.rejects(()=>c.authorize('fictional-token',true),/401/);await assert.rejects(()=>c.requireAuth(),/Sign in/);}));

test('HO can open only assigned applications',()=>scenario('HO',true,async (c,calls)=>{
 const account=await c.authorize('fictional-token');
 assert.deepEqual(account.allowedApps,['checker']);
 assert.ok(calls.some(url=>url.includes('lotlens_user_access?select=*')));
 assert.throws(()=>c.setWorkspace(true,'sync'),/not assigned/);
 assert.throws(()=>c.setWorkspace(true),/not assigned/);
 c.setWorkspace(true,'checker');
 c.setWorkspace(false);
},'ACTIVE',['checker']));
for(const [role,apps,allowed] of [['HO',null,true],['HO',[],false],['SUPER_ADMIN',[],true]]){
 test(role+' launch with '+JSON.stringify(apps),()=>scenario(role,true,async c=>{
   await c.authorize('fictional-token');
   if(allowed)c.setWorkspace(true,'sync');
   else assert.throws(()=>c.setWorkspace(true,'sync'),/not assigned/);
 },'ACTIVE',apps));
}

test('surprise overrides unrestricted HO access',()=>scenario('HO',true,async c=>{
 await c.authorize('fictional-token');
 assert.throws(()=>c.setWorkspace(true,'sync'),/locked/);
 c.setWorkspace(true,'checker');
},'ACTIVE',null,['sync']));
