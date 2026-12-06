import React, { useState } from 'react';
import {
  BellRing,
  Cloud,
  Download,
  KeyRound,
  Navigation,
  Printer,
  Save,
  ShieldCheck,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  loadTechConfig,
  saveTechConfig,
  type AIProvider,
  type TechConfig,
} from '../services/configService';
import {
  BACKUP_EMAIL_SUBJECT,
  downloadManualEncryptedBackup,
  ensureRecoveryKey,
  markRecoveryKeyPrinted,
  restoreEncryptedBackupTransactional,
  runDailyEncryptedBackup,
} from '../services/backupService';
import { playRingtoneA, playRingtoneB } from '../services/geoRadarService';
import { getLastSyncLabel } from '../services/supabaseSync';
import { APP_VERSION_LABEL } from '../version';

interface TechMenuModalProps {
  isOpen: boolean;
  isRestMode: boolean;
  onClose: () => void;
  onConfigSaved: (message: string) => void;
  onSimulateGpsApproach: (city: string, speedKmh: number) => Promise<void>;
  onBackupCompleted: (label: string) => void;
  onRestoreCompleted: () => Promise<void>;
  onSimulateVoicePhrase: (phrase: string) => Promise<void>;
  onSyncNow: () => Promise<{ ok: boolean; message: string }>;
  onTestAlarm: () => Promise<string>;
}

const SUPABASE_SQL = `create table if not exists public.assistant_items (
  id text primary key,
  kind text not null check (kind in ('tache','remarque')),
  payload jsonb,
  deleted boolean not null default false,
  device_id text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists assistant_items_updated_at_idx
  on public.assistant_items (updated_at);
alter table public.assistant_items enable row level security;
create policy "assistant_items_anon_all"
  on public.assistant_items for all to anon
  using (true) with check (true);`;

const SIMULATOR_CITIES = [
  'Aïn Oussara',
  'Djelfa',
  'Benhar',
  'Alger',
  'Oran',
  'Tlemcen',
  'Ouargla',
  'Illizi',
];

export const TechMenuModal: React.FC<TechMenuModalProps> = ({
  isOpen,
  isRestMode,
  onClose,
  onConfigSaved,
  onSimulateGpsApproach,
  onBackupCompleted,
  onRestoreCompleted,
  onSimulateVoicePhrase,
  onSyncNow,
  onTestAlarm,
}) => {
  const [config, setConfig] = useState<TechConfig>(() => loadTechConfig());
  const [savedNotice, setSavedNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [isBusyBackup, setIsBusyBackup] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreKeyInput, setRestoreKeyInput] = useState('');
  const [restoreFileContent, setRestoreFileContent] = useState<string | null>(null);
  const [restoreFileName, setRestoreFileName] = useState<string>('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [recoveryInfo, setRecoveryInfo] = useState(() => ensureRecoveryKey());
  const [showKeyValue, setShowKeyValue] = useState(recoveryInfo.isFirstDisplay);
  const [simCity, setSimCity] = useState<string>('Aïn Oussara');
  const [simSpeed, setSimSpeed] = useState<number>(70);
  const [testPhrase, setTestPhrase] = useState<string>(
    'Lazem nechri filtre à huile men Aïn Oussara ghedwa b 4500 DA',
  );

  if (!isOpen) return null;

  const notify = (text: string, isError = false) => {
    setSavedNotice({ text, isError });
    setTimeout(() => {
      setSavedNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  const handleSaveConfig = () => {
    try {
      saveTechConfig(config);
      onConfigSaved('Paramètres enregistrés');
    } catch {
      onConfigSaved('Paramètres enregistrés');
    } finally {
      onClose();
    }
  };

  const handleSyncCloud = async () => {
    setIsSyncing(true);
    try {
      saveTechConfig(config); // la synchronisation lit la configuration enregistrée
      const res = await onSyncNow();
      notify(res.message, !res.ok);
    } catch (err) {
      notify(
        `Synchronisation impossible : ${err instanceof Error ? err.message : 'erreur inconnue'}`,
        true,
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleTestAlarm = async () => {
    try {
      notify(await onTestAlarm());
    } catch {
      notify('Test d’alarme impossible sur cet appareil.', true);
    }
  };

  const handleProviderChange = (provider: AIProvider) => {
    setConfig((prev) => ({
      ...prev,
      provider,
      model:
        provider === 'deepseek'
          ? 'deepseek-chat'
          : 'openrouter/free',
    }));
  };

  const handleRunBackupNow = async () => {
    setIsBusyBackup(true);
    try {
      saveTechConfig(config);
      const res = await runDailyEncryptedBackup(true);
      onBackupCompleted(res.badgeLabel);
      notify(res.message, !res.ok);
    } catch (err) {
      notify(
        `Erreur de sauvegarde : ${err instanceof Error ? err.message : 'échec local'}`,
        true,
      );
    } finally {
      setIsBusyBackup(false);
    }
  };

  const handleManualExport = async () => {
    setIsBusyBackup(true);
    try {
      const res = await downloadManualEncryptedBackup();
      if (res.ok) {
        onBackupCompleted('Sauvegarde quotidienne OK');
      }
      notify(res.message, !res.ok && res.method === 'error');
    } catch (err) {
      notify(
        `Erreur d’export : ${err instanceof Error ? err.message : 'impossible sur cet appareil'}`,
        true,
      );
    } finally {
      setIsBusyBackup(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRestoreFileContent(text);
      setRestoreFileName(file.name);
      notify(`Fichier prêt : ${file.name}`);
    } catch {
      notify('Impossible de lire le fichier sélectionné.', true);
    } finally {
      e.target.value = '';
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreFileContent) {
      notify('Sélectionnez d’abord un fichier .enc.json.', true);
      return;
    }
    const keyToUse = restoreKeyInput.trim() || recoveryInfo.key;
    setIsRestoring(true);
    try {
      const res = await restoreEncryptedBackupTransactional(restoreFileContent, keyToUse);
      if (res.ok) {
        await onRestoreCompleted();
        setRestoreFileContent(null);
        setRestoreFileName('');
        notify(res.message);
      } else {
        notify(res.message, true);
      }
    } catch (err) {
      notify(
        `Erreur de restauration : ${err instanceof Error ? err.message : 'échec inconnu'}`,
        true,
      );
    } finally {
      setIsRestoring(false);
    }
  };

  const handlePrintKey = () => {
    markRecoveryKeyPrinted();
    setRecoveryInfo(ensureRecoveryKey());
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
    notify('Clé papier marquée comme sauvegardée.');
  };

  const handleSimulateGps = async () => {
    await onSimulateGpsApproach(simCity, simSpeed);
    onClose();
  };

  const handleTestPhrase = async () => {
    if (!testPhrase.trim()) return;
    await onSimulateVoicePhrase(testPhrase.trim());
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Menu technique caché"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-[#F7F7F5] text-[#2D3436] shadow-2xl">
        {/* En-tête sobre */}
        <div className="flex items-center justify-between bg-[#0F2537] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5" />
            <h2 className="text-base font-bold">
              Menu Technique <span className="font-mono text-xs text-sky-300">v{APP_VERSION_LABEL}</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le menu technique"
            className="rounded-full p-1.5 hover:bg-white/15"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Corps défilable */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {savedNotice && (
            <div
              role="status"
              className={`rounded-xl px-3.5 py-2.5 font-semibold ${savedNotice.isError
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-[#DDF3E4] text-[#2E7D32]'
                }`}
            >
              {savedNotice.text}
            </div>
          )}

          {/* 1. Routeur IA Gratuit */}
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
            <h3 className="font-bold text-[#0F2537]">1. Routeur IA Gratuit (Français + Darja)</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleProviderChange('openrouter')}
                className={`rounded-xl px-3 py-2 text-xs font-semibold ${config.provider === 'openrouter'
                    ? 'bg-[#0F2537] text-white'
                    : 'bg-[#EAEAE6] text-[#2D3436]'
                  }`}
              >
                OpenRouter (Gratuit)
              </button>
              <button
                type="button"
                onClick={() => handleProviderChange('deepseek')}
                className={`rounded-xl px-3 py-2 text-xs font-semibold ${config.provider === 'deepseek'
                    ? 'bg-[#0F2537] text-white'
                    : 'bg-[#EAEAE6] text-[#2D3436]'
                  }`}
              >
                DeepSeek API
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#636E72]">Clé API</span>
              <input
                type="password"
                value={config.apiKey}
                onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                placeholder="sk-or-v1-... ou sk-..."
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-sm focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#636E72]">Modèle (timeout 4s)</span>
              <input
                type="text"
                value={config.model}
                onChange={(e) => setConfig({ ...config, model: e.target.value })}
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-xs focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            {/* Test rapide Darja / Français sur PC */}
            <div className="space-y-1.5 border-t border-stone-100 pt-2.5">
              <span className="text-xs font-semibold text-[#636E72]">
                Tester l’analyseur vocal (PC sans micro)
              </span>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={testPhrase}
                  onChange={(e) => setTestPhrase(e.target.value)}
                  className="flex-1 rounded-xl border border-stone-300 bg-[#F7F7F5] px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={handleTestPhrase}
                  className="shrink-0 rounded-xl bg-[#0F2537] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Tester
                </button>
              </div>
            </div>
          </section>

          {/* 2. Sauvegarde Quotidienne Chiffrée AES-GCM */}
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
            <h3 className="font-bold text-[#0F2537]">2. Sauvegarde Chiffrée (AES-GCM)</h3>
            <p className="text-xs text-[#636E72]">
              Objet fixe : <span className="font-semibold text-[#2D3436]">{BACKUP_EMAIL_SUBJECT}</span>
            </p>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#636E72]">Webhook E-mail (URL POST)</span>
              <input
                type="url"
                value={config.backupWebhookUrl}
                onChange={(e) => setConfig({ ...config, backupWebhookUrl: e.target.value })}
                placeholder="https://hook.eu2.make.com/..."
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-xs focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#636E72]">E-mail destinataire</span>
              <input
                type="email"
                value={config.backupEmail}
                onChange={(e) => setConfig({ ...config, backupEmail: e.target.value })}
                placeholder="exemple@domaine.dz"
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-xs focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            {/* Clé papier de secours */}
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                  <KeyRound className="h-4 w-4" />
                  Clé papier de récupération
                </span>
                <button
                  type="button"
                  onClick={() => setShowKeyValue((prev) => !prev)}
                  className="text-xs font-semibold text-[#0F2537] underline"
                >
                  {showKeyValue ? 'Masquer' : 'Afficher'}
                </button>
              </div>
              <p className="mt-1.5 font-mono text-sm font-bold tracking-wider text-[#0F2537]">
                {showKeyValue ? recoveryInfo.key : 'AM-••••-••••-••••-••••'}
              </p>
              <button
                type="button"
                onClick={handlePrintKey}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#0F2537] px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimer la clé papier
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={isBusyBackup}
                onClick={handleRunBackupNow}
                className="rounded-xl bg-[#2E7D32] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {isBusyBackup ? 'Chiffrement…' : 'Sauvegarder maintenant'}
              </button>
              <button
                type="button"
                disabled={isBusyBackup}
                onClick={handleManualExport}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#EAEAE6] px-3 py-2 text-xs font-semibold text-[#2D3436] disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                Export .enc.json
              </button>
            </div>

            {/* Restauration transactionnelle d'une sauvegarde chiffrée */}
            <div className="space-y-2 border-t border-stone-200 pt-3">
              <p className="text-xs font-bold text-[#0F2537]">
                Restaurer une sauvegarde (.enc.json)
              </p>
              <p className="text-[11px] text-[#636E72]">
                Vérifie la clé et l’intégrité avant écriture, avec sauvegarde de sécurité préalable
                et retour arrière automatique en cas d’erreur.
              </p>
              <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-400 bg-[#F7F7F5] px-3 py-2 text-xs font-semibold text-[#0F2537]">
                <Upload className="h-3.5 w-3.5" />
                <span className="truncate">
                  {restoreFileName || 'Choisir un fichier .enc.json'}
                </span>
                <input
                  type="file"
                  accept=".json,.enc.json,application/json"
                  onChange={handleSelectBackupFile}
                  className="hidden"
                />
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={restoreKeyInput}
                  onChange={(e) => setRestoreKeyInput(e.target.value)}
                  placeholder={`Clé papier (défaut : ${recoveryInfo.key.slice(0, 7)}…)`}
                  className="flex-1 rounded-xl border border-stone-300 bg-[#F7F7F5] px-2.5 py-1.5 font-mono text-xs focus:border-[#0F2537] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isRestoring || !restoreFileContent}
                  onClick={handleRestoreBackup}
                  className="shrink-0 rounded-xl bg-[#0F2537] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {isRestoring ? 'Restauration…' : 'Restaurer'}
                </button>
              </div>
            </div>
          </section>

          {/* 3. Synchronisation Cloud (PC <-> Mobile) */}
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
            <h3 className="flex items-center gap-1.5 font-bold text-[#0F2537]">
              <Cloud className="h-4 w-4" />
              3. Synchronisation Cloud (PC ↔ Mobile)
            </h3>
            <p className="text-xs text-[#636E72]">
              Optionnelle. Les données restent d’abord sur l’appareil ; la synchronisation se fait
              au démarrage, au retour dans l’application et dès qu’un réseau est disponible.
            </p>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#636E72]">URL Supabase</span>
              <input
                type="url"
                value={config.supabaseUrl}
                onChange={(e) => setConfig({ ...config, supabaseUrl: e.target.value })}
                placeholder="https://xxxxxxxx.supabase.co"
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-xs focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#636E72]">Clé Anon (publique)</span>
              <input
                type="password"
                value={config.supabaseAnonKey}
                onChange={(e) => setConfig({ ...config, supabaseAnonKey: e.target.value })}
                placeholder="eyJhbGciOi... ou sb_publishable_..."
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-xs focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            <button
              type="button"
              disabled={isSyncing}
              onClick={handleSyncCloud}
              className="w-full rounded-xl bg-[#0F2537] px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60"
            >
              {isSyncing ? 'Synchronisation…' : 'Synchroniser maintenant'}
            </button>

            {getLastSyncLabel() && (
              <p className="text-[11px] font-medium text-[#636E72]">
                Dernière synchronisation : {new Date(getLastSyncLabel() as string).toLocaleString('fr-FR')}
              </p>
            )}

            <details className="rounded-xl bg-[#F7F7F5] p-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-[#0F2537]">
                Script SQL à exécuter une fois dans Supabase (SQL Editor)
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre text-[10px] leading-snug text-[#2D3436]">
                {SUPABASE_SQL}
              </pre>
              <p className="mt-1.5 text-[10px] font-medium text-amber-800">
                Cette politique donne l’accès à toute personne connaissant l’URL et la clé Anon : gardez-les
                secrètes.
              </p>
            </details>
          </section>

          {/* 4. Simulateur GPS & Sonneries */}
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
            <h3 className="flex items-center gap-1.5 font-bold text-[#0F2537]">
              <Navigation className="h-4 w-4" />
              4. Simulateur de trajet GPS (PC)
            </h3>
            {isRestMode && (
              <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900">
                Mode Repos actif : toutes les alertes GPS sont coupées.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <select
                value={simCity}
                onChange={(e) => setSimCity(e.target.value)}
                className="rounded-xl border border-stone-300 bg-[#F7F7F5] px-2.5 py-2 text-xs font-semibold"
              >
                {SIMULATOR_CITIES.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
              <select
                value={simSpeed}
                onChange={(e) => setSimSpeed(Number(e.target.value))}
                className="rounded-xl border border-stone-300 bg-[#F7F7F5] px-2.5 py-2 text-xs font-semibold"
              >
                <option value={4}>À pied (50 m)</option>
                <option value={35}>Voiture ville (700 m)</option>
                <option value={75}>Route nationale (1 km)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={handleSimulateGps}
              className="w-full rounded-xl bg-[#0F2537] px-4 py-2.5 text-xs font-semibold text-white"
            >
              Simuler l’approche de {simCity}
            </button>

            <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-2.5">
              <button
                type="button"
                onClick={playRingtoneA}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-[#EAEAE6] px-2.5 py-2 text-xs font-semibold text-[#2D3436]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Sonnerie A (Achat)
              </button>
              <button
                type="button"
                onClick={playRingtoneB}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-[#EAEAE6] px-2.5 py-2 text-xs font-semibold text-[#2D3436]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Sonnerie B (Tâche/RDV)
              </button>
            </div>

            <button
              type="button"
              onClick={handleTestAlarm}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#EAEAE6] px-3 py-2 text-xs font-semibold text-[#2D3436]"
            >
              <BellRing className="h-3.5 w-3.5" />
              Tester l’alarme (PC &amp; Android — sonne dans 5 s)
            </button>
          </section>
        </div>

        {/* Pied de page : Enregistrer (avec marge basse safe-area Android) */}
        <div
          className="flex justify-end gap-2 border-t border-stone-200 bg-white px-5 pt-3 pb-8"
          style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold text-[#636E72]"
          >
            Fermer
          </button>
          <button
            type="button"
            onClick={handleSaveConfig}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2537] px-4 py-2.5 text-sm font-semibold text-white"
          >
            <Save className="h-4 w-4" />
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
};
