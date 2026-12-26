// Read-only independent native proof, no writes, no fixture source mutation.
// The tested user-facing path is the actual C15 UI; this hook only verifies it.
import {Capacitor} from '@capacitor/core';
import {CapacitorSQLite,SQLiteConnection} from '@capacitor-community/sqlite';
import {qualifyPreviewSandbox} from './services/fmBackup/nativeBackupPort';
import {readTrialStatus} from './services/fmBackup/nativeAdoptionTrial.TEST';
import {nativeSnapshot} from './services/fmBackup/am-native-backup.mjs';
import {canonical} from './services/fmBackup/am-validation.mjs';
import type {Tache,Remarque,FileAudio} from './types/models';
type Data={taches:Tache[];remarques:Remarque[];file_audio:FileAudio[];lieux:unknown[];gps_targets:{taskId:string;target:{longitude:number}}[];web_fired_alarms:{key:string;firedAt:number}[]};
declare global {interface Window {__fmC15Probe?:()=>Promise<Record<string,unknown>>}}
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
export function installAmC15Probe(){
 if(!Capacitor.isNativePlatform()||Capacitor.getPlatform()!=='android')return;
 window.__fmC15Probe=async()=>{
  let phase='qualification';
  try{
   if(!await qualifyPreviewSandbox())throw Error('APK TEST uniquement');
   phase='catalogue';const row=await readTrialStatus();if(!row||!row.candidate||!/^fm_am_recovery_[a-f0-9]{32}$/.test(row.candidate)||row.candidate===row.origin||!['prepared','active','parked'].includes(row.state))throw Error('Candidat indépendant non confirmé');
   const manager=new SQLiteConnection(CapacitorSQLite),name=row.candidate;
   phase='SQLite RO candidat';if(!(await manager.isDatabase(name)).result)throw Error('Candidat absent');
   let writable=false;try{writable=(await CapacitorSQLite.isDBOpen({database:name,readonly:false})).result===true}catch{}
   if(writable)throw Error('Connexion candidat RW encore active');
   const conn=await manager.createConnection(name,false,'no-encryption',1,true);
   try{
    await conn.open();if(!(await CapacitorSQLite.isDBOpen({database:name,readonly:true})).result)throw Error('Lecture SQLite native absente');
    phase='snapshot 6 sections';const side=(await conn.query('SELECT key,value FROM fm_am_recovery_sidecars')).values??[];
    const map=new Map<string,string>();
    for(const item of side){if(typeof item.key!=='string'||typeof item.value!=='string'||map.has(item.key))throw Error('Sidecar candidat invalide');map.set(item.key,item.value)}
    const storage={length:map.size,key:(i:number)=>[...map.keys()][i]??null,getItem:(k:string)=>map.get(k)??null} as Storage;
    const d=await nativeSnapshot({engine:'sqlite',query:q=>conn.query(q),storage}) as unknown as Data;
    const logical=await sha(canonical(d));if(logical!==row.logical)throw Error('Digest physique logique différent du catalogue');
    const note=d.remarques.find(n=>n.id==='FM-AM-ROUTE003-N'),task=d.taches.find(t=>t.id==='FM-AM-ROUTE003-T'),audio=d.file_audio.find(a=>a.id==='FM-AM-ROUTE003-A');
    if(!note||!task||!audio?.donnees_base64)throw Error('Fixture C15 absente');
    const others=await sha(canonical({...d,remarques:d.remarques.filter(n=>n.id!==note.id)}));
    const audioHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(atob(audio.donnees_base64),c=>c.charCodeAt(0)))),b=>b.toString(16).padStart(2,'0')).join('');
    return {ok:true,row,logical,others,audioHash,note:note.texte,task:task.titre,gps:d.gps_targets.find(g=>g.taskId===task.id)?.target.longitude,history:d.web_fired_alarms.find(h=>h.key===task.id+'|2020-01-03|08:30')?.firedAt,counts:Object.fromEntries(Object.entries(d).map(([k,v])=>[k,v.length]))};
   }finally{await manager.closeConnection(name,true)}
  }catch(e){return {ok:false,error:phase+': '+(e instanceof Error?e.message:String(e)).slice(0,300)}}
 };
}
