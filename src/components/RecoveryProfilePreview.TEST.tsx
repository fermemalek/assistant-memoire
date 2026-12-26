import React,{useEffect,useState} from 'react';
import {dbService} from '../db/storage';
import {nativeSnapshot} from '../services/fmBackup/am-native-backup.mjs';
import {returnToLegacyNextColdStart,previewRequest} from '../services/profileRouter.TEST';
import {AdoptionTrialReaderControls} from './AdoptionTrial.TEST';
import type {Tache,Remarque,FileAudio} from '../types/models';
interface Data{taches:Tache[];remarques:Remarque[];audio:FileAudio[];counts:Record<string,number>}
export function RecoveryProfilePreview(){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  let alive=true;
  void (async()=>{try{
    const snap=await nativeSnapshot(dbService.nativeBackupSource()) as Record<string,unknown[]>;
    const [taches,remarques,audio]=await Promise.all([dbService.getTaches(),dbService.getRemarques(),dbService.getFileAudio()]);
    if(alive)setData({taches,remarques,audio,counts:Object.fromEntries(Object.entries(snap).map(([k,v])=>[k,v.length]))});
   }catch(e){if(alive)setError(e instanceof Error?e.message:'Lecture refusée')}})();
  return()=>{alive=false};
 },[]);
 const goBack=()=>{try{returnToLegacyNextColdStart();window.location.reload()}catch(e){setError(e instanceof Error?e.message:'Retour refusé')}};
 return <main id="am-recovery-readonly" className="min-h-screen bg-stone-100 p-4 space-y-4 text-slate-900">
  <h1 className="font-bold text-xl">Profil de récupération TEST, lecture seule</h1>
  <p>Copie indépendante {previewRequest()?.profileId}. Aucun rappel nouveau, aucune synchronisation, aucun enregistrement ni modification. Les alarmes déjà programmées du profil source ne sont pas déplacées.</p>
  {error&&<p role="alert">REFUS : {error}</p>}
  {!data&&!error&&<p>Relecture de la copie…</p>}
  {data&&<><dl className="grid grid-cols-2 gap-2 rounded-xl bg-white p-3">{Object.entries(data.counts).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
   <section><h2 className="font-bold">Tâches et rappels</h2>{data.taches.map(t=><p key={t.id}>{t.titre} · {t.date} {t.heure} · {t.statut}</p>)}</section>
   <section><h2 className="font-bold">Remarques</h2>{data.remarques.map(n=><p key={n.id}>{n.texte}</p>)}</section>
   <section><h2 className="font-bold">Audio intégrés (lecture non activée)</h2>{data.audio.map(a=><p key={a.id}>{a.chemin_fichier} · {a.donnees_base64?.length??0} caractères Base64</p>)}</section>
  </>}
  {data&&<AdoptionTrialReaderControls/>}
  <button id="am-recovery-return" type="button" onClick={goBack} className="rounded-xl bg-slate-800 px-4 py-3 text-white">Revenir au profil source par relance</button>
 </main>
}
