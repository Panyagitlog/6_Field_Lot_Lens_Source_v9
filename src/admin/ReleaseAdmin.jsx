import { catalog } from '../workspace/catalog.js';
import { useEffect,useRef,useState } from 'react';
import { CloudUpload, ShieldCheck, History, Users, Monitor, Activity, ArrowLeft, Search, Ribbon } from 'lucide-react';
import { api } from '../services/api.js';
import { supabase } from '../services/supabase.js';
import './ReleaseAdmin.css';
function assignedNames(access) {
 if (!access) return 'Not assigned';
 if (access.role==='SUPER_ADMIN' || access.allowed_apps===null) return 'All applications';
 if (!Array.isArray(access.allowed_apps)) return 'Update admin service';
 return catalog.filter(([id])=>access.allowed_apps.includes(id)).map(([,name])=>name).join(', ') || 'None';
}
const tabs=[['publish','Publish release',CloudUpload],['history','Release history',History],['users','User management',Users],['devices','Devices & versions',Monitor],['activity','Activity logs',Activity]];
const mb=n=>`${(Number(n||0)/1024**2).toFixed(1)} MB`;
async function ensureCloudSession(){
 if(!supabase)throw Error('Sign in first.');
 const {data,error}=await supabase.auth.getSession();
 if(error||!data.session?.access_token)throw Error('Sign in first.');
 await api.authorize(data.session.access_token);
}
export default function ReleaseAdmin({onBack,start='publish'}){
 const [tab,setTab]=useState(start),[pkg,setPkg]=useState(null),[notes,setNotes]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[progress,setProgress]=useState(null),[rows,setRows]=useState([]),[query,setQuery]=useState(''),[drag,setDrag]=useState(false),[appVersion,setAppVersion]=useState(''),[exeFile,setExeFile]=useState(null),[metadataFile,setMetadataFile]=useState(null);
 const exeInput=useRef(null),metadataInput=useRef(null);
 useEffect(()=>{let active=true;api.appInfo().then(r=>{if(active)setAppVersion(r.version||'');}).catch(()=>{});return()=>{active=false;};},[]);
 useEffect(()=>api.progress(e=>{if(e.kind==='publish')setProgress(e);}),[]);
 const [page,setPage]=useState({offset:0,total:0,search:''});
 async function load(target=tab,search=query,offset=0){setBusy(true);setRows([]);setMessage('');try{await ensureCloudSession();const r=await api.admin({action:target,query:search,offset});if(target==="users")setPage({offset,total:r.total??r.rows.length,search});setRows(r.rows||[]);}catch(e){setMessage(e.message);}finally{setBusy(false);}}
 useEffect(()=>{if(start!=='publish')load(start,'');},[]);
 function choose(t){setQuery("");setEditing(null);setTab(t);setMessage('');if(t!=='publish')load(t,'');}
 async function inspect(exe=exeFile,metadata=metadataFile){if(!exe||!metadata){setMessage('Select both the installer .exe and its matching .release.json.');return;}setBusy(true);setPkg(null);setProgress(null);setMessage('');try{await ensureCloudSession();const r=await api.inspectExe(exe,metadata);if(!r)return;if(r.verified===true){setPkg(r);setMessage('Installer, release signature, publisher and cloud version verified.');}else{setMessage(r.error||'Release validation failed. Publishing is disabled.');}}catch(e){setMessage(e.message);}finally{setBusy(false);}}
 function chooseFile(kind,event){const file=event.target.files?.[0]||null;if(kind==='exe'){setExeFile(file);setPkg(null);if(file&&metadataFile)void inspect(file,metadataFile);}else{setMetadataFile(file);setPkg(null);if(file&&exeFile)void inspect(exeFile,file);}event.target.value='';}
 function dropFiles(event){event.preventDefault();setDrag(false);const files=[...event.dataTransfer.files];const exe=files.find(f=>f.name.toLowerCase().endsWith('.exe'));const metadata=files.find(f=>f.name.toLowerCase().endsWith('.release.json'));if(exe)setExeFile(exe);if(metadata)setMetadataFile(metadata);if(exe&&metadata)void inspect(exe,metadata);else setMessage('Drop both the installer .exe and its matching .release.json together.');}
 async function publish(){if(!pkg?.verified)return;setBusy(true);setProgress(null);setMessage('');try{await ensureCloudSession();const r=await api.publishRelease(notes);if(r?.cancelled){setMessage('Publishing cancelled. Your verified release is still selected.');return;}if(typeof r?.release!=='string'||!r.release)throw Error('Publication not confirmed. Check Release history before retrying.');setMessage(`Version ${pkg.version} published successfully.`);setPkg(null);setNotes('');}catch(e){setMessage(e.message);}finally{setBusy(false);}}
 async function grant(row,active){if(!window.confirm(`${active?'Grant':'Disable'} HO access for ${row.name||row.email}?`))return;setBusy(true);try{await ensureCloudSession();await api.admin({action:'set-ho',userId:row.auth_user_id,active});await load('users',page.search,page.offset);}catch(e){setMessage(e.message);}finally{setBusy(false);}}
 const [editing,setEditing]=useState(null);
 useEffect(()=>{if(editing&&(editing.gifts===undefined||editing.announcement===undefined))setEditing({...editing,gifts:editing.gifts??[],announcement:editing.announcement??null});},[editing]);
 async function saveApps(){
   setBusy(true);
   try{
     const allowedApps=editing.apps===null?null:[...new Set(editing.apps||[])];
     const surpriseApps=[...new Set(editing.gifts||[])].filter(id=>allowedApps===null||allowedApps.includes(id));
     const announcement=editing.announcement?.enabled?{
       enabled:true,title:String(editing.announcement.title||'').trim(),body:String(editing.announcement.body||'').trim(),animation:'new-year',imageUrl:String(editing.announcement.imageUrl||'').trim()
     }:null;
     await ensureCloudSession();
     await api.admin({action:'set-apps',userId:editing.id,allowedApps,surpriseApps,announcement});
     const savedName=editing.name;
     setEditing(null);
     await load('users',page.search,page.offset);
     setMessage(`Saved application and Surprise ribbon access for ${savedName}.`);
   }catch(e){setMessage(e.message);}finally{setBusy(false);}
 }
 const distribution=rows.reduce((a,r)=>{if(r.installed_version)a[r.installed_version]=(a[r.installed_version]||0)+1;return a;},{});
 return <section className="release-admin" aria-label="Release administration"><header className="release-head"><div><div className="release-kicker"><ShieldCheck size={16}/> Super Admin</div><h2>{tabs.find(t=>t[0]===tab)?.[1]||'Release Management'}</h2><p>{tab==='users'?'Choose which applications each employee sees after sign-in.':'Secure distribution through the RTHC cloud.'} · EXE Release Manager v4 · Running app: {appVersion||'Unknown'}</p></div><button className="release-button" disabled={busy} onClick={onBack}><ArrowLeft size={16}/> Home</button></header><nav className="release-nav">{tabs.map(([id,label,Icon])=><button disabled={busy} key={id} className={tab===id?'selected':''} onClick={()=>choose(id)}><Icon size={16}/>{label}</button>)}</nav>
 {tab==='publish'&&<>
 <div className={`release-drop ${drag?'dragging':''}`} onDragOver={e=>{e.preventDefault();if(!busy)setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={dropFiles}>
 <CloudUpload size={42}/><strong>Select installer and release metadata separately</strong><small>Choose the .exe and matching .release.json. Both are required before verification.</small>
 <div className="release-file-pickers"><input ref={exeInput} type="file" accept=".exe,application/vnd.microsoft.portable-executable" hidden onChange={e=>chooseFile('exe',e)}/><input ref={metadataInput} type="file" accept=".release.json,.json,application/json" hidden onChange={e=>chooseFile('json',e)}/><button className="release-button primary" disabled={busy} onClick={()=>exeInput.current?.click()}>Select EXE</button><button className="release-button" disabled={busy} onClick={()=>metadataInput.current?.click()}>Select JSON</button></div>
 <div className="release-file-names"><span>{exeFile?.name||'EXE not selected'}</span><span>{metadataFile?.name||'JSON not selected'}</span></div></div>
 <div className="release-version-row"><span>Running app: {appVersion||'—'}</span><span>Selected release: {pkg?.version||'—'}</span><span>Latest cloud release: {pkg?.latestVersion||'None / not checked'}</span></div>
 {pkg?.verified&&<div className="release-verified"><ShieldCheck size={22}/><div><b>Verified version {pkg.version}</b>{pkg.files.map(f=><div key={f.name}>{f.name} · {mb(f.size)}</div>)}<small>Only the EXE will be uploaded. Release signature is stored securely as metadata.</small></div></div>}
 <label className="release-label">Release notes<textarea value={notes} disabled={busy} onChange={e=>setNotes(e.target.value)} placeholder="Describe this update" maxLength={10000} rows={4}/></label>
 {progress&&<div><progress max="100" value={Math.min(100,progress.percent||0)}/><small>{(progress.percent||0).toFixed(1)}% · {mb(progress.transferred)} / {mb(progress.total)} · {mb(progress.bytesPerSecond)}/s</small></div>}
 {!pkg?.verified&&!busy&&<p className="inventory-warning">Select the installer built by Build-Update.cmd to enable publishing.</p>}
 <button className="release-button primary" disabled={!pkg?.verified||busy} onClick={publish}><CloudUpload size={17}/> {busy?'Working…':'Publish Update'}</button>
 </>}
 {tab==='users'&&editing&&<fieldset disabled={busy} style={{padding:16,border:'1px solid currentColor',borderRadius:10}}>
   <legend>Application access: {editing.name}</legend>
   {editing.name.toLowerCase().includes('wilp')&&<p className="release-wilp-note"><b>WILP note:</b> Select the application first, then click its ribbon to show a Surprise gift for this user. The change applies after the user signs in again.</p>}
   <div className="release-announcement-editor">
     <label><input type="checkbox" checked={!!editing.announcement?.enabled} onChange={e=>setEditing({...editing,announcement:e.target.checked?{enabled:true,title:'Happy New Year 2027, Team!',body:'Wishing our team a bright year of success, learning and new beginnings.',animation:'new-year',imageUrl:''}:null})}/> Show announcement on this user’s Home screen</label>
     {editing.announcement?.enabled&&<>
       <input maxLength={120} value={editing.announcement.title} onChange={e=>setEditing({...editing,announcement:{...editing.announcement,title:e.target.value}})} placeholder="Announcement title" aria-label="Announcement title"/>
       <textarea maxLength={500} rows={2} value={editing.announcement.body} onChange={e=>setEditing({...editing,announcement:{...editing.announcement,body:e.target.value}})} placeholder="Announcement message" aria-label="Announcement message"/>
       <input type="url" maxLength={500} value={editing.announcement.imageUrl||''} onChange={e=>setEditing({...editing,announcement:{...editing.announcement,imageUrl:e.target.value}})} placeholder="Supabase Storage background image URL (https://...)" aria-label="Announcement background image URL"/>
       {editing.announcement.imageUrl&&<img className="release-announcement-preview" src={editing.announcement.imageUrl} alt="Announcement background preview" onError={e=>{e.currentTarget.hidden=true;}}/>}
     </>}
     <small>Replaces the Home search area with a small animated 2D announcement banner.</small>
   </div>
   <p>{editing.gifts?'Click the ribbon beside an assigned app to hide its name behind a Surprise gift. Click it again to reveal the app.':'Surprise controls require the updated admin service.'}</p>
   <label><input type="checkbox" checked={editing.apps===null} onChange={e=>setEditing({...editing,apps:e.target.checked?null:catalog.map(([id])=>id)})}/> All applications, including future additions</label>
   <button type="button" className="release-button" onClick={()=>setEditing({...editing,apps:[],gifts:editing.gifts && []})}>Clear all</button>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:10,marginBlock:14}}>
     {catalog.map(([id,name])=>{
       const assigned=editing.apps===null||editing.apps.includes(id);
       const locked=editing.gifts?.includes(id);
        return <div key={id} className="release-app-access-row">
          <label className="release-app-access-name"><input type="checkbox" checked={assigned} onChange={e=>setEditing({...editing,
           apps:e.target.checked?[...editing.apps,id]:(editing.apps??catalog.map(([key])=>key)).filter(x=>x!==id),
           gifts:editing.gifts?.filter(x=>x!==id)})}/> {name}</label>
          {editing.gifts && <button type="button" className={'release-surprise-toggle' + (locked ? ' selected' : '')}
            aria-label={(locked ? 'Remove surprise from ' : 'Mark ') + name}
            title={assigned ? (locked ? 'Remove Surprise' : 'Mark as Surprise') : 'Assign this application first'}
            aria-pressed={!!locked} disabled={!assigned}
            onClick={() => setEditing({...editing,gifts:locked ? editing.gifts.filter(x=>x!==id) : [...editing.gifts,id]})}>
            <Ribbon size={18} fill={locked ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>}
       </div>;
     })}
   </div>
   <p>{editing.apps?.length===0?'No applications selected. This user can sign in but cannot open any application.':'Changes apply on the next sign-in or access refresh.'}</p>
   <button className="release-button primary" onClick={saveApps}>Save access</button>
   <button className="release-button" onClick={()=>setEditing(null)}>Cancel</button>
 </fieldset>}
 {tab==='users'&&!editing&&<form className="release-search" onSubmit={e=>{e.preventDefault();load('users');}}><input placeholder="Search name, email or employee code" value={query} onChange={e=>setQuery(e.target.value)}/><button className="release-button" disabled={busy}><Search size={16}/> Search</button></form>}
 {tab==='users'&&!editing&&!busy&&<div className="release-search">
   <button className="release-button" disabled={!page.offset} onClick={()=>load('users',page.search,Math.max(0,page.offset-50))}>Previous</button>
   <span role="status">{rows.length?page.offset+1:0} - {page.offset+rows.length} of {page.total} users</span>
   <button className="release-button" disabled={page.offset+rows.length>=page.total||!rows.length} onClick={()=>load('users',page.search,page.offset+rows.length)}>Next</button>
   <button className="release-button" onClick={()=>{setQuery('');load('users','');}}>Show all users</button>
 </div>}
 {tab==='devices'&&<div className="release-stats">{Object.entries(distribution).map(([v,n])=><div key={v}><small>Version {v}</small><strong>{n} devices</strong></div>)}<small>Counts reflect the latest recorded device check-ins (up to 200).</small></div>}
 {tab!=='publish'&&!editing&&<div className="release-table-wrap"><table className="release-table"><thead><tr>{(tab==='history'?['Version','Status','Size','Published','Notes']:tab==='users'?['Name','Employee code','Email','Access','Assigned applications','Action']:tab==='devices'?['Device ID','Version','Last seen']:['Action','Date','Details']).map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={r.id||r.auth_user_id&&r.device_id||r.auth_user_id||i}>{tab==='history'?<><td>{r.version}</td><td>{r.status}</td><td>{mb(r.size_bytes)}</td><td>{r.published_at?new Date(r.published_at).toLocaleString():'—'}</td><td>{r.release_notes}</td></>:tab==='users'?<><td>{r.name||r.auth_user_id||"Unnamed profile"}</td><td>{r.employee_code}</td><td>{r.email}</td><td>{r.access?`${r.access.role} · ${r.access.is_active?'Active':'Disabled'}`:'Not assigned'}</td><td style={{minWidth:180,whiteSpace:'normal'}}>{assignedNames(r.access)}{!!r.access?.surprise_apps?.length&&<div>Surprises: {assignedNames({allowed_apps:r.access.surprise_apps})}</div>}</td><td>{!r.auth_user_id?'Login not linked':r.access?.role==='SUPER_ADMIN'?'Protected':<button className="release-button" disabled={busy||r.status?.toUpperCase()!=='ACTIVE'} onClick={()=>grant(r,!r.access?.is_active)}>{r.access?.is_active?'Disable':'Grant HO'}</button>}{r.access?.role==='HO'&&<button className="release-button" disabled={busy||r.access.allowed_apps===undefined} onClick={()=>setEditing({id:r.auth_user_id,name:[r.name,r.employee_code,r.email].filter(Boolean).join(" / ")||r.auth_user_id,apps:r.access.allowed_apps,gifts:r.access.surprise_apps})}>Edit applications</button>}</td></>:tab==='devices'?<><td>{r.device_id}</td><td>{r.installed_version}</td><td>{new Date(r.last_seen).toLocaleString()}</td></>:<><td>{r.action}</td><td>{new Date(r.created_at).toLocaleString()}</td><td>{JSON.stringify(r.details)}</td></>}</tr>)}</tbody></table>{!rows.length&&<p className="release-empty">{busy?'Loading…':'No records to display.'}</p>}</div>}
 {message&&<p className="release-message" role="status">{message}</p>}</section>;
}
