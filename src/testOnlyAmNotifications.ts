// Isolated Android TEST branch only. Calls real planner + DB, not a fake notification.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { dbService } from './db/storage';
import { syncAlarms } from './services/notificationService';
import { getJourSemaineFromIso, toIsoDate } from './utils/dates';
import type { Tache } from './types/models';
const documents=registerPlugin<{qualification():Promise<{status:string}>}>('FmBackupDocuments');
const A='FM-AM-NOTIF-C12-A', B='FM-AM-NOTIF-C12-B';
const titleA='FM-AM-NOTIF-A',titleB='FM-AM-NOTIF-B';
type Action='plan'|'cancelA'|'cleanup';
declare global {interface Window {__fmAmNotificationTest?:(action:Action)=>Promise<string>}}
function assertFixture(t:Tache|undefined,id:string,title:string){
 if(!t||t.id!==id||t.titre!==title||t.frequence!=='ponctuel')throw Error('Fixture attendue absente ou différente');
}
export function installAmNotificationTest(){
 if(!Capacitor.isNativePlatform()||Capacitor.getPlatform()!=='android')return;
 let busy=false;
 window.__fmAmNotificationTest=async(action)=>{
  if(busy)return 'fail: opération déjà en cours';
  busy=true;
  let stage='qualification';
  try{
   if(!Capacitor.isPluginAvailable('FmBackupDocuments')||(await documents.qualification()).status!=='test-sandbox')throw Error('APK TEST uniquement');
   stage='SQLite';
   if(await dbService.init()!=='sqlite')throw Error('SQLite natif obligatoire');
   const all=await dbService.getTaches();
   if(all.some(t=>t.id!==A&&t.id!==B&&t.statut!=='fait'))throw Error('Autres tâches actives : test refusé');
   const a=all.find(t=>t.id===A),b=all.find(t=>t.id===B);
   if(action==='plan'){
    if(a||b)throw Error('Fixtures préexistantes : test refusé');
    // Actual planner is minute-resolution. Give ample lead time for recreation.
    const due=new Date(Math.ceil((Date.now()+65000)/60000)*60000);
    const date=toIsoDate(due);
    const heure=String(due.getHours()).padStart(2,'0')+':'+String(due.getMinutes()).padStart(2,'0');
    const make=(id:string,titre:string):Tache=>({id,titre,jour_semaine:getJourSemaineFromIso(date),date,heure,lieu_wilaya:'Djelfa',lieu_personnalise:'',activite:'Tache',statut:'a_faire',montant_dzd:null,frequence:'ponctuel',date_debut:date,validations_dates:[]});
    stage='création des deux tâches fictives';
    await dbService.addTache(make(A,titleA));await dbService.addTache(make(B,titleB));
    stage='planification réelle A/B';
    const result=await syncAlarms(await dbService.getTaches(),false);
    if(!result.supported||!result.notificationsGranted||!result.exactAlarmGranted||result.scheduled!==2)throw Error('Planification A/B: '+JSON.stringify(result));
   }else if(action==='cancelA'){
    assertFixture(a,A,titleA);assertFixture(b,B,titleB);
    if(a!.statut!=='a_faire'||b!.statut!=='a_faire')throw Error('État fixtures différent');
    stage='validation de A en SQLite';
    await dbService.updateTacheStatut(A,'fait');
    stage='replanification réelle B seulement';
    const result=await syncAlarms(await dbService.getTaches(),false);
    if(!result.supported||!result.notificationsGranted||!result.exactAlarmGranted||result.scheduled!==1)throw Error('Plan B: '+JSON.stringify(result));
   }else if(action==='cleanup'){
    assertFixture(a,A,titleA);assertFixture(b,B,titleB);
    if(a!.statut!=='fait'||b!.statut!=='a_faire')throw Error('État fixtures différent');
    stage='nettoyage de ces deux fixtures seulement';
    const canon=(rows:{id:string}[])=>JSON.stringify([...rows].sort((x,y)=>x.id.localeCompare(y.id)));
    const kept=canon(all.filter(t=>t.id!==A&&t.id!==B));
    const notes=canon(await dbService.getRemarques()), audio=canon(await dbService.getFileAudio());
    await dbService.deleteTaches([A,B]);
    const remaining=await dbService.getTaches();
    if(remaining.some(t=>t.id===A||t.id===B)||canon(remaining)!==kept||canon(await dbService.getRemarques())!==notes||canon(await dbService.getFileAudio())!==audio)throw Error('Nettoyage non confirmé ou autre donnée modifiée');
    stage='annulations restantes';
    const result=await syncAlarms(remaining,false);
    if(result.scheduled!==0)throw Error('Alarmes restantes inattendues');
   }else throw Error('Action inconnue');
   return 'ok';
  }catch(e){return 'fail: '+stage+': '+(e instanceof Error?e.message:String(e)).slice(0,400);}
  finally{busy=false;}
 };
}
