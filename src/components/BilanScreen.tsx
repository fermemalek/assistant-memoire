import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Cloud, Play, Square, Trash2 } from 'lucide-react';
import type { Tache } from '../types/models';
import { isTaskActiveOnDate, isTaskDoneOnDate, toIsoDate } from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';
import { speakText, stopSpeaking } from '../utils/speech';

interface BilanScreenProps {
  taches: Tache[];
  backupBadgeLabel: string;
  onReportTomorrow: (ids: string[]) => Promise<void>;
  onCancelTasks: (ids: string[]) => Promise<void>;
  onBack: () => void;
}

export const BilanScreen: React.FC<BilanScreenProps> = ({
  taches,
  backupBadgeLabel,
  onReportTomorrow,
  onCancelTasks,
  onBack,
}) => {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmCancelAll, setConfirmCancelAll] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  // Même périmètre que l'accueil : uniquement les tâches actives aujourd'hui.
  // Une tâche prévue demain ne doit jamais être reportée une seconde fois.
  const todayIso = toIsoDate(new Date());
  const tachesDuJour = taches.filter((t) => isTaskActiveOnDate(t, todayIso));
  const accomplies = tachesDuJour.filter((t) => isTaskDoneOnDate(t, todayIso));
  const aReporter = tachesDuJour.filter((t) => !isTaskDoneOnDate(t, todayIso) && t.statut === 'a_faire');

  // Garde uniquement les sélections encore présentes dans la liste à reporter
  useEffect(() => {
    const validIds = new Set(aReporter.map((t) => t.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [taches]);

  const showFeedback = (msg: string) => {
    setFeedbackMessage(msg);
    setTimeout(() => setFeedbackMessage(null), 3200);
  };

  const toggleSelect = async (id: string) => {
    await triggerHaptic('light');
    setConfirmCancelAll(false);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handlePlaySummary = async () => {
    await triggerHaptic('light');
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }

    const donePart =
      accomplies.length > 0
        ? `Vous avez accompli ${accomplies.length} tâches aujourd'hui : ${accomplies
            .map((t) => t.titre)
            .join(', ')}.`
        : "Aucune tâche n'est encore marquée accomplie aujourd'hui.";

    const todoPart =
      aReporter.length > 0
        ? ` Il reste ${aReporter.length} tâches du jour à reporter à demain.`
        : ' Tout est terminé pour la journée. Bravo.';

    const spoken = speakText(`${donePart}${todoPart}`);
    if (spoken) {
      setIsSpeaking(true);
      setTimeout(() => setIsSpeaking(false), 12000);
    }
  };

  const handleReportSelected = async () => {
    if (selectedIds.length === 0) return;
    await triggerHaptic('heavy');
    const count = selectedIds.length;
    await onReportTomorrow(selectedIds);
    setSelectedIds([]);
    setConfirmCancelAll(false);
    showFeedback(
      count === 1
        ? '1 tâche sélectionnée reportée à demain.'
        : `${count} tâches sélectionnées reportées à demain.`,
    );
  };

  const handleReportAll = async () => {
    if (aReporter.length === 0) return;
    await triggerHaptic('heavy');
    await onReportTomorrow(aReporter.map((t) => t.id));
    setSelectedIds([]);
    setConfirmCancelAll(false);
    showFeedback('Toutes les tâches ont bien été reportées à demain.');
  };

  const handleCancelAllConfirmed = async () => {
    if (aReporter.length === 0) return;
    await triggerHaptic('heavy');
    await onCancelTasks(aReporter.map((t) => t.id));
    setSelectedIds([]);
    setConfirmCancelAll(false);
    showFeedback('Les tâches du jour en attente ont été supprimées.');
  };

  const handleBack = async () => {
    stopSpeaking();
    await triggerHaptic('light');
    onBack();
  };

  return (
    <div className="flex h-full flex-col justify-between bg-[#F7F7F5] px-5 pb-6 pt-5 select-none">
      <div className="flex-1 overflow-y-auto pb-4">
        {/* En-tête Bilan du soir fidèle à la maquette */}
        <header className="mb-7 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Retour à l'accueil"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EAEAE6] text-[#0F2537] active:scale-95 transition-transform"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="font-serif text-3xl font-bold tracking-tight text-[#0F2537]">
              Bilan du soir
            </h1>
          </div>

          <button
            type="button"
            onClick={handlePlaySummary}
            aria-label={isSpeaking ? 'Arrêter le résumé vocal' : 'Écouter le bilan du soir'}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0F2537] text-white shadow-card active:scale-95 transition-transform"
          >
            {isSpeaking ? (
              <Square className="h-5 w-5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            )}
          </button>
        </header>

        {/* Section 1 : Accompli aujourd'hui */}
        <section className="mb-7">
          <h2 className="mb-3 text-xl font-semibold text-[#2D3436]">Accompli aujourd’hui</h2>
          <div className="overflow-hidden rounded-2xl bg-white shadow-card divide-y divide-stone-100">
            {accomplies.length === 0 ? (
              <p className="px-5 py-6 text-sm text-[#636E72]">
                Les tâches validées aujourd’hui apparaîtront ici.
              </p>
            ) : (
              accomplies.map((tache) => (
                <div key={tache.id} className="flex items-center gap-4 px-5 py-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#DDF3E4] text-[#2E7D32]">
                    <Check className="h-5 w-5 stroke-[2.5]" />
                  </span>
                  <span className="text-[16px] font-medium leading-snug text-[#2D3436]">
                    {tache.titre}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Section 2 : À reporter à demain */}
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-xl font-semibold text-[#2D3436]">À reporter à demain</h2>
            {aReporter.length > 0 && (
              <span className="text-xs font-medium text-[#636E72]">
                Touchez pour sélectionner
              </span>
            )}
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-card">
            {feedbackMessage && (
              <div className="mb-4 rounded-xl bg-[#DDF3E4] px-4 py-2.5 text-sm font-semibold text-[#2E7D32]">
                {feedbackMessage}
              </div>
            )}

            {aReporter.length === 0 ? (
              <p className="text-[16px] font-medium text-[#2E7D32]">
                Aucune tâche en attente. Votre journée est complète.
              </p>
            ) : (
              <>
                <ul className="space-y-2.5">
                  {aReporter.map((tache) => {
                    const isSelected = selectedIds.includes(tache.id);
                    return (
                      <li key={tache.id}>
                        <button
                          type="button"
                          onClick={() => toggleSelect(tache.id)}
                          className={`flex w-full items-center gap-3.5 rounded-xl border px-3.5 py-3 text-left transition-colors active:scale-[0.99] ${
                            isSelected
                              ? 'border-[#0F2537] bg-[#0F2537]/5'
                              : 'border-stone-200 bg-white hover:bg-[#F7F7F5]'
                          }`}
                        >
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors ${
                              isSelected
                                ? 'border-[#0F2537] bg-[#0F2537] text-white'
                                : 'border-[#2D3436]/50 bg-white'
                            }`}
                          >
                            {isSelected && <Check className="h-4 w-4 stroke-[3]" />}
                          </span>
                          <span className="text-[16px] font-medium leading-snug text-[#2D3436]">
                            {tache.titre}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {/* Boutons d'action : Reporter la sélection / Tout reporter / Tout annuler */}
                <div className="mt-5 space-y-2.5">
                  {selectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleReportSelected}
                      className="flex w-full items-center justify-center gap-2 rounded-full bg-[#2E7D32] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-transform active:scale-95"
                    >
                      <span>
                        Reporter la sélection ({selectedIds.length})
                      </span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                    {!confirmCancelAll ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await triggerHaptic('light');
                          setConfirmCancelAll(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 transition-transform active:scale-95"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>Supprimer les tâches du jour</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 rounded-full bg-red-50 px-3 py-1.5 border border-red-200">
                        <span className="text-xs font-semibold text-red-800">Supprimer définitivement ?</span>
                        <button
                          type="button"
                          onClick={handleCancelAllConfirmed}
                          className="rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white"
                        >
                          Oui
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelAll(false)}
                          className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#2D3436] border border-stone-200"
                        >
                          Non
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleReportAll}
                      className="inline-flex items-center gap-2 rounded-full bg-[#0F2537] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-transform active:scale-95"
                    >
                      <span>Tout reporter</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Badge discret en bas : Sauvegarde quotidienne OK */}
      <footer className="flex justify-center pt-3">
        <div className="inline-flex items-center gap-2 rounded-full bg-[#DDF3E4] px-4 py-2 text-sm font-medium text-[#2E7D32]">
          <Cloud className="h-4 w-4 stroke-[2.2]" />
          <span>{backupBadgeLabel}</span>
        </div>
      </footer>
    </div>
  );
};
