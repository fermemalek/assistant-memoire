import React, { useEffect, useState } from 'react';
import { Check, Repeat, X } from 'lucide-react';
import {
  ACTIVITES,
  type ActiviteType,
  type FrequenceTache,
  type Lieu,
  type Tache,
} from '../types/models';
import type { ExtractedTaskPayload } from '../services/aiRouter';
import { getEndOfMonthIso, getJourSemaineFromIso } from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';
import { TimeInput24h } from './TimeInput24h';

interface VoiceConfirmModalProps {
  draft: ExtractedTaskPayload | null;
  lieux: Lieu[];
  onCancel: () => void;
  onConfirm: (task: Tache) => Promise<void>;
}

export const VoiceConfirmModal: React.FC<VoiceConfirmModalProps> = ({
  draft,
  lieux,
  onCancel,
  onConfirm,
}) => {
  const [titre, setTitre] = useState('');
  const [date, setDate] = useState('');
  const [heure, setHeure] = useState('');
  const [lieuWilaya, setLieuWilaya] = useState('');
  const [lieuPersonnalise, setLieuPersonnalise] = useState('');
  const [activite, setActivite] = useState<ActiviteType>('Tache');
  const [montant, setMontant] = useState('');
  const [frequence, setFrequence] = useState<FrequenceTache>('ponctuel');
  const [dateFin, setDateFin] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [reviewStage, setReviewStage] = useState(0);

  useEffect(() => {
    if (!draft) return;
    setReviewStage(0);
    setTitre(draft.titre);
    setDate(draft.date);
    setHeure(draft.heure ? draft.heure.replace('h', ':') : '');
    setLieuWilaya(draft.lieu_wilaya || '');
    setLieuPersonnalise(draft.lieu_personnalise || '');
    setActivite(draft.activite);
    setMontant(draft.montant_dzd ? String(draft.montant_dzd) : '');
    setFrequence(draft.frequence ?? 'ponctuel');
    setDateFin(getEndOfMonthIso(draft.date_debut || draft.date));
  }, [draft]);

  if (!draft) return null;

  const wilayas = lieux.filter((l) => l.type === 'wilaya');
  const allPlaces = lieux.filter((l) => l.type === 'commune' || l.type === 'wilaya');
  const selectedPlace = lieuPersonnalise || lieuWilaya;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titre.trim() || isSaving) return;
    if (reviewStage < 3) { setReviewStage((stage) => stage + 1); return; }
    setIsSaving(true);
    try {
      await triggerHaptic('heavy');
      const parsedMontant = montant.trim() ? Number(montant.replace(/\s+/g, '')) : null;
      const isDaily = frequence === 'quotidien';
      const matchingPlace = allPlaces.find((l) => l.nom.toLocaleLowerCase('fr') === selectedPlace.trim().toLocaleLowerCase('fr'));
      const finalWilaya = matchingPlace?.type === 'commune' ? (matchingPlace.wilaya_parent || '') : matchingPlace?.type === 'wilaya' ? matchingPlace.nom : '';
      const finalPlace = matchingPlace?.type === 'commune' ? matchingPlace.nom : matchingPlace?.type === 'wilaya' ? '' : selectedPlace.trim();
      const newTask: Tache = {
        id: `t-v-${Date.now()}`,
        titre: titre.trim(),
        jour_semaine: getJourSemaineFromIso(date),
        date,
        heure: heure.trim() || undefined,
        lieu_wilaya: finalWilaya,
        lieu_personnalise: finalPlace,
        activite,
        statut: 'a_faire',
        montant_dzd: parsedMontant && Number.isFinite(parsedMontant) ? parsedMontant : null,
        frequence: isDaily ? 'quotidien' : 'ponctuel',
        date_debut: date,
        date_fin: isDaily ? dateFin || getEndOfMonthIso(date) : undefined,
        validations_dates: [],
      };
      await onConfirm(newTask);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Valider la tâche avant programmation"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-[#F7F7F5] text-[#2D3436] shadow-2xl sm:rounded-3xl"
      >
        {/* En-tête */}
        <div className="flex items-center justify-between bg-[#0F2537] px-5 py-4 text-white">
          <div>
            <h2 className="text-base font-bold">Vérifier et valider</h2>
            <p className="text-xs text-white/75">
              Confirmez le type, la date, l’heure et l’endroit avant de programmer
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Annuler"
            className="rounded-full p-1.5 hover:bg-white/15"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Champs vérifiables et modifiables */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">

          <p className="rounded-xl bg-blue-50 px-3 py-3 text-sm font-semibold text-blue-900">{reviewStage === 0 ? '1/4 — Ai-je bien compris le type et le contenu de votre demande ?' : reviewStage === 1 ? '2/4 — Confirmez la date et l’heure (facultative).' : reviewStage === 2 ? '3/4 — Confirmez l’endroit (facultatif).' : '4/4 — Dernière vérification avant programmation.'}</p>
          {(reviewStage === 0 || reviewStage === 3) && <><label className="block space-y-1">
            <span className="text-xs font-bold text-[#636E72]">Tâche détectée</span>
            <input
              type="text"
              required
              value={titre}
              onChange={(e) => setTitre(e.target.value)}
              className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-base font-bold text-[#0F2537]"
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-xs font-bold text-[#636E72]">Type</span>
            <div className="grid grid-cols-3 gap-2">
              {ACTIVITES.map((act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => setActivite(act)}
                  className={`rounded-xl py-2 text-xs font-bold ${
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

          </>}
          {(reviewStage === 1 || reviewStage === 3) && <><p className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900">L’heure est facultative : aucune alarme n’est inventée.</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">Date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (frequence === 'quotidien') {
                    setDateFin(getEndOfMonthIso(e.target.value));
                  }
                }}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-semibold"
              />
            </label>
            <div className="space-y-1">
              <span className="block text-xs font-bold text-[#636E72]">
                Heure {heure ? `(${heure} · 24h)` : '(optionnelle · 24h)'}
              </span>
              <TimeInput24h value={heure} onChange={setHeure} />
            </div>
          </div>

          <div
            className={`rounded-xl px-3 py-2 text-xs font-semibold ${
              heure
                ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border border-slate-200 bg-slate-50 text-slate-600'
            }`}
          >
            {heure
              ? `Heure détectée : ${heure} — une alarme sera programmée à cet horaire.`
              : 'Aucune heure définie — tâche sans horaire fixe (pas de 08h30 imposé).'}
          </div>

          </>}
          {(reviewStage === 2 || reviewStage === 3) && <><label className="block space-y-1">
            <span className="text-xs font-bold text-[#636E72]">Endroit (facultatif)</span>
            <input
              type="text"
              list="voice-all-places"
              value={selectedPlace}
              onChange={(e) => { setLieuPersonnalise(e.target.value); setLieuWilaya(''); }}
              placeholder="Choisir ou saisir directement un endroit"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
            />
            <datalist id="voice-all-places">
              {allPlaces.map((place) => <option key={place.id} value={place.nom} />)}
            </datalist>
          </label>

          </>}
          {reviewStage === 3 && <div className="grid grid-cols-2 gap-3">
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
                    if (next === 'quotidien') setDateFin(getEndOfMonthIso(date));
                    return next;
                  })
                }
                className={`flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold ${
                  frequence === 'quotidien'
                    ? 'border-[#0F2537] bg-[#0F2537] text-white'
                    : 'border-stone-300 bg-white text-[#2D3436]'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
                {frequence === 'quotidien' ? 'Mois en cours' : 'Une seule fois'}
              </button>
            </div>
          </div>

          }
          {reviewStage === 3 && frequence === 'quotidien' && (
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#636E72]">
                Jusqu’au (fin du mois en cours par défaut)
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

        {/* Boutons Annuler / Valider et programmer (avec safe-area Android) */}
        <div
          className="grid grid-cols-2 gap-3 border-t border-stone-200 bg-white px-5 pt-3 pb-8"
          style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}
        >
          <button
            type="button"
            onClick={() => reviewStage > 0 ? setReviewStage((stage) => stage - 1) : onCancel()}
            className="rounded-2xl border border-stone-300 bg-[#F7F7F5] py-3 text-sm font-bold text-[#2D3436] active:scale-95"
          >
            {reviewStage > 0 ? 'Précédent' : 'Annuler'}
          </button>
          <button
            type="submit"
            disabled={!titre.trim() || isSaving}
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-[#2E7D32] py-3 text-sm font-bold text-white shadow-sm active:scale-95 disabled:opacity-50"
          >
            <Check className="h-4 w-4 stroke-[3]" />
            <span>{isSaving ? 'Programmation…' : reviewStage < 3 ? 'Confirmer et continuer' : 'Valider et programmer'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
