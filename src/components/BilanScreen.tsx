import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Cloud, Play, Square } from 'lucide-react';
import type { Tache } from '../types/models';
import { triggerHaptic } from '../utils/haptics';
import { speakText, stopSpeaking } from '../utils/speech';

interface BilanScreenProps {
  taches: Tache[];
  onReportAllTomorrow: (ids: string[]) => Promise<void>;
  onBack: () => void;
}

export const BilanScreen: React.FC<BilanScreenProps> = ({
  taches,
  onReportAllTomorrow,
  onBack,
}) => {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [reportedFeedback, setReportedFeedback] = useState(false);

  const accomplies = taches.filter((t) => t.statut === 'fait');
  const aReporter = taches.filter((t) => t.statut === 'a_faire');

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
        ? ` Il reste ${aReporter.length} tâches à reporter à demain.`
        : ' Tout est terminé pour la journée. Bravo.';

    const spoken = speakText(`${donePart}${todoPart}`);
    if (spoken) {
      setIsSpeaking(true);
      setTimeout(() => setIsSpeaking(false), 12000);
    }
  };

  const handleReportAll = async () => {
    if (aReporter.length === 0) return;
    await triggerHaptic('heavy');
    await onReportAllTomorrow(aReporter.map((t) => t.id));
    setReportedFeedback(true);
    setTimeout(() => setReportedFeedback(false), 3000);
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
          <h2 className="mb-3 text-xl font-semibold text-[#2D3436]">À reporter à demain</h2>
          <div className="rounded-2xl bg-white p-5 shadow-card">
            {aReporter.length === 0 ? (
              <p className="text-[16px] font-medium text-[#2E7D32]">
                {reportedFeedback
                  ? 'Toutes les tâches ont bien été reportées à demain.'
                  : 'Aucune tâche en attente. Votre journée est complète.'}
              </p>
            ) : (
              <>
                <ul className="space-y-3">
                  {aReporter.map((tache) => (
                    <li
                      key={tache.id}
                      className="text-[16px] font-medium leading-snug text-[#2D3436]"
                    >
                      {tache.titre}
                    </li>
                  ))}
                </ul>

                <div className="mt-6 flex justify-end">
                  <button
                    type="button"
                    onClick={handleReportAll}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0F2537] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-transform active:scale-95"
                  >
                    <span>Tout reporter</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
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
          <span>Sauvegarde quotidienne OK</span>
        </div>
      </footer>
    </div>
  );
};
