import React,{useEffect,useRef,useState} from 'react';
import {prepareTrialFromReader,activatePreparedTrial,readTrialStatus,resumeParkedTrial,editTrialNote,parkActiveTrial,trialBoot} from '../services/fmBackup/nativeAdoptionTrial.TEST';
import type {TrialRow} from '../services/fmBackup/adoption-trial.TEST.mjs';
type View=NonNullable<Awaited<ReturnType<typeof trialBoot>>>;
function useTrialStatus(){const [row,setRow]=useState<TrialRow|null>(null),[error,setError]=useState('');useEffect(()=>{let alive=true;void readTrialStatus().then(r=>{if(alive)setRow(r)}).catch(()=>{if(alive)setError('Etat du catalogue TEST non confirmé')});return()=>{alive=false}},[]);return {row,setRow,error,setError}}
export function AdoptionTrialReaderControls(){
 const {row,setRow,error,setError}=useTrialStatus(),[busy,setBusy]=useState(false);
 const pw=useRef<HTMLInputElement>(null),confirm=useRef<HTMLInputElement>(null),yes=useRef<HTMLInputElement>(null);
 async function run(activate=false){
  if(busy)return;setBusy(true);setError('');const consent=yes.current?.checked===true,p=passwordValue(pw),c=passwordValue(confirm);if(yes.current)yes.current.checked=false;
  try{if(activate){if(!row)throw Error('Candidat absent');await activatePreparedTrial(row.generation,consent);window.location.reload()}else setRow(await prepareTrialFromReader(p,c,consent))}catch(e){setError(e instanceof Error?e.message:'Essai refusé')}finally{setBusy(false)}
 }
 return <section id="am-adoption-trial-prepare" className="rounded bg-white p-3 space-y-2">
  <h2>Essai d’adoption TEST (copie de travail indépendante)</h2>
  <p>Conserve la source et ce lecteur en lecture seule. Seule une note du candidat pourra être modifiée. Aucune alarme, synchronisation, capture GPS ou adoption de production.</p>
  <fieldset disabled={busy}>
    {!row&&<><label>Phrase de passe<input id="am-trial-pw" type="password" ref={pw}/></label><label>Confirmation<input id="am-trial-confirm" type="password" ref={confirm}/></label></>}
    <label><input id="am-trial-consent" type="checkbox" ref={yes}/>Je confirme uniquement cet essai local.</label>
    {!row&&<button id="am-trial-prepare" type="button" onClick={()=>void run()}>Créer une copie de travail séparée</button>}
    {row?.state==='prepared'&&<button id="am-trial-activate" type="button" onClick={()=>void run(true)}>Ouvrir cette copie par relance TEST</button>}
  </fieldset>
  {row&&<p id="am-trial-state">Etat : {row.state}; génération {row.generation}.</p>}
  {row?.state==='preparing'&&<p>Préparation incomplète : aucun choix automatique ni effacement.</p>}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
function passwordValue(r:React.RefObject<HTMLInputElement>){const value=r.current?.value??'';if(r.current)r.current.value='';return value}
export function ParkedTrialControls(){
 const {row,error,setError}=useTrialStatus(),[busy,setBusy]=useState(false),yes=useRef<HTMLInputElement>(null);
 if(row?.state!=='parked')return null;
 return <section id="am-trial-parked">
  <p>Une copie de travail TEST garée contient ses propres éditions. Rien n’a été fusionné.</p>
  <label><input type="checkbox" ref={yes}/>Je confirme la reprise de cette copie séparée.</label>
  <button id="am-trial-resume" disabled={busy} type="button" onClick={()=>{if(busy)return;setBusy(true);void resumeParkedTrial(row.generation,yes.current?.checked===true).then(()=>window.location.reload()).catch(e=>setError(String(e))).finally(()=>setBusy(false))}}>Reprendre la copie TEST</button>
  {error&&<p role="alert">{error}</p>}
 </section>
}
export function ActiveAdoptionTrial({initial}:{initial:View}){
 const [view,setView]=useState(initial),[busy,setBusy]=useState(false),[error,setError]=useState(''),[id,setId]=useState(initial.data.remarques[0]?.id??''),[text,setText]=useState(initial.data.remarques[0]?.texte??'');
 const yes=useRef<HTMLInputElement>(null);
 async function act(park:boolean){if(busy)return;setBusy(true);setError('');const ok=yes.current?.checked===true;if(yes.current)yes.current.checked=false;
  try{if(park){await parkActiveTrial(view.row.generation,ok);window.location.reload()}else setView(await editTrialNote(view.row.generation,id,text,ok))}catch(e){setError(e instanceof Error?e.message:'Opération non confirmée')}finally{setBusy(false)}
 }
 return <main id="am-trial-active" className="min-h-screen p-4 space-y-4">
  <h1>Copie de travail TEST, isolée</h1><p>Éditions de note uniquement. Source et archive non modifiées. Aucune alarme, synchronisation, capture ou fusion.</p>
  <p id="am-trial-generation">{view.row.generation}</p><dl>{Object.entries(view.data).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{v.length}</dd></React.Fragment>)}</dl>
  <h2>Tâches conservées</h2>{view.data.taches.map(t=><p key={t.id}>{t.titre} · {t.statut}</p>)}
  <h2>Audio conservés</h2>{view.data.file_audio.map(a=><p key={a.id}>{a.chemin_fichier}</p>)}
  <fieldset disabled={busy}>
   <label>Note existante<select id="am-trial-note" value={id} onChange={e=>{setId(e.target.value);setText(view.data.remarques.find(n=>n.id===e.target.value)?.texte??'')}}>{view.data.remarques.map(n=><option key={n.id} value={n.id}>{n.id}</option>)}</select></label>
   <textarea id="am-trial-note-text" value={text} onChange={e=>setText(e.target.value)}/>
   <label><input id="am-trial-edit-consent" type="checkbox" ref={yes}/>Je confirme l’opération dans cette copie TEST uniquement.</label>
   <button id="am-trial-edit" disabled={!id} type="button" onClick={()=>void act(false)}>Enregistrer dans la copie</button>
   <button id="am-trial-park" type="button" onClick={()=>void act(true)}>Retour au profil source, conserver cette copie</button>
  </fieldset>
  {error&&<p role="alert">{error}</p>}
 </main>
}
