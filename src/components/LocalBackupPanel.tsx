import React, { useEffect, useRef, useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import { exportAMBackup, inspectAMBackup, type BackupInspection, type BackupSection } from '../services/fmBackup/localBackupReadOnly.mjs';

const LABELS: Record<BackupSection, string> = {
  taches: 'Tâches et routines',
  lieux: 'Lieux',
  remarques: 'Remarques',
  file_audio: 'Notes audio intégrées',
  gps_targets: 'Cibles GPS confirmées',
  web_fired_alarms: 'Historique alarmes Web',
};
const MAX_FILE_BYTES = 24 * 1024 * 1024;
const field = 'w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2 text-sm focus:outline-none';

export function LocalBackupPanel() {
  const pass = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  const importPass = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const exportConsent = useRef<HTMLInputElement>(null);
  const previewConsent = useRef<HTMLInputElement>(null);
  const token = useRef(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [inspection, setInspection] = useState<BackupInspection | null>(null);
  useEffect(() => () => { token.current++; }, []);

  function clearSelection() {
    setInspection(null);
    if (previewConsent.current) previewConsent.current.checked = false;
    if (importPass.current) importPass.current.value = '';
    setNotice('');
  }
  function begin() {
    const generation = ++token.current;
    setBusy(true);
    setNotice('');
    return generation;
  }
  function safeError(err: unknown): string {
    // Error messages from backup module are bounded and contain no file data/password.
    const message = err instanceof Error ? err.message : 'Opération refusée.';
    return message.length <= 400 ? message : 'Opération refusée.';
  }
  async function download() {
    if (busy) return;
    const id = begin();
    try {
      const encrypted = await exportAMBackup(pass.current?.value ?? '', repeat.current?.value ?? '', exportConsent.current?.checked === true);
      if (token.current !== id) return;
      const url = URL.createObjectURL(new Blob([encrypted], { type: 'application/json' }));
      try {
        const a = document.createElement('a');
        a.href = url; a.download = 'Assistant-Memoire-FM-Backup.enc.json';
        a.click();
      } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
      setNotice('Fichier chiffré créé. Conservez-le séparément du mot de passe.');
    } catch (err) {
      if (token.current === id) setNotice(safeError(err));
    } finally {
      if (pass.current) pass.current.value = '';
      if (repeat.current) repeat.current.value = '';
      if (exportConsent.current) exportConsent.current.checked = false;
      if (token.current === id) setBusy(false);
    }
  }
  async function preview() {
    if (busy) return;
    setInspection(null);
    const id = begin();
    try {
      if (previewConsent.current?.checked !== true) throw new Error('Confirmez l’ouverture locale du fichier.');
      const file = fileInput.current?.files?.[0];
      if (!file || file.size > MAX_FILE_BYTES) throw new Error('Choisissez un fichier local de taille valide.');
      const result = await inspectAMBackup(await file.text(), importPass.current?.value ?? '', true);
      if (token.current !== id) return;
      setInspection(result);
      setNotice('Vérification réussie. Aucune donnée modifiée.');
    } catch (err) {
      if (token.current === id) setNotice(safeError(err));
    } finally {
      if (importPass.current) importPass.current.value = '';
      if (previewConsent.current) previewConsent.current.checked = false;
      if (token.current === id) setBusy(false);
    }
  }

  return (
    <section aria-label="Sauvegarde locale commune" className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
      <h3 className="flex items-center gap-2 font-bold text-[#0F2537]"><ShieldCheck className="h-4 w-4" /> Sauvegarde locale commune (chiffrée)</h3>
      <p className="text-xs text-[#636E72]">Données IndexedDB locales et audio intégrés, cibles GPS et historique Web. Ni cloud, ni mots de passe enregistrés, ni médias externes. Une base non compatible ou un audio absent provoque un refus explicite.</p>
      <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Gardez une phrase de passe forte, au moins 12 caractères. Sans elle, le fichier est irrécupérable. Les anciennes sauvegardes ne sont pas équivalentes.</p>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="font-bold text-[#0F2537]">Exporter vers un fichier local</legend>
        <label className="block space-y-1"><span>Mot de passe export</span><input ref={pass} type="password" autoComplete="new-password" maxLength={256} className={field} /></label>
        <label className="block space-y-1"><span>Répéter le mot de passe export</span><input ref={repeat} type="password" autoComplete="new-password" maxLength={256} className={field} /></label>
        <label className="flex gap-2"><input ref={exportConsent} type="checkbox" /> Je confirme la création du fichier local chiffré.</label>
        <button type="button" onClick={download} className="flex items-center gap-2 rounded-xl bg-[#2E7D32] px-3 py-2 text-white"><Download className="h-4 w-4" /> Exporter la sauvegarde locale chiffrée</button>
      </fieldset>
      <fieldset disabled={busy} className="space-y-2 border-t border-stone-200 pt-3">
        <legend className="font-bold text-[#0F2537]">Vérifier un fichier sauvegardé (lecture seule)</legend>
        <label className="block space-y-1"><span>Fichier AM chiffré</span><input ref={fileInput} type="file" accept=".json,application/json" onChange={clearSelection} className={field} /></label>
        <label className="block space-y-1"><span>Mot de passe import</span><input ref={importPass} type="password" autoComplete="off" maxLength={256} className={field} /></label>
        <label className="flex gap-2"><input ref={previewConsent} type="checkbox" /> J’autorise uniquement la vérification locale de ce fichier.</label>
        <button type="button" onClick={preview} className="rounded-xl bg-[#0F2537] px-3 py-2 text-white">Prévisualiser sans restaurer</button>
      </fieldset>
      {busy && <p role="status" className="text-xs">Vérification ou chiffrement en cours…</p>}
      {notice && <p role="status" className="rounded-lg bg-[#F7F7F5] p-2 font-semibold text-[#0F2537]">{notice}</p>}
      {inspection && (
        <div aria-label="Aperçu vérifié" className="rounded-lg border border-stone-200 p-3 text-xs">
          <p className="font-bold">Assistant Mémoire — archive validée</p>
          <p>Créée : {new Date(inspection.createdAt).toLocaleString('fr-DZ')}</p>
          <p>Schéma : {inspection.schemaVersion}</p>
          <p>{inspection.format === 'FM_BACKUP_ENCRYPTED_V1' ? 'Format chiffré commun' : 'Ancien format chiffré AM C6 — lecture seule, aucune migration'}</p>
          <dl className="grid grid-cols-2 gap-1 pt-2">
            {(Object.keys(LABELS) as BackupSection[]).map(key => <React.Fragment key={key}><dt>{LABELS[key]}</dt><dd className="font-bold">{inspection.counts[key]}</dd></React.Fragment>)}
          </dl>
        </div>
      )}
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs font-semibold text-amber-900">
        Restauration non activée dans ce profil. La reprise des données exige une procédure distincte sur un profil neuf isolé. Vous ne pouvez jamais écraser vos données depuis cet écran.
      </p>
    </section>
  );
}
