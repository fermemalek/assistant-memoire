import React, { useEffect, useState } from 'react';
import { Repeat, Save, Trash2, X } from 'lucide-react';
import {
  ACTIVITES,
  type ActiviteType,
  type FrequenceTache,
  type Lieu,
  type Tache,
} from '../types/models';
import { getEndOfMonthIso, getJourSemaineFromIso } from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';
import { GeoTargetField } from './GeoTargetField';
import type { GeoTargetDecision } from '../services/taskGeoTarget';

interface TaskEditModalProps {
  task: Tache | null;
  lieux: Lieu[];
  onClose: () => void;
  onSave: (updated: Tache, geoDecision: GeoTargetDecision) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export const TaskEditModal: React.FC<TaskEditModalProps> = ({
  task,
  lieux,
  onClose,
  onSave,
  onDelete,
}) => {
  const [titre, setTitre] = useState('');
  const [date, setDate] = useState('');
  const [heure, setHeure] = useState('');
  const [lieuWilaya, setLieuWilaya] = useState('Alger');
  const [lieuPersonnalise, setLieuPersonnalise] = useState('');
  const [activite, setActivite] = useState<ActiviteType>('Tache');
  const [montant, setMontant] = useState('');
  const [frequence, setFrequence] = useState<FrequenceTache>('ponctuel');
  const [dateFin, setDateFin] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [geoDecision, setGeoDecision] = useState<GeoTargetDecision>({ mode: 'keep' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (!task) return;
    setGeoDecision({ mode: 'keep' });
    setSaveError('');
    setTitre(task.titre);
    setDate(task.date);
    setHeure(task.heure ? task.heure.replace('h', ':') : '');
    setLieuWilaya(task.lieu_wilaya || 'Alger');
    setLieuPersonnalise(task.lieu_personnalise || '');
    setActivite(task.activite);
    setMontant(task.montant_dzd ? String(task.montant_dzd) : '');
    setFrequence(task.frequence ?? 'ponctuel');
    setDateFin(task.date_fin || getEndOfMonthIso(task.date_debut || task.date));
    setConfirmDelete(false);
  }, [task]);

  if (!task) return null;

  const wilayas = lieux.filter((l) => l.type === 'wilaya');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titre.trim() || saving) return;
    await triggerHaptic('medium');
    const parsedMontant = montant.trim() ? Number(montant.replace(/\s+/g, '')) : null;
    const updated: Tache = {
      ...task,
      titre: titre.trim(),
      date,
      jour_semaine: getJourSemaineFromIso(date),
      heure: heure.trim() || undefined,
      lieu_wilaya: lieuWilaya,
      lieu_personnalise: lieuPersonnalise.trim(),
      activite,
      montant_dzd: parsedMontant && Number.isFinite(parsedMontant) ? parsedMontant : null,
      frequence,
      date_debut: frequence === 'quotidien' ? task.date_debut || date : date,
      date_fin:
        frequence === 'quotidien'
          ? dateFin || getEndOfMonthIso(task.date_debut || date)
          : undefined,
    };
    setSaving(true);
    setSaveError('');
    try {
      await onSave(updated, geoDecision);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Enregistrement impossible. Réessayez.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (saving) return;
    await triggerHaptic('heavy');
    await onDelete(task.id);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modifier la tâche"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
    >
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-[#F7F7F5] text-[#2D3436] shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between bg-[#0F2537] px-5 py-4 text-white">
          <h2 className="text-base font-bold">Modifier la tâche</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-full p-1 hover:bg-white/15"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#636E72]">Titre</span>
            <input
              type="text"
              required
              value={titre}
              onChange={(e) => setTitre(e.target.value)}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 font-medium"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">Date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">Heure</span>
              <input
                type="time"
                value={heure}
                onChange={(e) => setHeure(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">Wilaya</span>
              <select
                value={lieuWilaya}
                onChange={(e) => { setLieuWilaya(e.target.value); setGeoDecision({ mode: 'keep' }); }}
                className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 text-sm"
              >
                {wilayas.map((w) => (
                  <option key={w.id} value={w.nom}>
                    {w.code_wilaya} · {w.nom}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">Lieu précis / Commune</span>
              <input
                type="text"
                value={lieuPersonnalise}
                onChange={(e) => { setLieuPersonnalise(e.target.value); setGeoDecision({ mode: 'keep' }); }}
                placeholder="Ex : Benhar, Aïn Oussara"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              />
            </label>
          </div>

          <GeoTargetField
            existingId={task.id}
            destination={{ lieu_wilaya: lieuWilaya, lieu_personnalise: lieuPersonnalise }}
            decision={geoDecision}
            onChange={setGeoDecision}
            disabled={saving}
          />
          {saveError && <p role="alert" className="text-red-800">{saveError}</p>}

          <div className="space-y-1.5">
            <span className="text-xs font-bold text-[#636E72]">Activité</span>
            <div className="grid grid-cols-3 gap-2">
              {ACTIVITES.map((act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => setActivite(act)}
                  className={`rounded-xl py-2 text-xs font-semibold ${
                    activite === act
                      ? 'bg-[#0F2537] text-white'
                      : 'border border-stone-300 bg-white text-[#2D3436]'
                  }`}
                >
                  {act}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">Montant (DZD)</span>
              <input
                type="number"
                min="0"
                step="any"
                value={montant}
                onChange={(e) => setMontant(e.target.value)}
                placeholder="Optionnel"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              />
            </label>
            <div className="space-y-1">
              <span className="block text-xs font-bold text-[#636E72]">Répétition</span>
              <button
                type="button"
                onClick={() =>
                  setFrequence((prev) => {
                    const next = prev === 'quotidien' ? 'ponctuel' : 'quotidien';
                    if (next === 'quotidien' && !dateFin) {
                      setDateFin(getEndOfMonthIso(date));
                    }
                    return next;
                  })
                }
                className={`flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold ${
                  frequence === 'quotidien'
                    ? 'border-[#0F2537] bg-[#0F2537] text-white'
                    : 'border-stone-300 bg-white text-[#2D3436]'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
                {frequence === 'quotidien' ? 'Mois en cours' : 'Ponctuelle'}
              </button>
            </div>
          </div>

          {frequence === 'quotidien' && (
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">
                Fin de répétition (par défaut : fin du mois en cours)
              </span>
              <input
                type="date"
                value={dateFin}
                min={date}
                onChange={(e) => setDateFin(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
              />
            </label>
          )}
        </div>

        {/* Pied de page avec suppression + enregistrement + safe-area */}
        <div
          className="flex items-center justify-between gap-2 border-t border-stone-200 bg-white px-5 pt-3 pb-8"
          style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}
        >
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-red-700"
            >
              <Trash2 className="h-4 w-4" />
              {frequence === 'quotidien' ? 'Effacer toute la série' : 'Supprimer'}
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleDelete}
                className="rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-white"
              >
                Confirmer
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl border border-stone-300 px-2.5 py-2 text-xs font-semibold"
              >
                Non
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2537] px-5 py-2.5 text-sm font-bold text-white"
          >
            <Save className="h-4 w-4" />
            Enregistrer
          </button>
        </div>
      </form>
    </div>
  );
};
