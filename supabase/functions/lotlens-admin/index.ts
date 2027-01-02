import { createHash } from 'node:crypto';
import { authorize, verifyEnvelope, Denied, cors, reply, errorReply } from '../_shared/lotlens.ts';
const BUCKET='lotlens-releases';
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});if(req.method!=='POST')return reply(405,{error:'Method not allowed.'});
  try{
    const {db,user}=await authorize(req,true);
    const body=await req.json();
    if(body.action==='signing-config'){const key=Deno.env.get('LOTLENS_RELEASE_PUBLIC_KEY_V4');return reply(200,{configured:!!key,publicKey:key||null});}
    if(body.action==='publish'){
      const m=await verifyEnvelope(body.envelope);
      const prefix=body.prefix;if(typeof prefix!=='string'||!prefix.startsWith(`staging/${user.id}/`)||!/^staging\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(prefix))throw new Denied(400,'Invalid release path.');
      const {data:objects,error}=await db.storage.from(BUCKET).list(prefix,{limit:10});if(error||!objects||objects.length!==m.files.length)throw new Denied(400,'Release artifacts missing.');
      for(const f of m.files){const o=objects.find(o=>o.name===f.name);if(!o||Number(o.metadata?.size)!==f.size)throw new Denied(400,'Artifact size mismatch.');}
      // Stream every uploaded artifact through a native incremental SHA-512 hash.
      // No installer is executed, and no large artifact is held entirely in memory.
      for(const f of m.files){
        const {data:signed,error:se}=await db.storage.from(BUCKET).createSignedUrl(`${prefix}/${f.name}`,600);
        if(se||!signed?.signedUrl)throw new Denied(400,'Artifact unavailable.');
        const response=await fetch(signed.signedUrl,{redirect:'error',signal:AbortSignal.timeout(120000)});
        if(!response.ok||!response.body)throw new Denied(400,'Artifact unavailable.');
        const hash=createHash('sha512');let n=0;const reader=response.body.getReader();
        try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>f.size)throw new Denied(400,'Artifact size mismatch.');hash.update(value);}}
        finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
        if(n!==f.size||hash.digest('base64')!==f.sha512)throw new Denied(400,'Artifact integrity check failed.');
      }
      const installer=m.files.find(f=>f.name.endsWith('.exe'))!,block=m.files.find(f=>f.name.endsWith('.blockmap'));
      const {data,error:err}=await db.rpc('lotlens_publish_verified_release',{p_version:m.version,p_installer:`${prefix}/${installer.name}`,p_manifest:m.files.some(f=>f.name==='latest.yml')?`${prefix}/latest.yml`:null,p_blockmap:block?`${prefix}/${block.name}`:null,p_sha:installer.sha512,p_size:installer.size,p_notes:String(body.notes||'').slice(0,10000),p_metadata:body.envelope,p_actor:user.id});
      if(err)throw new Denied(409,'Release version already exists, is not newer, or administrator access changed.');return reply(200,{release:data});
    }
    if(body.action==='history'){const {data,error}=await db.from('lotlens_software_releases').select('id,version,status,size_bytes,release_notes,published_at,created_at').order('created_at',{ascending:false}).limit(100);if(error)throw error;return reply(200,{rows:data});}
    if(body.action==='users'){
      const offset=body.offset??0;
      if(!Number.isSafeInteger(offset)||offset<0)throw new Denied(400,'Invalid page.');
      const q=String(body.query||'').trim().slice(0,100);
      let query=db.from('lotlens_admin_directory').select('*',{count:'exact'})
        .order('name').order('employee_code').order('email').order('auth_user_id');
      const clean=q.replace(/[^a-zA-Z0-9@. +_-]/g,'');
      if(clean)query=query.or(`name.ilike.%${clean}%,email.ilike.%${clean}%,employee_code.ilike.%${clean}%`);
      const {data,error,count}=await query.range(offset,offset+49);
      if(error)throw error;
      const rows=(data||[]).map(({role,is_active,allowed_apps,surprise_apps,announcement_enabled,announcement_title,announcement_body,announcement_animation,announcement_image_url,...profile})=>({
        ...profile,access:role?{role,is_active,allowed_apps,surprise_apps,announcement:announcement_enabled?{
          enabled:true,title:announcement_title||'',body:announcement_body||'',animation:announcement_animation||'new-year',imageUrl:announcement_image_url||''
        }:null}:null
      }));
      return reply(200,{rows,total:count});
    }
    if(body.action==='set-apps'){
      const apps='allowedApps' in body ? body.allowedApps : 'allowed_apps' in body ? body.allowed_apps : body.apps;
      if(typeof body.userId!=='string'||! /^[0-9a-f-]{36}$/i.test(body.userId)||
        (apps!==null&&(!Array.isArray(apps)||apps.length>100||apps.some(id=>typeof id!=='string'||! /^(?:vox_studio|[a-z][a-z0-9-]{0,49})$/.test(id)))))
        throw new Denied(400,'Invalid application assignment.');
      const surprises=body.surpriseApps;
      if(surprises!==undefined && (!Array.isArray(surprises)||surprises.length>100||
        surprises.some(id=>typeof id!=='string'||! /^(?:vox_studio|[a-z][a-z0-9-]{0,49})$/.test(id)||(apps!==null&&!apps.includes(id)))))
        throw new Denied(400,'Invalid surprise selection.');
      const announcement=body.announcement;
      if(announcement!==undefined && announcement!==null && (typeof announcement!=='object'||typeof announcement.enabled!=='boolean'||
        typeof announcement.title!=='string'||announcement.title.length>120||typeof announcement.body!=='string'||announcement.body.length>500||
        (announcement.animation!==undefined&&announcement.animation!=='new-year')||
        (announcement.imageUrl!==undefined&&(typeof announcement.imageUrl!=='string'||announcement.imageUrl.length>500||
          (announcement.imageUrl&&(!/^https:\/\//i.test(announcement.imageUrl)||/["'<>]/.test(announcement.imageUrl)))))))
        throw new Denied(400,'Invalid announcement.');
      const announcementPatch=announcement===undefined?{}:announcement===null?{
        announcement_enabled:false,announcement_title:null,announcement_body:null,announcement_animation:'new-year'
      }:{
        announcement_enabled:announcement.enabled,announcement_title:announcement.title.trim()||null,
        announcement_body:announcement.body.trim()||null,announcement_animation:announcement.animation||'new-year',
        announcement_image_url:announcement.imageUrl?.trim()||null
      };
      const {data,error}=await db.from('lotlens_user_access').update({
        allowed_apps:apps,...(surprises===undefined?{}:{surprise_apps:[...new Set(surprises)]}),...announcementPatch
      })
        .eq('auth_user_id',body.userId).eq('role','HO').select('auth_user_id').single();
      if(error||!data)throw new Denied(409,'Could not save application access. Check the employee assignment.');
      return reply(200,{ok:true});
    }
    if(body.action==='set-ho'){
      if(typeof body.userId!=='string'||! /^[0-9a-f-]{36}$/i.test(body.userId)||typeof body.active!=='boolean')throw new Denied(400,'Invalid employee.');
      const {error}=await db.rpc('lotlens_set_ho_access',{p_actor:user.id,p_target:body.userId,p_active:body.active});if(error)throw new Denied(403,'Could not modify access. Superadmin assignments require a separate privileged operation.');return reply(200,{ok:true});
    }
    if(body.action==='devices'||body.action==='activity'){const table=body.action==='devices'?'lotlens_devices':'lotlens_activity';const {data,error}=await db.from(table).select('*').order(body.action==='devices'?'last_seen':'created_at',{ascending:false}).limit(200);if(error)throw error;return reply(200,{rows:data});}
    throw new Denied(400,'Unknown operation.');
  }catch(e){return errorReply(e);}
});
