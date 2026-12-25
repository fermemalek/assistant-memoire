// Isolated TEST APK only. No production, no arbitrary caller-supplied data or SQL.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { dbService } from './db/storage';
import { nativeSnapshot } from './services/fmBackup/am-native-backup.mjs';

const guard=registerPlugin<{qualification():Promise<{status:string}>}>('FmBackupDocuments');
type Snapshot=Record<'taches'|'lieux'|'remarques'|'file_audio'|'gps_targets'|'web_fired_alarms',unknown[]>;
declare global { interface Window { __fmAmTestSeed?:()=>Promise<string> } }
export function installAmTestSeed(){
 if(!Capacitor.isNativePlatform()||Capacitor.getPlatform()!=='android')return;
 // Force three concurrent cold startup calls before React mounts; the App and
 // network watcher may add more. All must share one native initialization.
 const starts=[dbService.init(),dbService.init(),dbService.init()];
 const sameFlight=starts.every(p=>p===starts[0]);
 const startup=Promise.all(starts).then(engines=>({engines,error:null}),e=>({engines:[],error:String(e)}));
 window.__fmAmTestSeed=async()=>{
  let stage='qualification';
  try{
   if(!Capacitor.isPluginAvailable('FmBackupDocuments')||(await guard.qualification()).status!=='test-sandbox')throw Error('Package TEST refusé');
   stage='moteur';
   const result=await startup;
   const engine=dbService.getStorageEngine();
   if(!sameFlight||result.error||result.engines.length!==3||result.engines.some(e=>e!=='sqlite')||engine!=='sqlite')throw Error('Initialisation concurrente: '+JSON.stringify(result)+'; moteur '+engine+'; natif '+(dbService.getNativeInitDiagnostic()??'aucune erreur native'));
   stage='lecture initiale';
   const before=await nativeSnapshot(dbService.nativeBackupSource()) as Snapshot;
   const counts=Object.fromEntries(Object.entries(before).map(([k,v])=>[k,v.length]));
   if(before.taches.length!==0||before.remarques.length!==0||before.file_audio.length!==0||before.lieux.length!==63||before.gps_targets.length!==0||before.web_fired_alarms.length!==0)throw Error('Base non vierge: '+JSON.stringify(counts));
   stage='ajout tâche';
   await dbService.addTache({id:'FM-C9-T1',titre:'FM-C9 tâche historique fictive',jour_semaine:'Ven',date:'2020-01-03',heure:'08:30',lieu_wilaya:'Djelfa',lieu_personnalise:'Point fictif',activite:'Tache',statut:'fait',montant_dzd:null,frequence:'ponctuel',date_debut:'2020-01-03',validations_dates:[]});
   stage='ajout audio';
   await dbService.addFileAudio({id:'FM-C9-A1',tache_id:'FM-C9-T1',chemin_fichier:'offline_notes/note_fictif.wav',donnees_base64:'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=',mime_type:'audio/wav',transcription:null,duree_ms:0,statut:'traite',cree_le:'2020-01-03T08:30:00.000Z'});
   stage='GPS et historique fictifs';
   const now=Date.now()-1000;
   localStorage.setItem('assistant_memoire_task_geo_target_v1_FM-C9-T1',JSON.stringify({taskId:'FM-C9-T1',target:{name:'Point fictif',wilaya:'Djelfa',latitude:1.23,longitude:4.56,accuracyMeters:5,capturedAt:now-100,confirmedAt:now,source:'device-gps-user-confirmed-v1',version:1}}));
   localStorage.setItem('assistant_memoire_web_fired_alarms_v1',JSON.stringify({'FM-C9-T1|2020-01-03|08:30':now}));
   stage='relecture native';
   const after=await nativeSnapshot(dbService.nativeBackupSource()) as Snapshot;
   if(after.taches.length!==1||after.lieux.length!==63||after.remarques.length!==0||after.file_audio.length!==1||after.gps_targets.length!==1||after.web_fired_alarms.length!==1)throw Error('Inventaire après fixture différent');
   return 'ok';
  }catch(e){return 'fail: '+stage+': '+(e instanceof Error?e.message:String(e)).slice(0,400);}
 };
}
