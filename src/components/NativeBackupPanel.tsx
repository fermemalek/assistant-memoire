import React,{useRef,useState} from 'react';
import {exportAndroid,pickAndroid,previewAndroid,testRestoreAndroid,prepareReadOnlyAndroid,qualifyPreviewSandbox} from '../services/fmBackup/nativeBackupPort';
import {discardInvalidPreviewRequest} from '../services/profileRouter.TEST';
import {ParkedTrialControls} from './AdoptionTrial.TEST';
import type {Preview} from '../services/fmBackup/am-native-backup.mjs';
export function NativeBackupPanel(){
 const pw=useRef<HTMLInputElement>(null),confirm=useRef<HTMLInputElement>(null),consent=useRef<HTMLInputElement>(null),lock=useRef(false);
 const archive=useRef<string|null>(null),[preview,setPreview]=useState<Preview|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[picked,setPicked]=useState(false),[readyForColdPreview,setReadyForColdPreview]=useState(false);
 async function act(mode:'export'|'pick'|'preview'|'restore'|'route'){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice('');
  const password=pw.current?.value??'',confirmation=confirm.current?.value??'',ok=consent.current?.checked===true;
  if(pw.current)pw.current.value='';if(confirm.current)confirm.current.value='';if(consent.current)consent.current.checked=false;
  try{
   if(mode==='export'){setPreview(null);setPicked(false);archive.current=null;const r=await exportAndroid(password,confirmation,ok);setNotice(r==='saved'?'Fichier chiffré enregistré et relu.':'Export annulé.');}
   else if(mode==='pick'){setPreview(null);setPicked(false);archive.current=null;const r=await pickAndroid();archive.current=r;setPicked(r!==null);setNotice(r===null?'Sélection annulée.':'Archive locale sélectionnée.');}
   else if(mode==='preview'){setPreview(null);if(archive.current===null)throw Error('Sélectionnez un fichier.');setPreview(await previewAndroid(archive.current,password,ok));setNotice('Archive authentifiée en lecture seule.');}
   else if(mode==='route'){if(!preview||archive.current===null)throw Error('Aperçu requis.');await prepareReadOnlyAndroid(archive.current,password,preview,ok);setPreview(null);archive.current=null;setPicked(false);setReadyForColdPreview(true);setNotice('Copie indépendante préparée. La source reste active. Confirmez une relance en lecture seule.');}
   else {if(!preview||archive.current===null)throw Error('Aperçu requis.');await testRestoreAndroid(archive.current,password,preview,ok);setPreview(null);archive.current=null;setPicked(false);setNotice('TEST : base SQLite indépendante créée, fermée, rouverte, vérifiée puis supprimée. Aucune adoption ni alarme.');}
  }catch(e){setNotice('REFUS : '+(e instanceof Error?e.message:'Opération invalide.'));if(mode==='restore'||mode==='route')setPreview(null);}
  finally{lock.current=false;setBusy(false);}
 }
 return <section id="am-native-backup" aria-label="Sauvegarde locale SQLite Android TEST" className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
  <h3 className="font-bold">Sauvegarde SQLite TEST Android</h3>
  <p>Quatre tables SQLite, cibles GPS et historique Web. Audio intégré uniquement : audio absent ou externe refusé. Limite 4 Mio du fichier chiffré. Pas de synchronisation, identifiants, clé de récupération, permissions ou alarmes OS.</p>
  <p>Recette isolée seulement. La restauration vérifie une copie indépendante puis la supprime, jamais la base active. Aucun déclenchement d'alarme.</p>
  <fieldset disabled={busy} className="space-y-2">
   <label className="block">Phrase de passe<input id="am-backup-password" ref={pw} type="password" autoComplete="new-password" maxLength={256}/></label>
   <label className="block">Confirmation export<input id="am-backup-confirm" ref={confirm} type="password" autoComplete="new-password" maxLength={256}/></label>
   <label className="flex gap-2"><input id="am-backup-consent" ref={consent} type="checkbox"/>Je confirme l'opération locale explicite.</label>
   <button id="am-backup-export" onClick={()=>void act('export')} type="button">Exporter chiffré via Android</button>
   <button id="am-backup-open" onClick={()=>void act('pick')} type="button">Choisir un fichier chiffré local</button>
   <button id="am-backup-preview" disabled={!picked} onClick={()=>void act('preview')} type="button">Prévisualiser sans restaurer</button>
   {preview&&<div id="am-backup-counts" aria-label="Aperçu SQLite vérifié"><dl>{Object.entries(preview.counts).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl><button id="am-backup-restore" type="button" onClick={()=>void act('restore')}>Tester une restauration indépendante</button><button id="am-backup-route-preview" type="button" onClick={()=>void act('route')}>Préparer un profil de récupération TEST en lecture seule</button></div>}
  </fieldset>
  {readyForColdPreview&&<div><button id="am-backup-route-reload" type="button" onClick={()=>window.location.reload()}>Relancer dans la copie TEST en lecture seule</button><button type="button" onClick={()=>{void discardInvalidPreviewRequest(qualifyPreviewSandbox).then(()=>{setReadyForColdPreview(false);setNotice("Demande annulée. Copie indépendante conservée.");}).catch(()=>setNotice("Annulation non confirmée."));}}>Annuler la demande de relance</button></div>}
  <ParkedTrialControls/>
  <p id="am-backup-status" role="status">{notice}</p>
 </section>;
}
