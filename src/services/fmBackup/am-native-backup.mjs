import {createBackup} from './backup-core.mjs';
import {encryptBackup,decryptBackup} from './encryption.mjs';
import {validateSections,canonical,canonicalRows,SECTIONS} from './am-validation.mjs';
export const SCHEMA='AM-SQLite-v2-GPS-v1-LOCAL-v1';
export const MAX_WIRE=4*1024*1024;
const options={expectedAppId:'AM',expectedSchemaVersion:SCHEMA,requiredSections:SECTIONS,maxPlaintextBytes:2800000,maxBytes:2600000};
const TABLES=Object.freeze({
 taches:['id','titre','jour_semaine','date','heure','lieu_wilaya','lieu_personnalise','activite','statut','montant_dzd','frequence','date_debut','date_fin','validations_dates'],
 lieux:['id','code_wilaya','nom','type','wilaya_parent','latitude','longitude'],
 remarques:['id','texte','cree_le','modifie_le'],
 file_audio:['id','tache_id','chemin_fichier','donnees_base64','mime_type','transcription','duree_ms','statut','cree_le']
});
const GPS='assistant_memoire_task_geo_target_v1_', FIRED='assistant_memoire_web_fired_alarms_v1', JOURNAL='assistant_memoire_c6_restore_pending';
const names=Object.keys(TABLES), fail=m=>{throw Error(m)}, enc=new TextEncoder();
export const SNAPSHOT_SQL=names.map(t=>"SELECT '"+t+"' AS section,json_object("+TABLES[t].map(k=>"'"+k+"',"+k).join(',')+") AS row_json FROM "+t).join(' UNION ALL ');
const rows=r=>Array.isArray(r)?r:Array.isArray(r?.values)?r.values:fail('Lecture SQLite invalide');
const quoteId=id=>GPS+encodeURIComponent(id);
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
export async function checkSchema(query){
 for(const t of names){
  const actual=rows(await query('PRAGMA table_info('+t+')')).map(r=>r.name).sort();
  if(JSON.stringify(actual)!==JSON.stringify([...TABLES[t]].sort()))fail('Schéma SQLite AM incompatible: '+t);
 }
}
export async function collectTables(query){
 await checkSchema(query);
 const out=Object.fromEntries(names.map(t=>[t,[]]));let size=0;
 // One SQLite statement, one read snapshot across all four tables. No silent fallback.
 for(const r of rows(await query(SNAPSHOT_SQL))){
  if(!Object.hasOwn(out,r.section)||typeof r.row_json!=='string'||(size+=enc.encode(r.row_json).length)>2600000)fail('Snapshot SQLite hors limites');
  const row=JSON.parse(r.row_json);
  if(r.section==='taches'){
   if(typeof row.validations_dates!=='string')fail('Historique de validations SQLite non conforme');
   row.validations_dates=JSON.parse(row.validations_dates); // no default/fabrication
   if(!Array.isArray(row.validations_dates))fail('Historique de validations SQLite invalide');
  }
  out[r.section].push(row);
 }
 return Object.fromEntries(names.map(t=>[t,canonicalRows(out[t])]));
}
export function collectSidecars(storage){
 if(storage.getItem(JOURNAL)!==null)fail('Reprise précédente en suspens');
 const gps_targets=[];
 for(let i=0;i<storage.length;i++){
  const k=storage.key(i);
  if(k?.startsWith(GPS)){
   const row=JSON.parse(storage.getItem(k));
   if(!row||typeof row.taskId!=='string'||quoteId(row.taskId)!==k)fail('Cible GPS orpheline');
   gps_targets.push(row);
  }
 }
 const raw=storage.getItem(FIRED), fired=raw===null?{}:JSON.parse(raw);
 if(!plain(fired))fail('Historique Web invalide');
 return {gps_targets:canonicalRows(gps_targets),web_fired_alarms:canonicalRows(Object.entries(fired).map(([key,firedAt])=>({key,firedAt})))};
}
export async function nativeSnapshot({engine,query,storage}){
 if(engine!=='sqlite')fail('SQLite natif requis, aucun repli vers IndexedDB');
 const take=async()=>{const side=collectSidecars(storage);const main=await collectTables(query);const after=collectSidecars(storage);if(JSON.stringify(side)!==JSON.stringify(after))fail('Préférences modifiées pendant lecture');return validateSections({...main,...side})};
 const a=await take(), b=await take();
 if(canonical(a)!==canonical(b))fail('Données modifiées pendant lecture');
 return b;
}
const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
const wire=text=>{if(typeof text!=='string'||enc.encode(text).length>MAX_WIRE)fail('Archive supérieure à 4 Mio (SAF)');return text};
export async function exportNative(source,password,confirmation,consent){
 if(consent!==true||password!==confirmation)fail('Consentement et confirmation requis');
 const sections=await nativeSnapshot(source);
 const backup=await createBackup({appId:'AM',schemaVersion:SCHEMA,createdAt:new Date().toISOString(),sections},{requiredSections:SECTIONS,maxBytes:options.maxBytes});
 return wire(await encryptBackup(JSON.stringify(backup),password,options));
}
async function decode(text,password){
 const result=await decryptBackup(wire(text),password,options);
 validateSections(result.payload.sections);
 return result;
}
export async function inspectNative(text,password,consent){
 if(consent!==true)fail('Consentement requis');
 const {payload,container}=await decode(text,password);
 return {digest:await digest(text),payloadDigest:container.manifest.sha256,counts:{...container.manifest.counts},schemaVersion:SCHEMA,createdAt:payload.createdAt};
}
export const RECOVERY_SIDECARS_SQL='CREATE TABLE fm_am_recovery_sidecars (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);';
function getStageRows(section,row){
 return TABLES[section].map(k=>k==='validations_dates'?JSON.stringify(row[k]):row[k]??null);
}
function toStoredSidecars(s){
 const out=s.gps_targets.map(r=>[quoteId(r.taskId),JSON.stringify(r)]);
 if(s.web_fired_alarms.length)out.push([FIRED,JSON.stringify(Object.fromEntries(s.web_fired_alarms.map(r=>[r.key,r.firedAt])))]);
 return out;
}
async function readStage(stage){
 const main=await collectTables(stage.query);
 const side=rows(await stage.query('SELECT key,value FROM fm_am_recovery_sidecars'));
 const map=new Map(side.map(r=>[r.key,r.value]));
 if(map.size!==side.length||[...map.keys()].some(k=>k!==FIRED&&!k.startsWith(GPS)))fail('Préférences de récupération invalides');
 const local={length:map.size,key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null};
 return validateSections({...main,...collectSidecars(local)});
}
// createFreshStage MUST create a unique independent DB; no attach/swap/adoption, no alarm scheduling.
// Transaction includes schema + all 4 tables + both sidecar sections. Readback before and after commit.
export async function restoreIndependent(text,password,preview,consent,createFreshStage){
 if(consent!==true||!preview||preview.digest!==await digest(wire(text)))fail('Confirmez l’archive prévisualisée');
 const {payload,container}=await decode(text,password);
 if(preview.payloadDigest!==container.manifest.sha256||JSON.stringify(preview.counts)!==JSON.stringify(container.manifest.counts))fail('Aperçu différent');
 const id='fm_am_recovery_'+crypto.randomUUID().replaceAll('-','');
 const stage=await createFreshStage(id);
 let complete=false,committed=false;
 try{
  if(stage.name!==id)fail('Destination indépendante non confirmée');
  const existing=rows(await stage.query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'android_metadata'"));
  if(existing.length)fail('Destination non vide');
  await stage.begin();
  await stage.initialize();
  for(const t of names)for(const row of payload.sections[t])await stage.run('INSERT INTO '+t+' ('+TABLES[t].join(',')+') VALUES ('+TABLES[t].map(()=>'?').join(',')+')',getStageRows(t,row));
  for(const row of toStoredSidecars(payload.sections))await stage.run('INSERT INTO fm_am_recovery_sidecars(key,value) VALUES (?,?)',row);
  if(canonical(await readStage(stage))!==canonical(payload.sections))fail('Relecture SQLite différente avant commit');
  await stage.commit(); committed=true;
  // close and reopen the same distinct database, never the active DB.
  await stage.reopen();
  if(canonical(await readStage(stage))!==canonical(payload.sections))fail('Relecture SQLite différente après réouverture');
  complete=true;
  return {status:'staged-not-adopted',name:id,counts:container.manifest.counts,logicalSha256:await digest(canonical(payload.sections))};
 }catch(e){
  if(!committed){try{await stage.rollback()}catch{}}
  throw Error('Récupération indépendante non confirmée ; aucune adoption. '+(e instanceof Error?e.message:'Erreur'));
 }finally{
  await stage.finish(complete); // close; cleanup ONLY exact generated database on failure
 }
}
