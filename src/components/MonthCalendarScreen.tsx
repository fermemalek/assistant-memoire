import React, { useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { JOURS_SEMAINE, type Tache } from '../types/models';
import {
  MOIS_FR,
  getMonthGrid,
  isTaskActiveOnDate,
  toIsoDate,
} from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';

interface MonthCalendarScreenProps {
  taches: Tache[];
  onSelectDate: (isoDate: string) => void;
  onBack: () => void;
}

export const MonthCalendarScreen: React.FC<MonthCalendarScreenProps> = ({
  taches,
  onSelectDate,
  onBack,
}) => {
  const now = new Date();
  const todayIso = toIsoDate(now);
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth()); // 0..11

  const gridCells = useMemo(
    () => getMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const handlePrevMonth = async () => {
    await triggerHaptic('light');
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = async () => {
    await triggerHaptic('light');
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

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
          <h1 className="text-xl font-bold tracking-tight">Calendrier du mois</h1>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
        {/* Sélecteur de mois centré encadré de [ < ] et [ > ] */}
        <div className="flex items-center justify-between rounded-2xl bg-white px-3 py-3 shadow-card">
          <button
            type="button"
            onClick={handlePrevMonth}
            aria-label="Mois précédent"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F7F7F5] text-[#0F2537] active:scale-90"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>

          <h2 className="text-xl font-extrabold text-[#0F2537]">
            {MOIS_FR[viewMonth]} {viewYear}
          </h2>

          <button
            type="button"
            onClick={handleNextMonth}
            aria-label="Mois suivant"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F7F7F5] text-[#0F2537] active:scale-90"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </div>

        {/* Grille mensuelle Lundi -> Dimanche */}
        <div className="rounded-3xl bg-white p-4 shadow-card">
          <div className="mb-3 grid grid-cols-7 gap-1 text-center">
            {JOURS_SEMAINE.map((j) => (
              <span
                key={j}
                className="text-xs font-extrabold uppercase tracking-wide text-[#636E72]"
              >
                {j}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {gridCells.map((cellDate, idx) => {
              if (!cellDate) {
                return <div key={`empty-${idx}`} className="h-12" />;
              }

              const iso = toIsoDate(cellDate);
              const isToday = iso === todayIso;
              const hasActivity = taches.some((t) => isTaskActiveOnDate(t, iso));

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={async () => {
                    await triggerHaptic('light');
                    onSelectDate(iso);
                  }}
                  className={`flex h-12 flex-col items-center justify-center rounded-2xl text-sm font-bold transition-transform active:scale-90 ${
                    isToday
                      ? 'bg-[#0F2537] text-white shadow-sm'
                      : 'bg-[#F7F7F5]/70 text-[#2D3436] hover:bg-[#EAEAE6]'
                  }`}
                >
                  <span>{cellDate.getDate()}</span>
                  {hasActivity && (
                    <span
                      aria-label="Tâche ou routine prévue"
                      className={`mt-1 h-1.5 w-1.5 rounded-full ${
                        isToday ? 'bg-sky-300' : 'bg-sky-600'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-center text-xs font-medium text-[#636E72]">
          Touchez un jour pour ouvrir son programme complet en plein écran.
        </p>
      </main>
    </div>
  );
};
