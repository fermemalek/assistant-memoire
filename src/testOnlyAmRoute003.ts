// Firebase instrumentation fixture only. Exact TEST package qualification before any action.
import {Capacitor} from '@capacitor/core';
import {CapacitorSQLite,SQLiteConnection} from '@capacitor-community/sqlite';
import {dbService} from './db/storage';
import {nativeSnapshot} from './services/fmBackup/am-native-backup.mjs';
import {canonical} from './services/fmBackup/am-validation.mjs';
import {qualifyPreviewSandbox} from './services/fmBackup/nativeBackupPort';
import {isRecoveryPreview,previewRequest,profileStorage,PREVIEW_BOOT_KEY} from './services/profileRouter.TEST';
import {getTaskGeoTarget,captureTaskGeoPoint} from './services/taskGeoTarget';
import {syncAlarms,sendTestAlarm,requestNotificationPermissions} from './services/notificationService';
import {syncWithSupabase,isSupabaseConfigured} from './services/supabaseSync';
import {voiceService} from './services/voiceService';
import {geoRadarService} from './services/geoRadarService';
import {runDailyEncryptedBackup,ensureRecoveryKey} from './services/backupService';
import type {Tache,Remarque,FileAudio} from './types/models';

const ID='FM-AM-ROUTE003-T', NOTE='FM-AM-ROUTE003-N', AUDIO='FM-AM-ROUTE003-A';
const MARK='assistant_memoire_TEST_route003_marker_v1',GPS='assistant_memoire_task_geo_target_v1_'+ID,FIRED='assistant_memoire_web_fired_alarms_v1';
const HISTORY=ID+'|2020-01-03|08:30';
const wavA='UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgQ==',wavS='UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACCgw==';
const date='2020-01-03',instant='2020-01-03T08:30:00.000Z';
type Phase='baseline'|'seed'|'editSource'|'captureStage'|'probeRecovery'|'sourceAfter'|'cleanup';
type Data={taches:Tache[];remarques:Remarque[];file_audio:FileAudio[];lieux:unknown[];gps_targets:{taskId:string;target:{longitude:number}}[];web_fired_alarms:{key:string;firedAt:number}[]};
type Marker={before:string;priorFired:string|null;archiveHash?:string;sourceHash?:string;stageName?:string;archiveAudioHash?:string;sourceAudioHash?:string;archiveFire?:number;sourceFire?:number};
declare global {interface Window {__fmAmRoute003?:(action:Phase)=>Promise<Record<string,unknown>>}}
const requireTrue=(v:unknown,msg:string)=>{if(!v)throw Error(msg)};
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
async function audioSha(base64:string){const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')}
async function snapshot(){const d=await nativeSnapshot(dbService.nativeBackupSource()) as Data;return {d,logical:await sha(canonical(d)),counts:Object.fromEntries(Object.entries(d).map(([k,v])=>[k,v.length]))}}
const getMarker=():Marker=>{const r=localStorage.getItem(MARK);if(!r)throw Error('Marqueur de fixture absent');return JSON.parse(r) as Marker};
const storeMarker=(m:Marker)=>localStorage.setItem(MARK,JSON.stringify(m));
const readFired=()=>JSON.parse(localStorage.getItem(FIRED)??'{}') as Record<string,number>;
const setMockSidecars=(longitude:number,firedAt:number)=>{
 const now=Date.now()-1000;localStorage.setItem(GPS,JSON.stringify({taskId:ID,target:{name:'Point fictif route003',wilaya:'Djelfa',latitude:1.23,longitude,accuracyMeters:5,capturedAt:now-100,confirmedAt:now,source:'device-gps-user-confirmed-v1',version:1}}));
 localStorage.setItem(FIRED,JSON.stringify({...readFired(),[HISTORY]:firedAt}));
}
const task=(suffix:string):Tache=>({id:ID,titre:'FM-ROUTE003-TASK-'+suffix,jour_semaine:'Ven',date,heure:'08:30',lieu_wilaya:'Djelfa',lieu_personnalise:'Point fictif route003',activite:'Tache',statut:'fait',montant_dzd:null,frequence:'ponctuel',date_debut:date,validations_dates:[]});
const note=(suffix:string):Remarque=>({id:NOTE,texte:'FM-ROUTE003-NOTE-'+suffix,cree_le:instant,modifie_le:instant});
const audio=(suffix:string):FileAudio=>({id:AUDIO,tache_id:ID,chemin_fichier:'offline_notes/FM-ROUTE003-'+suffix+'.wav',donnees_base64:suffix==='ARCHIVE'?wavA:wavS,mime_type:'audio/wav',transcription:null,duree_ms:1,statut:'traite',cree_le:instant});
async function expectReject(fn:()=>Promise<unknown>,label:string){try{await fn()}catch{return}throw Error('Action non bloquée: '+label)}
async function fixtureView(){
 const s=await snapshot(),t=s.d.taches.find(t=>t.id===ID),n=s.d.remarques.find(n=>n.id===NOTE),a=s.d.file_audio.find(a=>a.id===AUDIO);
 requireTrue(t&&n&&a?.donnees_base64,'Fixture incomplète');
 return {logical:s.logical,counts:s.counts,title:t!.titre,note:n!.texte,audioHash:await audioSha(a!.donnees_base64!),gps:getTaskGeoTarget(t!)?.longitude??null,history:s.d.web_fired_alarms.find(h=>h.key===HISTORY)?.firedAt??null};
}
async function rwOpen(name:string){try{return (await CapacitorSQLite.isDBOpen({database:name,readonly:false})).result===true}catch{return false}}
export function installAmRoute003Probe(){
 if(!Capacitor.isNativePlatform()||Capacitor.getPlatform()!=='android')return;
 let busy=false;
 window.__fmAmRoute003=async(action)=>{
  if(busy)return {ok:false,error:'Probe déjà en cours'};busy=true;let stage='qualification';
  try{
   requireTrue(await qualifyPreviewSandbox(),'APK TEST uniquement');stage='SQLite';requireTrue(await dbService.init()==='sqlite','SQLite natif requis');
   if(action==='baseline'){
    requireTrue(!isRecoveryPreview()&&!localStorage.getItem(MARK)&&!localStorage.getItem(PREVIEW_BOOT_KEY),'Profil source attendu sans fixture précédente');
    const s=await snapshot();requireTrue(!s.d.taches.some(t=>t.id===ID||t.statut!=='fait')&&!s.d.remarques.some(n=>n.id===NOTE)&&!s.d.file_audio.some(a=>a.id===AUDIO)&&!localStorage.getItem(GPS)&&!Object.prototype.hasOwnProperty.call(readFired(),HISTORY),'Fixture préexistante ou autres tâches actives');
    return {ok:true,logical:s.logical,counts:s.counts};
   }
   if(action==='seed'){
    requireTrue(!isRecoveryPreview()&&!localStorage.getItem(MARK)&&!localStorage.getItem(PREVIEW_BOOT_KEY),'Source vierge de cette recette attendue');
    const s=await snapshot();requireTrue(!s.d.taches.some(t=>t.id===ID||t.statut!=='fait')&&!s.d.remarques.some(n=>n.id===NOTE)&&!s.d.file_audio.some(a=>a.id===AUDIO)&&!localStorage.getItem(GPS)&&!Object.prototype.hasOwnProperty.call(readFired(),HISTORY),'Fixture préexistante');
    const m:Marker={before:s.logical,priorFired:localStorage.getItem(FIRED)};storeMarker(m);
    stage='seed fictif';await dbService.addTache(task('ARCHIVE'));await dbService.upsertRemarque(note('ARCHIVE'));await dbService.addFileAudio(audio('ARCHIVE'));const fire=Date.now()-3000;setMockSidecars(4.56,fire);
    const v=await fixtureView();m.archiveHash=v.logical;m.archiveAudioHash=v.audioHash;m.archiveFire=fire;storeMarker(m);return {ok:true,...v};
   }
   const m=getMarker();requireTrue(typeof m.archiveHash==='string','Fixture archive non préparée');
   if(action==='editSource'){
    requireTrue(!isRecoveryPreview()&&!m.sourceHash,'Source avant mutation attendue');const before=await fixtureView();requireTrue(before.logical===m.archiveHash,'Source a changé depuis export');
    stage='mutation source fictive';await dbService.updateTache(task('SOURCE'));await dbService.upsertRemarque(note('SOURCE'));await dbService.deleteFileAudio(AUDIO);await dbService.addFileAudio(audio('SOURCE'));const fire=(m.archiveFire??Date.now()-3000)+1000;setMockSidecars(7.89,fire);
    const v=await fixtureView();requireTrue(v.logical!==m.archiveHash&&v.audioHash!==m.archiveAudioHash,'Source et archive non différenciées');m.sourceHash=v.logical;m.sourceAudioHash=v.audioHash;m.sourceFire=fire;storeMarker(m);return {ok:true,...v};
   }
   if(action==='captureStage'){
    requireTrue(!isRecoveryPreview()&&!m.stageName,'Demande froide source attendue');const raw=localStorage.getItem(PREVIEW_BOOT_KEY);requireTrue(raw,'Demande froide absente');const p=JSON.parse(raw!);requireTrue(/^fm_am_recovery_[0-9a-f]{32}$/.test(p.stageName)&&p.logicalSha256===m.archiveHash&&p.mode==='read-only-preview','Demande non liée archive fictive');
    const v=await fixtureView();requireTrue(v.logical===m.sourceHash,'Source modifiée pendant préparation');m.stageName=p.stageName;storeMarker(m);return {ok:true,...v,stageName:p.stageName};
   }
   if(action==='probeRecovery'){
    stage='route native';const p=previewRequest();requireTrue(isRecoveryPreview()&&p&&p.stageName===m.stageName&&p.logicalSha256===m.archiveHash,'Route froide différente');
    const v=await fixtureView();requireTrue(v.logical===m.archiveHash&&v.audioHash===m.archiveAudioHash&&v.gps===4.56&&v.history===m.archiveFire,'Copie restaurée différente');
    requireTrue(JSON.parse(localStorage.getItem(GPS)??'null')?.target?.longitude===7.89&&readFired()[HISTORY]===m.sourceFire,'Préférences source fuites ou modifiées');
    stage='pont SQLite RO';const name=p!.stageName;
    requireTrue((await CapacitorSQLite.isDBOpen({database:name,readonly:true})).result===true,'Connexion native readonly absente');
    requireTrue(!(await rwOpen(name)),'Connexion native writable staging inattendue');
    const qry=await CapacitorSQLite.query({database:name,readonly:true,statement:'SELECT titre FROM taches WHERE id=?',values:[ID]});requireTrue(qry.values?.[0]?.titre===task('ARCHIVE').titre,'Lecture native RO différente');
    await expectReject(()=>CapacitorSQLite.run({database:name,readonly:true,statement:'UPDATE remarques SET texte=? WHERE id=?',values:['FICTIF MUTATION REFUSEE',NOTE],transaction:false,returnMode:'no'}),'Native SQLite write RO');
    stage='gardes application';const t=(await dbService.getTaches()).find(x=>x.id===ID)!,n=(await dbService.getRemarques()).find(x=>x.id===NOTE)!,a=(await dbService.getFileAudio()).find(x=>x.id===AUDIO)!;
    const writes=[()=>dbService.addTache(t),()=>dbService.updateTache(t),()=>dbService.updateTacheStatut(ID,'a_faire'),()=>dbService.toggleTacheDoneForDate(ID,date),()=>dbService.reporterTachesVersDemain([ID]),()=>dbService.deleteTaches([ID]),()=>dbService.addFileAudio(a),()=>dbService.updateFileAudioStatut(AUDIO,'erreur'),()=>dbService.deleteFileAudio(AUDIO),()=>dbService.upsertRemarque(n),()=>dbService.deleteRemarques([NOTE]),()=>dbService.upsertTache(t),()=>dbService.createNativeRecoveryStage('fm_am_recovery_'+'a'.repeat(32))];
    for(const w of writes)await expectReject(w,'Mutateur DB');
    await expectReject(async()=>profileStorage().setItem(GPS,'FICTIF interdit'),'Sidecar write');
    await expectReject(async()=>profileStorage().removeItem(FIRED),'Historique delete');
    await expectReject(()=>syncAlarms([t],false),'Replanification');
    requireTrue(await sendTestAlarm()===false&&!(await requestNotificationPermissions()).notificationsGranted,'Alarme non bloquée');
    const sync=await syncWithSupabase(true);requireTrue(!isSupabaseConfigured()&&!sync.ok&&!sync.configured&&sync.pushed===0&&sync.pulled===0,'Sync non bloquée');
    await expectReject(()=>voiceService.startRecording(),'Micro');await expectReject(()=>captureTaskGeoPoint(t),'Capture GPS');
    requireTrue(await geoRadarService.locateCurrentCity()===null&&await voiceService.processOfflineQueue('FICTIF',()=>{})===0,'GPS/queue voix non bloqués');
    requireTrue(!(await runDailyEncryptedBackup(true)).ok,'Backup automatique non bloqué');await expectReject(async()=>ensureRecoveryKey(),'Clé legacy');
    const after=await fixtureView();requireTrue(after.logical===v.logical,'Copie altérée par probes');
    return {ok:true,...after,stageName:name,readonly:true,guards:13};
   }
   if(action==='sourceAfter'){
    requireTrue(!isRecoveryPreview()&&!localStorage.getItem(PREVIEW_BOOT_KEY),'Retour source non confirmé');const v=await fixtureView();requireTrue(v.logical===m.sourceHash&&v.audioHash===m.sourceAudioHash&&v.gps===7.89&&v.history===m.sourceFire,'Source après retour différente');return {ok:true,...v};
   }
   if(action==='cleanup'){
    requireTrue(!isRecoveryPreview()&&!localStorage.getItem(PREVIEW_BOOT_KEY),'Nettoyage source froide seulement');const v=await fixtureView();requireTrue(v.logical===m.sourceHash,'Source a changé, aucun nettoyage automatique');
    const current=readFired();delete current[HISTORY];requireTrue(JSON.stringify(current)===JSON.stringify(JSON.parse(m.priorFired??'{}')),'Autre historique modifié');
    stage='nettoyage fixtures exactes';await dbService.deleteFileAudio(AUDIO);await dbService.deleteRemarques([NOTE]);await dbService.deleteTaches([ID]);localStorage.removeItem(GPS);
    if(m.priorFired===null)localStorage.removeItem(FIRED);else localStorage.setItem(FIRED,m.priorFired);
    const post=await snapshot();requireTrue(post.logical===m.before,'Autres données modifiées pendant nettoyage');
    stage='nettoyage stage exact';const name=m.stageName;requireTrue(name&&/^fm_am_recovery_[0-9a-f]{32}$/.test(name),'Nom staging invalide');
    const manager=new SQLiteConnection(CapacitorSQLite);requireTrue((await manager.isDatabase(name!)).result,'Stage absent avant nettoyage');
    // no checkConnectionsConsistency() here: never close unrelated source manager.
    const conn=await manager.createConnection(name!,false,'no-encryption',1,false);
    try{await conn.open();await conn.delete()}finally{if((await manager.isConnection(name!,false)).result)await manager.closeConnection(name!,false)}
    requireTrue(!(await manager.isDatabase(name!)).result,'Stage non supprimé');localStorage.removeItem(MARK);return {ok:true,logical:post.logical,counts:post.counts,stageDeleted:true};
   }
   throw Error('Action inconnue')
  }catch(e){return {ok:false,error:stage+': '+(e instanceof Error?e.message:String(e)).slice(0,350)}}finally{busy=false}
 };
}
