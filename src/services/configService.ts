// TEST only: replace original configService.ts in isolated APK, never production.
// No real configuration, secrets, endpoints or cloud sync are accepted.
export type AIProvider='openrouter'|'deepseek';
export interface TechConfig {provider:AIProvider;apiKey:string;model:string;backupWebhookUrl:string;backupEmail:string;supabaseUrl:string;supabaseAnonKey:string}
export const DEFAULT_TECH_CONFIG:TechConfig={provider:'openrouter',apiKey:'',model:'openrouter/free',backupWebhookUrl:'',backupEmail:'',supabaseUrl:'',supabaseAnonKey:''};
export function loadTechConfig():TechConfig{return {...DEFAULT_TECH_CONFIG};}
export function saveTechConfig(_config:TechConfig):void{/* sandbox: refuse any cloud/credential configuration */}
