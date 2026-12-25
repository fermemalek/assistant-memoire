/** Portable backup envelope; integrity only, not authentication or encryption. */
export const FORMAT = 'FM_BACKUP_V1';
export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
const APP_IDS = new Set(['AG','OV','AM','VA','CO']);
const FORBIDDEN = new Set(['__proto__','prototype','constructor']);
const encoder = new TextEncoder();
const fail = (msg) => { throw new TypeError(`FM_BACKUP: ${msg}`); };
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
function objectKeys(o, name) {
  if (o === null || typeof o !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(o))) fail(`${name}: objet JSON attendu`);
  const ks = Reflect.ownKeys(o);
  for (const k of ks) {
    if (typeof k !== 'string' || FORBIDDEN.has(k)) fail(`${name}: clé interdite`);
    const d = Object.getOwnPropertyDescriptor(o,k);
    if (!d?.enumerable || !own(d,'value')) fail(`${name}: propriété non JSON`);
  }
  return ks;
}
function exact(o, expected, name) {
  const ks = objectKeys(o,name);
  if (ks.length !== expected.length || expected.some(k=>!own(o,k))) fail(`${name}: clés inexactes`);
  return ks;
}
function arrayKeys(a, name) {
  if (!Array.isArray(a) || Object.getPrototypeOf(a) !== Array.prototype) fail(`${name}: liste JSON attendue`);
  const ks = Reflect.ownKeys(a);
  if (ks.length !== a.length + 1) fail(`${name}: liste creuse ou propriété supplémentaire`);
  for (let i=0;i<a.length;i++) {
    const d=Object.getOwnPropertyDescriptor(a,String(i));
    if(!d?.enumerable || !own(d,'value')) fail(`${name}: entrée non JSON`);
  }
}
function strictJson(v, stack = new Set(), depth = 0) {
  if(depth > 128) fail('profondeur JSON excessive');
  if(v === null || typeof v === 'boolean' || typeof v === 'string') return;
  if(typeof v === 'number') { if(!Number.isFinite(v) || Object.is(v,-0) || (Number.isInteger(v) && !Number.isSafeInteger(v))) fail('nombre JSON non représentable sans perte'); return; }
  if(typeof v !== 'object') fail('valeur non JSON');
  if(stack.has(v)) fail('cycle JSON');
  stack.add(v);
  if(Array.isArray(v)) { arrayKeys(v,'données'); for(let i=0;i<v.length;i++) strictJson(v[i],stack,depth+1); }
  else for(const k of objectKeys(v,'données')) strictJson(v[k],stack,depth+1);
  stack.delete(v);
}
function validateRequired(list) {
  arrayKeys(list,'requiredSections');
  if(!list.length || list.some(k=> typeof k!=='string'||!k.trim()||FORBIDDEN.has(k)) || new Set(list).size!==list.length) fail('requiredSections invalide');
}
function validateApp(appId) { if(!APP_IDS.has(appId)) fail('appId inconnu'); }
function validateVersion(v) { if(typeof v!=='string'||!v.trim()) fail('schemaVersion invalide'); }
function validateDate(v) {
  if(typeof v !== 'string') fail('createdAt doit être ISO explicite');
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(v);
  if(!m || !Number.isFinite(Date.parse(v))) fail('createdAt doit être ISO explicite');
  const [,y,mo,d,h,mi,s,oh,om]=m;
  const year=+y,month=+mo,day=+d;
  const leap=year%4===0&&(year%100!==0||year%400===0);
  if(month<1||month>12||day<1||day>[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1]||+h>23||+mi>59||+s>59||(+oh>23)||(+om>59)) fail('createdAt invalide');
}
function validatePayload(payload, requiredSections) {
  exact(payload,['appId','schemaVersion','createdAt','sections'],'payload');
  validateApp(payload.appId); validateVersion(payload.schemaVersion); validateDate(payload.createdAt);
  const keys = objectKeys(payload.sections,'sections');
  if(!keys.length || keys.some(k=>!k.trim())) fail('sections invalides');
  if(requiredSections !== undefined) { validateRequired(requiredSections); exact(payload.sections,requiredSections,'sections'); }
  for(const k of keys) arrayKeys(payload.sections[k],`section ${k}`);
  strictJson(payload);
  return keys;
}
function byteLimit(n) {
  if(!Number.isSafeInteger(n)||n<1) fail('maxBytes invalide');
  return n;
}
function payloadBytes(s, max) {
  if(typeof s!=='string'||s.length>max) fail('payload: limite octets dépassée ou type invalide');
  if(typeof s.isWellFormed==='function' ? !s.isWellFormed() : /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)) fail('payload: UTF-16 mal formé');
  const b=encoder.encode(s);
  if(b.length>max) fail('payload: limite octets dépassée');
  return b;
}
async function sha(b) {
  if(!globalThis.crypto?.subtle) fail('Web Crypto indisponible (contexte HTTPS ou Node 20+)');
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', b)),x=>x.toString(16).padStart(2,'0')).join('');
}
// JSON.parse ignores duplicate keys; reject ambiguity independently before accepting.
function rejectDuplicateKeys(s) {
  let i=0;
  const ws=()=>{while(i<s.length && /[\x20\t\r\n]/.test(s[i]))i++;};
  const str=()=> { const start=i++; while(i<s.length){if(s[i]==='\\'){i+=2;continue;}if(s[i++]==='"')return JSON.parse(s.slice(start,i));} fail('chaîne JSON tronquée'); };
  function value(depth) {
    if(depth>128)fail('profondeur JSON excessive'); ws();
    if(s[i]==='{') { i++; ws(); const seen=new Set(); if(s[i]==='}'){i++;return;} while(true){ws(); const k=str(); if(seen.has(k))fail('clé JSON dupliquée'); seen.add(k); ws(); i++; value(depth+1); ws(); if(s[i++]==='}')return;} }
    if(s[i]==='[') {i++;ws();if(s[i]===']'){i++;return;}while(true){value(depth+1);ws();if(s[i++]===']')return;}}
    if(s[i]==='"'){str();return;}
    while(i<s.length && !/[\x20\t\r\n,}\]]/.test(s[i])) i++;
  }
  value(0);
}
// Use at the file boundary instead of JSON.parse: JSON.parse loses duplicate-key evidence.
export function parseBackupJson(source,{maxEnvelopeBytes=2*DEFAULT_MAX_BYTES+1024*1024}={}) {
  payloadBytes(source,byteLimit(maxEnvelopeBytes));
  let parsed;
  try { parsed=JSON.parse(source); } catch { fail('enveloppe JSON invalide'); }
  rejectDuplicateKeys(source);
  exact(parsed,['format','payloadJson','manifest'],'container');
  return parsed;
}
export async function createBackup(payload, {requiredSections,maxBytes=DEFAULT_MAX_BYTES}={}) {
  const keys=validatePayload(payload,requiredSections);
  const payloadJson=JSON.stringify(payload);
  const bytes=payloadBytes(payloadJson,byteLimit(maxBytes));
  const counts=Object.fromEntries(keys.map(k=>[k,payload.sections[k].length]));
  return {format:FORMAT,payloadJson,manifest:{sha256:await sha(bytes),byteLength:bytes.length,counts}};
}
export async function verifyBackup(container, {expectedAppId,expectedSchemaVersion,requiredSections,maxBytes=DEFAULT_MAX_BYTES}={}) {
  validateApp(expectedAppId); validateVersion(expectedSchemaVersion); validateRequired(requiredSections);
  exact(container,['format','payloadJson','manifest'],'container');
  if(container.format!==FORMAT) fail('format incorrect');
  exact(container.manifest,['sha256','byteLength','counts'],'manifest');
  const {sha256,byteLength,counts}=container.manifest;
  const countKeys=exact(counts,requiredSections,'compteurs');
  const countSnapshot=Object.fromEntries(countKeys.map(k=>[k,counts[k]]));
  if(typeof sha256!=='string'||!/^[0-9a-f]{64}$/.test(sha256)) fail('SHA-256 invalide');
  if(!Number.isSafeInteger(byteLength)||byteLength<1)fail('longueur manifest invalide');
  const max=byteLimit(maxBytes);
  if(byteLength>max) fail('manifest: limite octets dépassée');
  const source=container.payloadJson;
  const bytes=payloadBytes(source,max);
  if(bytes.length!==byteLength) fail('longueur UTF-8 incohérente');
  if(await sha(bytes)!==sha256)fail('SHA-256 incohérent');
  let payload;
  try { payload=JSON.parse(source); } catch { fail('payload JSON invalide'); }
  rejectDuplicateKeys(source);
  const keys=validatePayload(payload,requiredSections);
  if(payload.appId!==expectedAppId)fail('archive autre application');
  if(payload.schemaVersion!==expectedSchemaVersion)fail('version métier incompatible');
  for(const k of keys)if(!Number.isSafeInteger(countSnapshot[k])||Object.is(countSnapshot[k],-0)||countSnapshot[k]!==payload.sections[k].length)fail(`compteur incohérent: ${k}`);
  return payload;
}
