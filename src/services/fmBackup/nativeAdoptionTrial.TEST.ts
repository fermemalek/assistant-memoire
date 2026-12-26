// C15 TEST isolated candidate only; source DBService is never initialized on active trial boot.
// Uses SQLite catalogue CAS, no global alarm/cloud/voice/GPS capture, no source DB write.
import {Capacitor} from '@capacitor/core';
import {CapacitorSQLite,SQLiteConnection,type SQLiteDBConnection} from '@capacitor-community/sqlite';
import {dbService} from '../../db/storage';
import {CREATE_TABLES_SQL} from '../../db/schema';
import {RECOVERY_SIDECARS_SQL,nativeSnapshot,exportNative,inspectNative,restoreIndependent,type Stage} from './am-native-backup.mjs';
import {canonical,validateSections} from './am-validation.mjs';
import {isRecoveryPreview,previewRequest,PREVIEW_BOOT_KEY} from '../profileRouter.TEST';
import {qualifyPreviewSandbox} from './nativeBackupPort';
import {CREATE_CATALOGUE,readTrial,claimPreparation,registerCandidate,completePreparation,activateTrial,beginEdit,finishEdit,parkTrial,reopenParked,type TrialPort,type TrialRow} from './adoption-trial.TEST.mjs';
import type {Tache,Remarque,FileAudio,Lieu} from '../../types/models';
const CAT='fm_am_adoption_catalogue_v1',NAME=/^fm_am_recovery_[a-f0-9]{32}$/;
const assert=(v:unknown,m:string)=>{if(!v)throw Error(m)};
const sha=async(x:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,'0')).join('');
type Data={taches:Tache[];remarques:Remarque[];file_audio:FileAudio[];lieux:Lieu[];gps_targets:unknown[];web_fired_alarms:unknown[]};
type View={row:TrialRow;data:Data};
let busy=false;
async function exclusive<T>(fn:()=>Promise<T>){assert(!busy,'Essai déjà en cours');busy=true;try{assert(await qualifyPreviewSandbox(),'APK TEST uniquement');return await fn()}finally{busy=false}}
async function open(name:string,existing:boolean){
 assert(name===CAT||NAME.test(name),'Nom SQLite non autorisé');
 const manager=new SQLiteConnection(CapacitorSQLite);
 if(existing)assert((await manager.isDatabase(name)).result,'Base indépendante absente');
 // This module owns only CAT and its generated writable candidate; do not run global consistency checks.
 // In a cold JS restart an exact previously opened candidate/catalogue connection can survive.
 let stale=false;
 try{stale=(await CapacitorSQLite.isDBOpen({database:name,readonly:false})).result===true}catch{/* absent */}
 if(stale)await CapacitorSQLite.closeConnection({database:name,readonly:false});
 const conn=await manager.createConnection(name,false,'no-encryption',1,false);
 try{await conn.open()}catch(e){await manager.closeConnection(name,false);throw e}
 return {manager,conn,close:()=>manager.closeConnection(name,false)};
}
async function withCatalogue<T>(fn:(p:TrialPort)=>Promise<T>){
 const h=await open(CAT,false);
 try{
  await h.conn.execute(CREATE_CATALOGUE);
  const p:TrialPort={query:async q=>(await h.conn.query(q)).values??[],run:async(q,v)=>Number((await h.conn.run(q,v,true,'no')).changes?.changes??-1)};
  return await fn(p);
 }finally{await h.close()}
}
async function stageFactory(name:string,port:TrialPort,claim:TrialRow):Promise<Stage>{
 const manager=new SQLiteConnection(CapacitorSQLite);
 assert(NAME.test(name)&&name!==claim.origin&&!(await manager.isDatabase(name)).result&&!(await manager.isConnection(name,false)).result,'Destination nouvelle requise');
 await registerCandidate(port,claim.generation,name);
 let conn=await manager.createConnection(name,false,'no-encryption',1,false);
 try{await conn.open()}catch(e){try{await manager.closeConnection(name,false)}catch{}throw e}
 return {name,query:q=>conn.query(q),begin:()=>conn.beginTransaction(),initialize:()=>conn.execute(CREATE_TABLES_SQL+RECOVERY_SIDECARS_SQL,false),run:(q,v)=>conn.run(q,v,false),commit:()=>conn.commitTransaction(),rollback:()=>conn.rollbackTransaction(),reopen:async()=>{await manager.closeConnection(name,false);conn=await manager.createConnection(name,false,'no-encryption',1,false);await conn.open()},finish:async ok=>{try{if(!ok)await conn.delete()}finally{if((await manager.isConnection(name,false)).result)await manager.closeConnection(name,false)}assert((await manager.isDatabase(name)).result===ok,'Conservation/nettoyage non confirmé')}};
}
async function candidate<T>(row:TrialRow,fn:(conn:SQLiteDBConnection,snap:()=>Promise<{data:Data;logical:string}>)=>Promise<T>){
 assert(row.candidate&&NAME.test(row.candidate)&&row.candidate!==row.origin,'Candidat séparé obligatoire');
 const h=await open(row.candidate!,true);
 const snap=async()=>{
  const values=(await h.conn.query('SELECT key,value FROM fm_am_recovery_sidecars')).values??[];
  const map=new Map<string,string>();
  for(const r of values){assert(typeof r.key==='string'&&typeof r.value==='string'&&!map.has(r.key),'Préférence candidat invalide');map.set(r.key,r.value)}
  const storage={length:map.size,key:(i:number)=>[...map.keys()][i]??null,getItem:(k:string)=>map.get(k)??null} as Storage;
  const data=await nativeSnapshot({engine:'sqlite',query:q=>h.conn.query(q),storage}) as unknown as Data;
  return {data,logical:await sha(canonical(data))};
 };
 try{return await fn(h.conn,snap)}finally{await h.close()}
}
function clearMatchingSourceRequest(row:TrialRow){
 const raw=localStorage.getItem(PREVIEW_BOOT_KEY);
 if(raw!==null){const q=JSON.parse(raw);assert(q.stageName===row.origin&&q.mode==='read-only-preview','Demande de route étrangère : refus');localStorage.removeItem(PREVIEW_BOOT_KEY);assert(localStorage.getItem(PREVIEW_BOOT_KEY)===null,'Retour source non confirmé')}
}
export async function prepareTrialFromReader(password:string,confirmation:string,yes:boolean){
 return exclusive(async()=>{
  assert(isRecoveryPreview()&&yes&&password===confirmation,'Lecteur TEST et consentement requis');
  const origin=previewRequest()!,source=dbService.nativeBackupSource(),before=await nativeSnapshot(source);
  const logical=await sha(canonical(before));assert(logical===origin.logicalSha256,'Archive lecteur différente');
  // Temporary encrypted in-memory archive only, no file or cloud. Reuse actual C14 validation + staging.
  const encrypted=await exportNative(source,password,confirmation,true),preview=await inspectNative(encrypted,password,true);
  return withCatalogue(async p=>{
   const claim=await claimPreparation(p,origin.stageName,logical,true);
   const restored=await restoreIndependent(encrypted,password,preview,true,id=>stageFactory(id,p,claim));
   const reg=await readTrial(p);assert(reg?.candidate===restored.name&&restored.logicalSha256===logical,'Candidat restauration différent');
   assert(await sha(canonical(await nativeSnapshot(source)))===logical,'Lecteur modifié pendant copie');
   return completePreparation(p,reg!.generation,restored.logicalSha256);
  })
 });
}
export async function activatePreparedTrial(gen:number,yes:boolean){
 return exclusive(()=>withCatalogue(async p=>{
  const row=await readTrial(p);assert(row?.state==='prepared'&&row.generation===gen&&yes&&isRecoveryPreview()&&previewRequest()?.stageName===row.origin,'Activation non autorisée');
  const s=await candidate(row!,(_c,snap)=>snap());return activateTrial(p,gen,s.logical,true);
 }));
}
export async function trialBoot():Promise<View|null>{
 if(!Capacitor.isNativePlatform()||!await qualifyPreviewSandbox())return null;
 return exclusive(async()=>{
  // C14 tests untouched when C15 has never created a catalogue.
  if(!(await CapacitorSQLite.isDatabase({database:CAT})).result)return null;
  return withCatalogue(async p=>{
   let row=await readTrial(p);if(!row)return null;
   if(row.state==='parked'){clearMatchingSourceRequest(row);return null}
   if(row.state==='preparing'||row.state==='prepared')return null;
   const s=await candidate(row,(_c,snap)=>snap());
   if(row.state==='editing')row=await finishEdit(p,row.generation,s.logical);
   assert(row.state==='active'&&row.logical===s.logical,'Essai candidat non reconnu; aucune ouverture source');
   return {row,data:s.data};
  });
 });
}
export async function readTrialStatus(){
 return exclusive(async()=>!(await CapacitorSQLite.isDatabase({database:CAT})).result?null:withCatalogue(readTrial))
}
export async function editTrialNote(gen:number,id:string,text:string,yes:boolean):Promise<View>{
 return exclusive(()=>withCatalogue(async p=>{
  const row=await readTrial(p);assert(row?.state==='active'&&row.generation===gen&&yes,'Edition non autorisée');
  assert(typeof text==='string'&&text.trim().length>0&&text.length<=100000,'Note invalide');
  return candidate(row!,async(conn,snap)=>{
   const before=await snap();assert(before.logical===row!.logical,'Candidat a changé');
   const next=structuredClone(before.data),note=next.remarques.find(r=>r.id===id);assert(note&&note.texte!==text,'Note absente ou inchangée');
   const oldText=note!.texte,oldTime=note!.modifie_le;
   note!.texte=text;note!.modifie_le=new Date(Math.max(Date.now(),Date.parse(oldTime)+1)).toISOString();
   validateSections(next);const intended=await sha(canonical(next));
   const locked=await beginEdit(p,gen,before.logical,intended,true);
   // SQLite atomic update of exactly one candidate row. If process dies after commit,
   // catalogue remains editing with old/new digest. Recovery accepts only those digests.
   const ret=await conn.run('UPDATE remarques SET texte=?,modifie_le=? WHERE id=? AND texte=? AND modifie_le=?',[text,note!.modifie_le,id,oldText,oldTime],true,'no');
   assert(ret.changes?.changes===1,'Écriture candidat non confirmée');
   const after=await snap();assert(after.logical===intended,'Edition non identique au journal');
   return {row:await finishEdit(p,locked.generation,after.logical),data:after.data};
  })
 }));
}
export async function parkActiveTrial(gen:number,yes:boolean){
 return exclusive(()=>withCatalogue(async p=>{
  const row=await readTrial(p);assert(row?.state==='active'&&row.generation===gen&&yes,'Retour non autorisé');
  const s=await candidate(row!,(_c,snap)=>snap());
  const parked=await parkTrial(p,gen,s.logical,true);clearMatchingSourceRequest(parked);return parked;
 }));
}
export async function resumeParkedTrial(gen:number,yes:boolean){
 return exclusive(()=>withCatalogue(async p=>{
  const row=await readTrial(p);assert(row?.state==='parked'&&row.generation===gen&&yes,'Reprise non autorisée');
  const s=await candidate(row!,(_c,snap)=>snap());return reopenParked(p,gen,s.logical,true);
 }));
}
