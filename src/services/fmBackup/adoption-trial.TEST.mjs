// C15 test-only candidate catalogue. Source and readonly recovery stage are never written.
// Port uses native SQLite, atomic CAS for durable transitions; never auto-adopt after crash.
const NAME=/^fm_am_recovery_[0-9a-f]{32}$/, SHA=/^[a-f0-9]{64}$/;
const fail=m=>{throw Error(m)};
const must=(v,m)=>{if(!v)fail(m)};
const hash=x=>typeof x==='string'&&SHA.test(x);
const stage=x=>typeof x==='string'&&NAME.test(x);
export const CREATE_CATALOGUE="CREATE TABLE IF NOT EXISTS fm_am_trial (slot INTEGER PRIMARY KEY CHECK(slot=1),state TEXT NOT NULL CHECK(state IN ('preparing','prepared','active','editing','parked')),generation INTEGER NOT NULL,origin TEXT NOT NULL,candidate TEXT,logical TEXT NOT NULL,next_logical TEXT)";
const SELECT='SELECT state,generation,origin,candidate,logical,next_logical FROM fm_am_trial WHERE slot=1';
export async function readTrial(port){
 const rows=await port.query(SELECT);
 if(!Array.isArray(rows)||rows.length>1)fail('Catalogue ambigu');
 if(!rows.length)return null;
 const r=rows[0];
 must(['preparing','prepared','active','editing','parked'].includes(r.state)&&Number.isSafeInteger(r.generation)&&r.generation>=1&&stage(r.origin)&&hash(r.logical),'Catalogue corrompu');
 must((r.state==='preparing'&&r.candidate===null)||(stage(r.candidate)&&r.candidate!==r.origin),'Destination catalogue invalide');
 must(r.state==='editing'?hash(r.next_logical):r.next_logical===null,'Journal invalide');
 return r;
}
async function cas(port,row,set,args=[]){
 const n=await port.run('UPDATE fm_am_trial SET '+set+',generation=generation+1 WHERE slot=1 AND state=? AND generation=?', [...args,row.state,row.generation]);
 must(n===1,'Transition perdue ou concurrente');return readTrial(port);
}
function consent(v){must(v===true,'Confirmation explicite requise')}
function match(row,state,generation){must(row&&row.state===state&&row.generation===generation,'État ou génération périmés')}
export async function claimPreparation(port,origin,logical,yes){
 consent(yes);must(stage(origin)&&hash(logical),'Origine/empreinte non conforme');
 must(await port.run("INSERT OR IGNORE INTO fm_am_trial(slot,state,generation,origin,candidate,logical,next_logical) VALUES(1,'preparing',1,?,NULL,?,NULL)",[origin,logical])===1,'Essai déjà existant, conserver sa copie');
 return readTrial(port);
}
export async function registerCandidate(port,gen,name){
 const r=await readTrial(port);match(r,'preparing',gen);must(r.candidate===null&&stage(name)&&name!==r.origin,'Nom candidat ou réservation invalide');
 return cas(port,r,'candidate=?',[name]);
}
export async function completePreparation(port,gen,observed){
 const r=await readTrial(port);match(r,'preparing',gen);must(stage(r.candidate)&&observed===r.logical,'Copie indépendante non identique');
 return cas(port,r,"state='prepared'");
}
export async function activateTrial(port,gen,observed,yes){
 consent(yes);const r=await readTrial(port);match(r,'prepared',gen);must(observed===r.logical,'Empreinte candidat différente');
 return cas(port,r,"state='active'");
}
// Persist intended new digest *before* mutating candidate; concurrent park/edit cannot win.
// Recovery after crash accepts exactly old or intended next bytes, never a third state.
export async function beginEdit(port,gen,observed,next,yes){
 consent(yes);const r=await readTrial(port);match(r,'active',gen);must(observed===r.logical&&hash(next)&&next!==observed,'Edition invalidée');
 return cas(port,r,"state='editing',next_logical=?",[next]);
}
export async function finishEdit(port,gen,observed){
 const r=await readTrial(port);match(r,'editing',gen);must(observed===r.logical||observed===r.next_logical,'Edition non reconnaissable : conserver et bloquer');
 return cas(port,r,"state='active',logical=?,next_logical=NULL",[observed]);
}
export async function parkTrial(port,gen,observed,yes){
 consent(yes);const r=await readTrial(port);match(r,'active',gen);must(observed===r.logical,'Copie modifiée : retour non confirmé');
 return cas(port,r,"state='parked'");
}
export async function reopenParked(port,gen,observed,yes){
 consent(yes);const r=await readTrial(port);match(r,'parked',gen);must(observed===r.logical,'Copie garée non vérifiée');
 return cas(port,r,"state='active'");
}
