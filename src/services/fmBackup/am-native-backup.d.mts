export const SCHEMA:string;
export const MAX_WIRE:number;
export const SNAPSHOT_SQL:string;
export const RECOVERY_SIDECARS_SQL:string;
export interface Source {engine:string;query(sql:string):Promise<unknown>;storage:Storage}
export interface Stage {name:string;query(sql:string):Promise<unknown>;begin():Promise<unknown>;initialize():Promise<unknown>;run(sql:string,values:unknown[]):Promise<unknown>;commit():Promise<unknown>;rollback():Promise<unknown>;reopen():Promise<void>;finish(ok:boolean):Promise<void>}
export interface Preview {digest:string;payloadDigest:string;counts:Record<string,number>;schemaVersion:string;createdAt:string}
export function nativeSnapshot(source:Source):Promise<unknown>;
export function exportNative(source:Source,password:string,confirmation:string,consent:boolean):Promise<string>;
export function inspectNative(text:string,password:string,consent:boolean):Promise<Preview>;
export function restoreIndependent(text:string,password:string,preview:Preview,consent:boolean,createFreshStage:(id:string)=>Promise<Stage>):Promise<{status:'staged-not-adopted';name:string;counts:Record<string,number>;logicalSha256:string}>;
