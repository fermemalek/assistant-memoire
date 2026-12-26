import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App';
import { installAmTestSeed } from './testOnlyAmSeed';
import { installAmNotificationTest } from './testOnlyAmNotifications';
import { installAmRoute003Probe } from './testOnlyAmRoute003';
import { PREVIEW_BOOT_KEY, configureColdPreview, isRecoveryPreview, discardInvalidPreviewRequest } from './services/profileRouter.TEST';
import { qualifyPreviewSandbox } from './services/fmBackup/nativeBackupPort';
import { dbService } from './db/storage';
import { RecoveryProfilePreview } from './components/RecoveryProfilePreview.TEST';
import {installAmC15Probe} from './testOnlyAmAdoptionC15';
import {trialBoot} from './services/fmBackup/nativeAdoptionTrial.TEST';
import {ActiveAdoptionTrial} from './components/AdoptionTrial.TEST';
import './index.css';

const root=ReactDOM.createRoot(document.getElementById('root')!);
async function boot(){
 try{
  installAmC15Probe();
  const trial=await trialBoot();
  if(trial){root.render(<ActiveAdoptionTrial initial={trial}/>);return;}
  // TEST routing before any SQLite seed hook, App effects, sync, GPS, voice or alarms.
  await configureColdPreview(localStorage.getItem(PREVIEW_BOOT_KEY),qualifyPreviewSandbox);
  if(isRecoveryPreview()){
   if(await dbService.init()!=='sqlite')throw Error('SQLite natif obligatoire');
   installAmRoute003Probe();
   root.render(<RecoveryProfilePreview/>);
   return;
  }
  if(!Capacitor.isNativePlatform()&&'serviceWorker' in navigator){
   window.addEventListener('load',()=>{void navigator.serviceWorker.register('./sw.js').catch(()=>{})});
  }
  if(Capacitor.isNativePlatform()){
   installAmTestSeed();installAmNotificationTest();installAmRoute003Probe();
   localStorage.setItem('assistant_memoire_exact_alarm_asked_v1','true');
   localStorage.setItem('assistant_memoire_battery_exemption_asked_v1','true');
  }
  root.render(<React.StrictMode><App/></React.StrictMode>);
 }catch(e){
  // Never fall back to the source automatically after staging or selector failure.
  root.render(<main className="p-5"><h1>Ouverture du profil TEST refusée</h1><p role="alert">{e instanceof Error?e.message:'Erreur'}</p>
   <button type="button" onClick={()=>{void discardInvalidPreviewRequest(qualifyPreviewSandbox).then(()=>window.location.reload()).catch(()=>{})}}>Retirer uniquement la demande TEST et relancer le profil source</button></main>);
 }
}
void boot();
