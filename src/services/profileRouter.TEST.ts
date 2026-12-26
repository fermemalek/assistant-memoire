// C12 TEST only: cold read-only recovery profile, never hot switch or adoption.
import {DB_NAME} from '../db/schema';
export const PREVIEW_BOOT_KEY='assistant_memoire_TEST_recovery_preview_v1';
const GPS='assistant_memoire_task_geo_target_v1_', FIRED='assistant_memoire_web_fired_alarms_v1';
const STAGE=/^fm_am_recovery_[0-9a-f]{32}$/, SHA=/^[0-9a-f]{64}$/, PROFILE=/^AM-FICTIF-[A-Z0-9_-]+$/;
export interface RecoveryRequest{version:1;mode:'read-only-preview';profileId:string;stageName:string;logicalSha256:string;archiveSha256:string}
type Route={kind:'legacy';name:string}|{kind:'recovery';name:string;request:RecoveryRequest};
let route:Route={kind:'legacy',name:DB_NAME},locked=false,sidecars:Map<string,string>|null=null;
function validate(raw:unknown):RecoveryRequest{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Demande TEST invalide');
 const p=raw as RecoveryRequest;
 const fields=['version','mode','profileId','stageName','logicalSha256','archiveSha256'];
 if(Object.keys(p).length!==fields.length||fields.some(k=>!Object.prototype.hasOwnProperty.call(p,k))||p.version!==1||p.mode!=='read-only-preview'||typeof p.profileId!=='string'||!PROFILE.test(p.profileId)||typeof p.stageName!=='string'||!STAGE.test(p.stageName)||typeof p.logicalSha256!=='string'||!SHA.test(p.logicalSha256)||typeof p.archiveSha256!=='string'||!SHA.test(p.archiveSha256))throw Error('Demande TEST non conforme');
 return p;
}
export async function configureColdPreview(raw:string|null,qualify:()=>Promise<boolean>){
 if(locked)throw Error('Route déjà ouverte : redémarrage froid requis');
 if(raw===null){route={kind:'legacy',name:DB_NAME};return}
 if(!(await qualify()))throw Error('APK TEST uniquement');
 const p=validate(JSON.parse(raw));route={kind:'recovery',name:p.stageName,request:p};
}
export function lockProfileRoute():Route{locked=true;return route}
export function isRecoveryPreview(){return route.kind==='recovery'}
export function previewRequest():RecoveryRequest|null{return route.kind==='recovery'?route.request:null}
export function assertProfileWritable(){if(isRecoveryPreview())throw Error('Profil de récupération TEST en lecture seule : écriture refusée')}
export function installReadOnlySidecars(rows:unknown){
 if(!isRecoveryPreview()||sidecars!==null||!Array.isArray(rows))throw Error('Préférences staging non initialisables');
 const map=new Map<string,string>();
 for(const value of rows){
  if(!value||typeof value.key!=='string'||typeof value.value!=='string'||(value.key!==FIRED&&!value.key.startsWith(GPS))||map.has(value.key))throw Error('Préférences staging non conformes');
  map.set(value.key,value.value);
 }
 sidecars=map;
}
export function profileStorage():Storage{
 if(!isRecoveryPreview())return localStorage;
 if(sidecars===null)throw Error('Préférences staging non initialisées');
 const m=sidecars,deny=()=>{throw Error('Préférences récupération en lecture seule')};
 return {get length(){return m.size},key:(i:number)=>[...m.keys()][i]??null,getItem:(k:string)=>m.get(k)??null,setItem:deny,removeItem:deny,clear:deny};
}
export async function requestPreviewNextColdStart(p:RecoveryRequest,qualify:()=>Promise<boolean>){
 assertProfileWritable();if(!(await qualify()))throw Error('APK TEST uniquement');
 // Does not change current route; existing App keeps source until explicit reload.
 if(localStorage.getItem(PREVIEW_BOOT_KEY)!==null)throw Error('Demande de récupération déjà présente');
 const request=validate(p);localStorage.setItem(PREVIEW_BOOT_KEY,JSON.stringify(request));
 if(localStorage.getItem(PREVIEW_BOOT_KEY)!==JSON.stringify(request))throw Error('Demande de route non confirmée');
}
export function returnToLegacyNextColdStart(){
 if(!isRecoveryPreview())throw Error('Aucun profil de récupération actif');
 localStorage.removeItem(PREVIEW_BOOT_KEY);
 if(localStorage.getItem(PREVIEW_BOOT_KEY)!==null)throw Error('Retour non confirmé');
 // Current route remains locked; stage stays strictly read-only until process reload.
}

export async function discardInvalidPreviewRequest(qualify:()=>Promise<boolean>){
 if(!(await qualify()))throw Error('APK TEST uniquement');
 localStorage.removeItem(PREVIEW_BOOT_KEY);
 if(localStorage.getItem(PREVIEW_BOOT_KEY)!==null)throw Error('Demande non supprimée');
}
