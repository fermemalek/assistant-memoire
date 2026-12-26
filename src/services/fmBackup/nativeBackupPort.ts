import {Capacitor,registerPlugin} from '@capacitor/core';
import {PREVIEW_BOOT_KEY,requestPreviewNextColdStart,assertProfileWritable} from '../profileRouter.TEST';
import {dbService} from '../../db/storage';
import {exportNative,inspectNative,restoreIndependent,nativeSnapshot,MAX_WIRE,type Preview} from './am-native-backup.mjs';
interface DocumentPort {
 qualification():Promise<{status:string}>;
 createEncrypted(o:{filename:string;text:string}):Promise<{status:'saved'|'cancelled';bytes?:number}>;
 openEncrypted():Promise<{status:'opened'|'cancelled';text?:string}>;
}
const documents=registerPlugin<DocumentPort>('FmBackupDocuments');
async function qualify(){
 if(!Capacitor.isNativePlatform()||Capacitor.getPlatform()!=='android'||!Capacitor.isPluginAvailable('FmBackupDocuments')||(await documents.qualification()).status!=='test-sandbox')throw Error('Recette Android isolée non confirmée.');
}
export async function qualifyPreviewSandbox(){try{await qualify();return true}catch{return false}}
export async function exportAndroid(pw:string,confirmation:string,consent:boolean){
 await qualify();
 const text=await exportNative(dbService.nativeBackupSource(),pw,confirmation,consent);
 const bytes=new TextEncoder().encode(text).length;
 if(bytes>MAX_WIRE)throw Error('Archive trop volumineuse');
 const ret=await documents.createEncrypted({filename:'Assistant-Memoire-FM-Backup-'+new Date().toISOString().slice(0,10)+'.encrypted.json',text});
 if(ret.status==='cancelled')return 'cancelled';
 if(ret.status!=='saved'||ret.bytes!==bytes)throw Error('Écriture SAF non confirmée.');
 return 'saved';
}
export async function pickAndroid(){
 await qualify();
 const ret=await documents.openEncrypted();
 if(ret.status==='cancelled')return null;
 if(ret.status!=='opened'||typeof ret.text!=='string'||new TextEncoder().encode(ret.text).length>MAX_WIRE)throw Error('Lecture SAF non confirmée.');
 return ret.text;
}
export async function previewAndroid(text:string,pw:string,consent:boolean){await qualify();return inspectNative(text,pw,consent);}
export async function testRestoreAndroid(text:string,pw:string,preview:Preview,consent:boolean){
 await qualify();
 const source=dbService.nativeBackupSource();
 const before=JSON.stringify(await nativeSnapshot(source));
 const result=await restoreIndependent(text,pw,preview,consent,id=>dbService.createNativeRecoveryStage(id));
 if(before!==JSON.stringify(await nativeSnapshot(source)))throw Error('Source modifiée pendant la recette : résultat non confirmé.');
 return result;
}

// TEST-only: retain a verified independent copy for cold read-only viewing, not adoption.
export async function prepareReadOnlyAndroid(text:string,pw:string,preview:Preview,consent:boolean){
 await qualify();assertProfileWritable();
 if(consent!==true)throw Error('Confirmation explicite requise');
 if(localStorage.getItem(PREVIEW_BOOT_KEY)!==null)throw Error('Aperçu déjà demandé');
 const source=dbService.nativeBackupSource(),before=JSON.stringify(await nativeSnapshot(source));
 const result=await restoreIndependent(text,pw,preview,true,id=>dbService.createNativeRecoveryStage(id,true));
 if(before!==JSON.stringify(await nativeSnapshot(source)))throw Error('Source modifiée : aucune demande de bascule');
 await requestPreviewNextColdStart({version:1,mode:'read-only-preview',profileId:'AM-FICTIF-ROUTE-002',stageName:result.name,logicalSha256:result.logicalSha256,archiveSha256:preview.digest},qualifyPreviewSandbox);
 return result;
}
