export type AIProvider = 'openrouter' | 'deepseek';

export interface TechConfig {
  provider: AIProvider;
  apiKey: string;
  model: string;
  backupWebhookUrl: string;
  backupEmail: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

const CONFIG_STORAGE_KEY = 'assistant_memoire_tech_config_v1';

export const DEFAULT_TECH_CONFIG: TechConfig = {
  provider: 'openrouter',
  apiKey: '',
  model: 'openrouter/free',
  backupWebhookUrl: '',
  backupEmail: '',
  supabaseUrl: 'https://krmvdahejfczrziobesi.supabase.co',
  supabaseAnonKey: 'sb_publishable_9GTs8V5G33NYHqEQUPoHzA_Nd4xHgRq',
};

export function loadTechConfig(): TechConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TECH_CONFIG };
    const parsed = JSON.parse(raw) as Partial<TechConfig>;
    return {
      provider: parsed.provider === 'deepseek' ? 'deepseek' : 'openrouter',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model
          : DEFAULT_TECH_CONFIG.model,
      backupWebhookUrl:
        typeof parsed.backupWebhookUrl === 'string' ? parsed.backupWebhookUrl : '',
      backupEmail: typeof parsed.backupEmail === 'string' ? parsed.backupEmail : '',
      supabaseUrl:
        typeof parsed.supabaseUrl === 'string' && parsed.supabaseUrl.trim()
          ? parsed.supabaseUrl
          : DEFAULT_TECH_CONFIG.supabaseUrl,
      supabaseAnonKey:
        typeof parsed.supabaseAnonKey === 'string' && parsed.supabaseAnonKey.trim()
          ? parsed.supabaseAnonKey
          : DEFAULT_TECH_CONFIG.supabaseAnonKey,
    };
  } catch {
    return { ...DEFAULT_TECH_CONFIG };
  }
}

export function saveTechConfig(config: TechConfig): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}
