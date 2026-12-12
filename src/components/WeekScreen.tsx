import React from 'react';
import { ArrowLeft, ChevronRight, Repeat } from 'lucide-react';
import type { Tache } from '../types/models';
import {
  JOURS_COMPLETS,
  MOIS_FR,
  getJourSemaineFromDate,
  getRelativeDayLabel,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  toIsoDate,
} from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';

interface WeekScreenProps {
  taches: Tache[];
  onSelectDate: (isoDate: string) => void;
  onBack: () => void;
}

export const WeekScreen: React.FC<WeekScreenProps> = ({
  taches,
  onSelectDate,
  onBack,
}) => {
  const weekDates = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + index - 3);
    return date;
  });
  const todayIso = toIsoDate(new Date());

  return (
    <div className="flex h-full flex-col bg-[#F7F7F5] select-none">
      {/* En-tête */}
      <header className="flex items-center justify-between bg-[#0F2537] px-4 py-4 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onBack();
            }}
            aria-label="Retour à l'accueil"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Ma Semaine</h1>
            <p className="text-xs text-white/75">7 jours glissants (3 avant, aujourd’hui, 3 après)</p>
          </div>
        </div>
      </header>

      {/* Liste des 7 jours */}
      <main className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5">
        {weekDates.map((d) => {
          const iso = toIsoDate(d);
          const jourCourt = getJourSemaineFromDate(d);
          const jourComplet = JOURS_COMPLETS[jourCourt];
          const relative = getRelativeDayLabel(iso);
          const isToday = iso === todayIso;

          const dayTasks = taches.filter((t) => isTaskActiveOnDate(t, iso));
          const pendingCount = dayTasks.filter((t) => !isTaskDoneOnDate(t, iso)).length;
          const hasRoutine = dayTasks.some((t) => t.frequence === 'quotidien');

          return (
            <button
              key={iso}
              type="button"
              onClick={async () => {
                await triggerHaptic('light');
                onSelectDate(iso);
              }}
              className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left shadow-card transition-transform active:scale-[0.99] ${
                isToday
                  ? 'border-[#0F2537] bg-white ring-1 ring-[#0F2537]/15'
                  : 'border-stone-200/70 bg-white'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                {/* Pastille numéro de date */}
                <div
                  className={`flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-2xl font-extrabold ${
                    isToday
                      ? 'bg-[#0F2537] text-white'
                      : 'bg-[#F7F7F5] text-[#0F2537]'
                  }`}
                >
                  <span className="text-[10px] uppercase leading-none opacity-80">
                    {jourCourt}
                  </span>
                  <span className="mt-0.5 text-lg leading-none">{d.getDate()}</span>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-[#2D3436]">
                      {jourComplet} {d.getDate()} {MOIS_FR[d.getMonth()]}
                    </span>
                    {relative && (
                      <span className="rounded-full bg-[#DDF3E4] px-2 py-0.5 text-[11px] font-bold text-[#2E7D32]">
                        {relative}
                      </span>
                    )}
                  </div>

                  {dayTasks.length === 0 ? (
                    <p className="mt-0.5 text-xs text-[#636E72]">Journée libre</p>
                  ) : (
                    <div className="mt-1 flex items-center gap-2 text-xs font-semibold text-[#0F2537]">
                      <span className="h-2 w-2 rounded-full bg-sky-600" />
                      <span>
                        {dayTasks.length} tâche{dayTasks.length > 1 ? 's' : ''}
                        {pendingCount > 0 ? ` (${pendingCount} à faire)` : ' (tout fait)'}
                      </span>
                      {hasRoutine && <Repeat className="h-3.5 w-3.5 text-[#636E72]" />}
                    </div>
                  )}
                </div>
              </div>

              <ChevronRight className="h-5 w-5 shrink-0 text-[#636E72]" />
            </button>
          );
        })}
      </main>
    </div>
  );
};
