import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Play, Volume2, VolumeX } from 'lucide-react';
import {
  ACTIVITES,
  JOURS_SEMAINE,
  type FileAudio,
  type JourSemaine,
  type PlanningFilterMode,
  type Tache,
} from '../types/models';
import { triggerHaptic } from '../utils/haptics';
import { speakText, stopSpeaking } from '../utils/speech';

interface PlanningScreenProps {
  initialDay: JourSemaine;
  taches: Tache[];
  offlineAudioQueue: FileAudio[];
  onPlayAudioNote: (entry: FileAudio) => void;
  onToggleTask: (id: string) => Promise<void>;
  onBack: () => void;
}

const FILTER_PILLS: PlanningFilterMode[] = ['Jour', 'Endroit', 'Activité'];

const JOUR_COMPLET: Record<JourSemaine, string> = {
  Lun: 'Lundi',
  Mar: 'Mardi',
  Mer: 'Mercredi',
  Jeu: 'Jeudi',
  Ven: 'Vendredi',
  Sam: 'Samedi',
  Dim: 'Dimanche',
};

export const PlanningScreen: React.FC<PlanningScreenProps> = ({
  initialDay,
  taches,
  offlineAudioQueue,
  onPlayAudioNote,
  onToggleTask,
  onBack,
}) => {
  const [activeFilter, setActiveFilter] = useState<PlanningFilterMode>('Jour');
  const [selectedDay, setSelectedDay] = useState<JourSemaine>(initialDay);
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    setSelectedDay(initialDay);
    setActiveFilter('Jour');
  }, [initialDay]);

  const groupedSections = useMemo(() => {
    const map = new Map<string, Tache[]>();

    if (activeFilter === 'Jour') {
      const dayTasks = taches.filter((t) => t.jour_semaine === selectedDay);
      map.set(`Journée de ${JOUR_COMPLET[selectedDay]}`, dayTasks);
    } else if (activeFilter === 'Endroit') {
      for (const t of taches) {
        const key = t.lieu_wilaya || 'Autre lieu';
        const list = map.get(key) ?? [];
        list.push(t);
        map.set(key, list);
      }
    } else {
      for (const act of ACTIVITES) {
        const list = taches.filter((t) => t.activite === act);
        if (list.length > 0) {
          map.set(act, list);
        }
      }
    }

    return Array.from(map.entries());
  }, [activeFilter, selectedDay, taches]);

  const handleToggleAudio = async () => {
    await triggerHaptic('light');
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }

    const lines: string[] = [];
    for (const [section, items] of groupedSections) {
      if (items.length === 0) continue;
      lines.push(`${section}.`);
      for (const t of items) {
        const etat = t.statut === 'fait' ? 'terminé' : 'à faire';
        const horaire = t.heure ? ` à ${t.heure}` : '';
        lines.push(`${t.titre}${horaire}, ${etat}.`);
      }
    }

    const spoken = speakText(
      lines.length > 0 ? lines.join(' ') : 'Aucune tâche prévue pour cette sélection.',
    );
    if (spoken) {
      setIsSpeaking(true);
      setTimeout(() => setIsSpeaking(false), Math.min(18000, Math.max(3000, lines.length * 2200)));
    }
  };

  const handleCheck = async (id: string) => {
    await triggerHaptic('medium');
    await onToggleTask(id);
  };

  const handleBack = async () => {
    stopSpeaking();
    await triggerHaptic('light');
    onBack();
  };

  return (
    <div className="flex h-full flex-col bg-[#F7F7F5] select-none">
      {/* En-tête sombre haute lisibilité fidèle à la maquette */}
      <header className="flex items-center justify-between bg-[#2D3436] px-4 py-4 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            aria-label="Retour à l'accueil"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 active:scale-95 transition-transform"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-2xl font-bold tracking-tight">Planning</h1>
        </div>

        <button
          type="button"
          onClick={handleToggleAudio}
          aria-label={isSpeaking ? 'Arrêter la lecture audio' : 'Lire le planning à voix haute'}
          className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors active:scale-95 ${
            isSpeaking ? 'bg-[#2E7D32] text-white' : 'bg-white/10 text-white hover:bg-white/20'
          }`}
        >
          {isSpeaking ? <VolumeX className="h-6 w-6" /> : <Volume2 className="h-6 w-6" />}
        </button>
      </header>

      {/* Contenu défilable */}
      <main className="flex-1 overflow-y-auto px-5 pb-8 pt-5">
        {/* Trois filtres en pilules : Jour, Endroit, Activité */}
        <div className="grid grid-cols-3 gap-2.5 mb-5">
          {FILTER_PILLS.map((pill) => {
            const isActive = activeFilter === pill;
            return (
              <button
                key={pill}
                type="button"
                onClick={async () => {
                  await triggerHaptic('light');
                  setActiveFilter(pill);
                }}
                className={`h-11 rounded-full text-[15px] font-semibold transition-all active:scale-95 ${
                  isActive
                    ? 'bg-[#0F2537] text-white shadow-sm'
                    : 'border border-[#2D3436]/40 bg-[#F7F7F5] text-[#2D3436]'
                }`}
              >
                {pill}
              </button>
            );
          })}
        </div>

        {/* Sous-sélecteur des 7 jours quand le filtre Jour est actif */}
        {activeFilter === 'Jour' && (
          <div className="mb-5 flex items-center justify-between rounded-full bg-[#EAEAE6] p-1">
            {JOURS_SEMAINE.map((day) => {
              const active = day === selectedDay;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={async () => {
                    await triggerHaptic('light');
                    setSelectedDay(day);
                  }}
                  className={`flex-1 rounded-full py-1.5 text-xs font-semibold transition-colors ${
                    active ? 'bg-[#0F2537] text-white' : 'text-[#2D3436]'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
        )}

        {/* Listes groupées en cartes blanches épurées */}
        <div className="space-y-6">
          {groupedSections.map(([sectionTitle, items]) => (
            <section key={sectionTitle} className="space-y-3">
              <h2 className="text-lg font-semibold text-[#2D3436]">{sectionTitle}</h2>

              {items.length === 0 ? (
                <div className="rounded-2xl bg-white px-5 py-6 text-center text-sm text-[#636E72] shadow-card">
                  Aucune tâche prévue pour ce filtre.
                </div>
              ) : (
                <div className="space-y-3">
                  {items.map((tache) => {
                    const isDone = tache.statut === 'fait';
                    const rightLabel =
                      tache.heure ||
                      (tache.montant_dzd ? `${tache.montant_dzd.toLocaleString('fr-DZ')} DA` : '') ||
                      tache.lieu_personnalise ||
                      tache.activite;

                    return (
                      <button
                        key={tache.id}
                        type="button"
                        onClick={() => handleCheck(tache.id)}
                        className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-4 text-left shadow-card transition-transform active:scale-[0.99]"
                      >
                        <div className="flex min-w-0 items-center gap-3.5">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-2 transition-colors ${
                              isDone
                                ? 'border-[#0F2537] bg-[#0F2537] text-white'
                                : 'border-[#2D3436]/70 bg-white'
                            }`}
                          >
                            {isDone && <Check className="h-4 w-4 stroke-[3]" />}
                          </span>

                          <div className="min-w-0">
                            <p
                              className={`text-[17px] font-semibold leading-snug ${
                                isDone ? 'text-[#636E72] line-through' : 'text-[#2D3436]'
                              }`}
                            >
                              {tache.titre}
                            </p>
                            {(tache.lieu_personnalise || tache.montant_dzd) && (
                              <p className="mt-0.5 text-xs font-medium text-[#636E72]">
                                {[
                                  tache.lieu_personnalise,
                                  tache.montant_dzd
                                    ? `${tache.montant_dzd.toLocaleString('fr-DZ')} DZD`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                        </div>

                        {rightLabel && (
                          <span className="shrink-0 text-sm font-semibold text-[#0F2537]/80">
                            {rightLabel}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          ))}

          {/* File d'attente vocale hors-ligne (écoutable dans le Planning) */}
          {offlineAudioQueue.length > 0 && (
            <section className="space-y-3 pt-2">
              <h2 className="text-lg font-semibold text-[#2D3436]">
                Mémos vocaux en attente ({offlineAudioQueue.length})
              </h2>
              <div className="space-y-2.5">
                {offlineAudioQueue.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 shadow-card"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#2D3436]">
                        {entry.transcription || 'Enregistrement vocal hors-ligne'}
                      </p>
                      <p className="text-xs text-[#636E72]">
                        {Math.max(1, Math.round(entry.duree_ms / 1000))} s · Traitement auto dès retour réseau
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onPlayAudioNote(entry)}
                      aria-label="Écouter le mémo vocal"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F2537] text-white active:scale-95"
                    >
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
};
