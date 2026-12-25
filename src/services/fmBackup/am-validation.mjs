import {validConfirmation,sameGeoDestination} from '../taskGeoTarget';
export const SECTIONS=['taches','lieux','remarques','file_audio','gps_targets','web_fired_alarms'];
const MAX=12*1024*1024; const MAXROWS=20000;
// const cryptOptions={expectedAppId:APP,expectedSchemaVersion:VERSION,requiredSections:SECTIONS,maxPlaintextBytes:16*1024*1024,maxBytes:MAX};
const fail=m=>{throw new Error(m)};
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const needed=(v,required,optional=[])=>plain(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const nonempty=(x,n=5000)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
const str=(x,n=100000)=>typeof x==='string'&&x.length<=n;
const id=x=>nonempty(x,256)&&!['__proto__','prototype','constructor'].includes(x)&&!x.includes('|');
const finite=x=>typeof x==='number'&&Number.isFinite(x)&&!Object.is(x,-0);
const date=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const instant=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x)&&date(x.slice(0,10))&&Number.isFinite(Date.parse(x));
const opt=(v,p)=>v===undefined||v===null||p(v);
const one=(v,l)=>l.includes(v);
const b64=v=>typeof v==='string'&&v.length>0&&v.length%4===0&&v.length<=MAX&&/^[A-Za-z0-9+/]+={0,2}$/.test(v)&&(()=>{try{return btoa(atob(v))===v}catch{return false}})();
// IndexedDB app adds optional undefined fields at top level. Omit exactly optional undefined,
// preserve every defined value and reject non-JSON unexpected fields via validators/core.
function normalized(v){if(!plain(v))fail('Enregistrement AM non JSON');return Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined))}
export function canonicalRows(rows){return rows.map(normalized).sort((a,b)=>String(a.id??a.taskId??a.key).localeCompare(String(b.id??b.taskId??b.key)))}
export function canonical(s){const stable=v=>Array.isArray(v)?v.map(stable):plain(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;return JSON.stringify(stable(Object.fromEntries(SECTIONS.map(k=>[k,canonicalRows(s[k]??[])]))))}

function distinct(rows,key){const ids=new Set();for(const row of rows){if(ids.has(row[key]))fail('Doublon AM');ids.add(row[key])}return ids}
export function validateSections(s){
  if(!needed(s,SECTIONS)||SECTIONS.some(k=>!Array.isArray(s[k])||s[k].length>MAXROWS))fail('Sections AM non conformes.');
  for(const t of s.taches){
    if(!needed(t,['id','titre','jour_semaine','date','lieu_wilaya','lieu_personnalise','activite','statut'],['heure','montant_dzd','frequence','date_debut','date_fin','validations_dates'])
      ||!id(t.id)||!nonempty(t.titre)||!one(t.jour_semaine,['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'])||!date(t.date)||!nonempty(t.lieu_wilaya)||!str(t.lieu_personnalise,500)
      ||!one(t.activite,['Achat','Tache','Rendez-vous'])||!one(t.statut,['a_faire','fait','reporte'])
      ||!opt(t.heure,x=>typeof x==='string'&&/^(?:[01]?\d|2[0-3])\s*[h:]\s*[0-5]?\d?$/i.test(x))
      ||!opt(t.montant_dzd,finite)||!opt(t.frequence,x=>one(x,['ponctuel','quotidien']))||!opt(t.date_debut,date)||!opt(t.date_fin,date)
      ||!opt(t.validations_dates,x=>Array.isArray(x)&&x.every(date)&&new Set(x).size===x.length)
      ||(t.frequence==='quotidien'&&(!date(t.date_debut)||!date(t.date_fin)||t.date_debut>t.date_fin))) fail('Tâche AM invalide.');
  }
  const taskIds=distinct(s.taches,'id');
  for(const l of s.lieux)if(!needed(l,['id','code_wilaya','nom','type','latitude','longitude'],['wilaya_parent'])||!id(l.id)||!/^\d{2}$/.test(l.code_wilaya)||!nonempty(l.nom,500)||!one(l.type,['wilaya','commune'])||!finite(l.latitude)||Math.abs(l.latitude)>90||!finite(l.longitude)||Math.abs(l.longitude)>180||!opt(l.wilaya_parent,x=>nonempty(x,500)))fail('Lieu invalide.');
  distinct(s.lieux,'id');
  // Lieux statiques nécessaires au démarrage ; une archive volontairement vide ne suffit pas.
  if(!s.lieux.length||!s.lieux.some(l=>l.type==='wilaya'))fail('Référentiel lieux manquant.');
  for(const l of s.lieux.filter(l=>l.type==='commune'))if(!s.lieux.some(w=>w.type==='wilaya'&&w.nom===l.wilaya_parent&&w.code_wilaya===l.code_wilaya))fail('Commune sans wilaya.');
  for(const r of s.remarques)if(!needed(r,['id','texte','cree_le','modifie_le'])||!id(r.id)||!nonempty(r.texte,100000)||!instant(r.cree_le)||!instant(r.modifie_le)||r.modifie_le<r.cree_le)fail('Remarque invalide.');
  distinct(s.remarques,'id');
  for(const a of s.file_audio){
    if(!needed(a,['id','chemin_fichier','duree_ms','statut','cree_le'],['tache_id','donnees_base64','mime_type','transcription'])||!id(a.id)||!nonempty(a.chemin_fichier,2000)||!Number.isSafeInteger(a.duree_ms)||a.duree_ms<0||!one(a.statut,['en_attente','traite','erreur'])||!instant(a.cree_le)||!opt(a.tache_id,x=>id(x)&&taskIds.has(x))||!opt(a.transcription,x=>str(x,100000)))fail('Note audio invalide ou lien absent.');
    // Actual recorder stores Base64 data inline; file path alone cannot be recovered.
    if(!b64(a.donnees_base64)||!nonempty(a.mime_type,128)||!/^audio\/[a-z0-9.+-]+(?:\s*;[^\r\n]*)?$/i.test(a.mime_type))fail('Audio externe, absent ou invalide : sauvegarde complète refusée.');
  }
  distinct(s.file_audio,'id');
  distinct(s.gps_targets,'taskId');
  for(const r of s.gps_targets){const task=s.taches.find(t=>t.id===r.taskId);if(!needed(r,['taskId','target'])||!task||!needed(r.target,['name','wilaya','latitude','longitude','accuracyMeters','capturedAt','confirmedAt','source','version'])||!validConfirmation(r.target)||!sameGeoDestination(r.target,task))fail('Point GPS invalide ou orphelin.')}
  distinct(s.web_fired_alarms,'key');
  for(const r of s.web_fired_alarms){
    const pieces=typeof r.key==='string'?r.key.split('|'):[];
    // Historical fired keys may remain after task deletion; preserve rather than fabricate a FK.
    if(!needed(r,['key','firedAt'])||pieces.length!==3||!id(pieces[0])||!date(pieces[1])||!nonempty(pieces[2],32)||!Number.isSafeInteger(r.firedAt)||r.firedAt<=0||r.firedAt>Date.now())fail('Journal alarme Web invalide.');
  }
  return s;
}
