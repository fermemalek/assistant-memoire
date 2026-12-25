import {parseBackupJson,verifyBackup} from './backup-core.mjs';

/** Version indépendante de AM_ENCRYPTED_V1. Aucune migration implicite. */
export const FORMAT='FM_BACKUP_ENCRYPTED_V1', VERSION=1, ALGORITHM='AES-GCM-256', KDF='PBKDF2-HMAC-SHA256', ITERATIONS=600000;
export const MAX_PLAINTEXT_BYTES=16*1024*1024;
const SALT_BYTES=16, NONCE_BYTES=12, TAG_BYTES=16;
const APP_IDS=new Set(['AG','OV','AM','VA','CO']);
const FIELDS=['format','version','algorithm','kdf','iterations','appId','schemaVersion','salt','nonce','ciphertext'];
const enc=new TextEncoder();
function fail(msg){throw new Error('FM_ENCRYPTION: '+msg);}
function goodUnicode(s){return typeof s==='string'&&(typeof s.isWellFormed==='function'?s.isWellFormed():!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s));}
function asBytes(s,max,what){
 if(!goodUnicode(s)||s.length>max)fail(what+' invalide ou trop volumineux');
 const bytes=enc.encode(s);if(bytes.length>max)fail(what+' trop volumineux');return bytes;
}
function requireCrypto(){if(!globalThis.crypto?.subtle||typeof globalThis.crypto.getRandomValues!=='function')fail('Web Crypto indisponible; aucun repli en clair');}
function validatePassword(p){
 if(!goodUnicode(p)||p.length>256||[...p].length<12||!p.trim()||enc.encode(p).length>256)fail('mot de passe : 12 caractères minimum, 256 octets maximum');
}
function limit(value=MAX_PLAINTEXT_BYTES){if(!Number.isSafeInteger(value)||value<1||value>MAX_PLAINTEXT_BYTES)fail('limite invalide');return value;}
function validateOptions(o){
 if(!o||!APP_IDS.has(o.expectedAppId)||!goodUnicode(o.expectedSchemaVersion)||!o.expectedSchemaVersion.trim()||enc.encode(o.expectedSchemaVersion).length>128||!Array.isArray(o.requiredSections)||o.requiredSections.length===0)fail('attentes de validation requises');
 const max=limit(o.maxPlaintextBytes);const payloadLimit=o.maxBytes??max;
 if(!Number.isSafeInteger(payloadLimit)||payloadLimit<1||payloadLimit>max)fail('limite payload invalide');
 return {max,core:{expectedAppId:o.expectedAppId,expectedSchemaVersion:o.expectedSchemaVersion,requiredSections:[...o.requiredSections],maxBytes:payloadLimit}};
}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
function unb64(s,maxBytes,exactBytes){
 if(typeof s!=='string'||s.length<4||s.length%4!==0||s.length>4*Math.ceil(maxBytes/3)||!/^[A-Za-z0-9+/]*(?:={0,2})$/.test(s))fail('base64 invalide');
 let str;try{str=atob(s);}catch{fail('base64 invalide');}
 if(str.length>maxBytes||(exactBytes!==undefined&&str.length!==exactBytes))fail('taille base64 invalide');
 // Canonical padding: atob implementations may otherwise accept unused bits.
 const bytes=Uint8Array.from(str,c=>c.charCodeAt(0));if(b64(bytes)!==s)fail('base64 non canonique');return bytes;
}
function aad(h){return enc.encode(JSON.stringify([h.format,h.version,h.algorithm,h.kdf,h.iterations,h.appId,h.schemaVersion,h.salt,h.nonce]));}
function header(appId,schemaVersion,salt,nonce){return {format:FORMAT,version:VERSION,algorithm:ALGORITHM,kdf:KDF,iterations:ITERATIONS,appId,schemaVersion,salt,nonce};}
async function keyFor(password,salt,usage){
 const raw=enc.encode(password);
 try{
  const material=await crypto.subtle.importKey('raw',raw,'PBKDF2',false,['deriveKey']);
  return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,[usage]);
 }finally{raw.fill(0);}
}
// Outer file is a flat JSON object. Detect duplicate decoded keys even when escaped.
function rejectDuplicateFlat(source){
 let i=0;const seen=new Set();
 const ws=()=>{while(/[\x20\t\r\n]/.test(source[i]??''))i++;};
 const string=()=>{const start=i++;while(i<source.length){if(source[i]==='\\'){i+=2;continue;}if(source[i++]==='"')return source.slice(start,i);}fail('JSON tronqué');};
 ws();if(source[i++]!=='{')fail('enveloppe invalide');ws();
 if(source[i]==='}')return;
 while(i<source.length){
  ws();if(source[i]!=='"')fail('clé JSON invalide');const key=JSON.parse(string());if(seen.has(key))fail('clé JSON dupliquée');seen.add(key);
  ws();if(source[i++]!==':')fail('JSON invalide');ws();
  if(source[i]==='"')string();else{
   // JSON.parse validated syntax, outer shape rejects non-primitives independently.
   while(i<source.length&&!/[\x20\t\r\n,}]/.test(source[i]))i++;
  }
  ws();if(source[i++]==='}')break;
 }
}
function readEnvelope(source,max){
 const cipherLimit=max+TAG_BYTES,wireLimit=4*Math.ceil(cipherLimit/3)+2048;
 if(typeof source!=='string'||source.length>wireLimit)fail('fichier chiffré trop volumineux');
 asBytes(source,wireLimit,'fichier chiffré');
 let h;try{h=JSON.parse(source);}catch{fail('format chiffré invalide');}
 if(!h||Array.isArray(h)||typeof h!=='object'||Object.getPrototypeOf(h)!==Object.prototype||Object.keys(h).length!==FIELDS.length||FIELDS.some(x=>!Object.hasOwn(h,x)))fail('format chiffré incompatible; aucune migration automatique');
 if(h.format!==FORMAT||h.version!==VERSION||h.algorithm!==ALGORITHM||h.kdf!==KDF||h.iterations!==ITERATIONS)fail('format ou paramètres cryptographiques incompatibles');
 if(!APP_IDS.has(h.appId)||!goodUnicode(h.schemaVersion)||!h.schemaVersion.trim()||enc.encode(h.schemaVersion).length>128)fail('métadonnées invalides');
 if(typeof h.salt!=='string'||typeof h.nonce!=='string'||typeof h.ciphertext!=='string')fail('types invalides');
 rejectDuplicateFlat(source);
 const salt=unb64(h.salt,SALT_BYTES,SALT_BYTES),nonce=unb64(h.nonce,NONCE_BYTES,NONCE_BYTES),cipher=unb64(h.ciphertext,cipherLimit);
 if(cipher.length<=TAG_BYTES)fail('ciphertext vide ou tronqué');
 return {h,salt,nonce,cipher};
}
/** Encrypt an independently validated FM_BACKUP_V1 JSON file. Source is immutable text. */
export async function encryptBackup(backupText,password,options){
 requireCrypto();validatePassword(password);const {max,core}=validateOptions(options);
 const bytes=asBytes(backupText,max,'archive claire');
 try{
  const container=parseBackupJson(backupText,{maxEnvelopeBytes:max});
  await verifyBackup(container,core);
  const salt=crypto.getRandomValues(new Uint8Array(SALT_BYTES)),nonce=crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const h=header(core.expectedAppId,core.expectedSchemaVersion,b64(salt),b64(nonce));
  const key=await keyFor(password,salt,'encrypt');
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:aad(h),tagLength:128},key,bytes);
  return JSON.stringify({...h,ciphertext:b64(new Uint8Array(cipher))});
 }finally{bytes.fill(0);}
}
/** Authenticate, decrypt, then validate plaintext using common backup core. No writes. */
export async function decryptBackup(encryptedText,password,options){
 requireCrypto();validatePassword(password);const {max,core}=validateOptions(options);
 const {h,salt,nonce,cipher}=readEnvelope(encryptedText,max);
 if(h.appId!==core.expectedAppId||h.schemaVersion!==core.expectedSchemaVersion)fail('archive incompatible avec application/version attendue');
 let plain;
 try{
  const key=await keyFor(password,salt,'decrypt');
  plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:aad(h),tagLength:128},key,cipher));
 }catch{fail('mot de passe incorrect ou archive chiffrée altérée');}
 try{
  if(plain.length>max)fail('archive déchiffrée trop volumineuse');
  let raw;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(plain);}catch{fail('archive UTF-8 invalide');}
  const container=parseBackupJson(raw,{maxEnvelopeBytes:max});
  const payload=await verifyBackup(container,core);
  return {container,payload};
 }finally{plain?.fill(0);}
}
