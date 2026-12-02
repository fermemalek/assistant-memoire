import React, { useMemo } from 'react';
import {
  ArrowLeft,
  Check,
  Mic,
  Play,
  Plus,
  Repeat,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { FileAudio, Tache } from '../types/models';
import {
  formatFrenchFullDate,
  formatHourFromIsoTimestamp,
  getRelativeDayLabel,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  normalizeHeureForSort,
  parseIsoDate,
  toIsoDate,
} from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';

interface DayFullScreenProps {
  isoDate: string;
  backLabel: string;
  taches: Tache[];
  audioList: FileAudio[];
  onBack: () => void;
  onAddForDay: (isoDate: string) => void;
  onToggleTaskForDate: (id: string, isoDate: string) => Promise<void>;
  onEditTask: (task: Tache) => void;
  onPlayAudio: (entry: FileAudio) => void;
  onConvertAudioToTask: (entry: FileAudio) => Promise<void>;
  onDeleteAudio: (id: string) => Promise<void>;
}

export const DayFullScreen: React.FC<DayFullScreenProps> = ({
  isoDate,
  backLabel,
  taches,
  audioList,
  onBack,
  onAddForDay,
  onToggleTaskForDate,
  onEditTask,
  onPlayAudio,
  onConvertAudioToTask,
  onDeleteAudio,
}) => {
  const dateObj = useMemo(() => parseIsoDate(isoDate), [isoDate]);
  const relative = getRelativeDayLabel(isoDate);

  const dayTasks = useMemo(() => {
    return taches
      .filter((t) => isTaskActiveOnDate(t, isoDate))
      .sort((a, b) => normalizeHeureForSort(a.heure).localeCompare(normalizeHeureForSort(b.heure)));
  }, [taches, isoDate]);

  const dayAudios = useMemo(() => {
    return audioList.filter((a) => {
      try {
        return toIsoDate(new Date(a.cree_le)) === isoDate;
      } catch {
        return false;
      }
    });
  }, [audioList, isoDate]);

  return (
    <div className="flex h-full flex-col bg-[#F7F7F5] select-none">
      {/* En-tête plein écran avec [ ← Calendrier ] et [ + Ajouter / Remarque ] */}
      <header className="bg-[#0F2537] px-4 py-4 text-white shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onBack();
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs font-bold text-white active:scale-95"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{backLabel}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onAddForDay(isoDate);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#2E7D32] px-3.5 py-2 text-xs font-bold text-white shadow-sm active:scale-95"
          >
            <Plus className="h-4 w-4 stroke-[2.6]" />
            <span>Ajouter / Remarque</span>
          </button>
        </div>

        <div>
          {relative && (
            <span className="inline-block rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-200">
              {relative}
            </span>
          )}
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight">
            {formatFrenchFullDate(dateObj)}
          </h1>
        </div>
      </header>

      {/* Contenu complet de la journée */}
      <main className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
        {/* Tâches et routines du jour */}
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-[#636E72]">
            Routines & tâches ({dayTasks.length})
          </h2>

          {dayTasks.length === 0 ? (
            <div className="rounded-2xl bg-white px-5 py-7 text-center text-sm text-[#636E72] shadow-card">
              Aucune tâche ou routine prévue ce jour.
            </div>
          ) : (
            <div className="space-y-2.5">
              {dayTasks.map((tache) => {
                const isDone = isTaskDoneOnDate(tache, isoDate);
                return (
                  <div
                    key={tache.id}
                    className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3.5 shadow-card border border-stone-200/60"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await triggerHaptic('medium');
                        await onToggleTaskForDate(tache.id, isoDate);
                      }}
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 transition-colors ${
                        isDone
                          ? 'border-[#2E7D32] bg-[#2E7D32] text-white'
                          : 'border-[#0F2537]/50 bg-white'
                      }`}
                    >
                      {isDone && <Check className="h-4 w-4 stroke-[3]" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => onEditTask(tache)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <div className="min-w-0">
                        <p
                          className={`text-[15px] font-bold leading-snug ${
                            isDone ? 'text-[#636E72] line-through' : 'text-[#2D3436]'
                          }`}
                        >
                          {tache.titre}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#636E72]">
                          {tache.frequence === 'quotidien' && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#0F2537]/10 px-2 py-0.5 text-[11px] font-bold text-[#0F2537]">
                              <Repeat className="h-3 w-3" />
                              Quotidien
                            </span>
                          )}
                          <span>{tache.lieu_personnalise || tache.lieu_wilaya}</span>
                          {tache.montant_dzd && (
                            <span>· {tache.montant_dzd.toLocaleString('fr-DZ')} DA</span>
                          )}
                        </div>
                      </div>

                      {tache.heure && (
                        <span className="shrink-0 rounded-lg bg-[#F7F7F5] px-2 py-1 text-xs font-bold text-[#0F2537]">
                          {tache.heure}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Audios du jour */}
        <section className="space-y-2.5">
          <h2 className="flex items-center gap-1.5 px-1 text-xs font-bold uppercase tracking-wider text-[#636E72]">
            <Mic className="h-4 w-4 text-[#0F2537]" />
            Audios du jour ({dayAudios.length})
          </h2>

          {dayAudios.length === 0 ? (
            <div className="rounded-2xl bg-white px-4 py-4 text-xs text-[#636E72] shadow-card">
              Aucun message vocal enregistré à cette date.
            </div>
          ) : (
            <div className="space-y-2">
              {dayAudios.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-2xl bg-white p-3.5 shadow-card border border-stone-200/60 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-[#2D3436]">
                      {entry.transcription || 'Message vocal enregistré'}
                    </p>
                    <span className="shrink-0 text-xs font-bold text-[#636E72]">
                      {formatHourFromIsoTimestamp(entry.cree_le)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlayAudio(entry)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#0F2537] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Écouter
                    </button>
                    <button
                      type="button"
                      onClick={() => onConvertAudioToTask(entry)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#DDF3E4] px-3 py-1.5 text-xs font-bold text-[#2E7D32]"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Convertir en tâche
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteAudio(entry.id)}
                      className="ml-auto inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Supprimer
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
