import React, { useRef, useState } from 'react';
import { Mic, Navigation, RefreshCw, Moon, WifiOff, Check } from 'lucide-react';
import { JOURS_SEMAINE, type JourSemaine, type Lieu, type Tache } from '../types/models';
import type { ExtractedTaskPayload } from '../services/aiRouter';
import type { GeoAlertEvent } from '../services/geoRadarService';
import { triggerHaptic } from '../utils/haptics';

interface HomeScreenProps {
  selectedDay: JourSemaine;
  currentCity: string;
  lieux: Lieu[];
  taches: Tache[];
  isRestMode: boolean;
  isOnline: boolean;
  audioQueueCount: number;
  isRecording: boolean;
  voiceStatusMessage: string | null;
  flashTask: ExtractedTaskPayload | null;
  geoAlert: GeoAlertEvent | null;
  onSelectDay: (day: JourSemaine) => void;
  onOpenBilan: () => void;
  onToggleRestMode: () => void;
  onChangeCity: (city: string) => void;
  onToggleMicRecording: () => Promise<void>;
  onCancelFlashTask: () => void;
  onDismissGeoAlert: () => void;
  onSyncNow: () => Promise<void>;
  onOpenTechMenu: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  selectedDay,
  currentCity,
  lieux,
  taches,
  isRestMode,
  isOnline,
  audioQueueCount,
  isRecording,
  voiceStatusMessage,
  flashTask,
  geoAlert,
  onSelectDay,
  onOpenBilan,
  onToggleRestMode,
  onChangeCity,
  onToggleMicRecording,
  onCancelFlashTask,
  onDismissGeoAlert,
  onSyncNow,
  onOpenTechMenu,
}) => {
  const [isSyncing, setIsSyncing] = useState(false);
  const [showCityPicker, setShowCityPicker] = useState(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const daysWithTasks = new Set<JourSemaine>(
    taches.filter((t) => t.statut !== 'fait').map((t) => t.jour_semaine),
  );

  const startHeaderLongPress = () => {
    clearHeaderLongPress();
    longPressTimerRef.current = setTimeout(async () => {
      await triggerHaptic('heavy');
      onOpenTechMenu();
    }, 3000);
  };

  const clearHeaderLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleMicPress = async () => {
    await triggerHaptic('heavy');
    await onToggleMicRecording();
  };

  const handleSyncPress = async () => {
    await triggerHaptic('light');
    setIsSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setTimeout(() => setIsSyncing(false), 600);
    }
  };

  const handleDayClick = async (day: JourSemaine) => {
    await triggerHaptic('light');
    onSelectDay(day);
  };

  const handleBilanClick = async () => {
    await triggerHaptic('medium');
    onOpenBilan();
  };

  const handleRestClick = async () => {
    await triggerHaptic('medium');
    onToggleRestMode();
  };

  const flashLocation = flashTask
    ? flashTask.lieu_personnalise || flashTask.lieu_wilaya
    : '';

  return (
    <div className="flex h-full flex-col justify-between bg-[#F7F7F5] px-5 pb-7 pt-4 select-none">
      {/* Zone haute : Barre d'état sobre (appui long 3s = menu technique caché) + Bandeaux + Semaine */}
      <div className="space-y-4">
        {/* Barre d'état sobre en haut */}
        <header
          onPointerDown={startHeaderLongPress}
          onPointerUp={clearHeaderLongPress}
          onPointerLeave={clearHeaderLongPress}
          onPointerCancel={clearHeaderLongPress}
          className="flex items-center justify-between pt-1"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#636E72]">
            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EAEAE6] px-2.5 py-1 text-[#2D3436]">
                <WifiOff className="h-3.5 w-3.5" />
                Hors-ligne
              </span>
            )}
            {audioQueueCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EAEAE6] px-2.5 py-1 text-[#0F2537]">
                {audioQueueCount} audio
              </span>
            )}
          </div>

          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => setShowCityPicker((prev) => !prev)}
              aria-label="Position GPS actuelle"
              className="flex items-center gap-1.5 rounded-full p-1.5 text-[#0F2537] active:scale-95 transition-transform"
            >
              <Navigation className="h-5 w-5 stroke-[2.1]" />
            </button>

            <button
              type="button"
              onClick={handleSyncPress}
              aria-label="Synchronisation locale"
              className="rounded-full p-1.5 text-[#2D3436] active:scale-95 transition-transform"
            >
              <RefreshCw
                className={`h-5 w-5 stroke-[2] ${isSyncing ? 'animate-spin text-[#0F2537]' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={() => setShowCityPicker((prev) => !prev)}
              className="text-lg font-medium tracking-tight text-[#2D3436] hover:text-[#0F2537]"
            >
              {currentCity}
            </button>
          </div>
        </header>

        {/* Sélecteur rapide de wilaya / localité */}
        {showCityPicker && (
          <div className="rounded-2xl bg-white p-3 shadow-card border border-stone-200/80">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#636E72]">
                Localisation ({lieux.length} lieux Algérie)
              </span>
              <button
                type="button"
                onClick={() => setShowCityPicker(false)}
                className="text-xs font-semibold text-[#0F2537]"
              >
                Fermer
              </button>
            </div>
            <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
              {lieux.map((lieu) => {
                const active = lieu.nom === currentCity;
                return (
                  <button
                    key={lieu.id}
                    type="button"
                    onClick={() => {
                      onChangeCity(lieu.nom);
                      setShowCityPicker(false);
                    }}
                    className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm transition-colors ${
                      active
                        ? 'bg-[#0F2537] font-semibold text-white'
                        : 'bg-[#F7F7F5] text-[#2D3436] hover:bg-[#EAEAE6]'
                    }`}
                  >
                    <span className="truncate">
                      {lieu.code_wilaya} · {lieu.nom}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Bandeau calme quand le mode Repos est activé */}
        {isRestMode && (
          <div
            role="status"
            className="flex items-center justify-between rounded-2xl bg-[#0F2537]/10 px-4 py-3 text-[#0F2537] border border-[#0F2537]/15"
          >
            <div className="flex items-center gap-2.5">
              <Moon className="h-5 w-5 shrink-0 text-[#0F2537]" />
              <div>
                <p className="text-sm font-semibold leading-tight">Mode Repos activé</p>
                <p className="text-xs text-[#2D3436]/80">
                  Toutes les alertes et rappels sont en pause.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRestClick}
              className="rounded-full bg-[#0F2537] px-3 py-1.5 text-xs font-semibold text-white"
            >
              Reprendre
            </button>
          </div>
        )}

        {/* Bandeau de validation éclair 3 secondes sans friction */}
        {flashTask && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-2xl bg-[#0F2537] px-4 py-3 text-white shadow-card"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {flashTask.activite} : {flashTask.titre}
                {flashLocation ? ` — ${flashLocation}` : ''}
              </p>
              <p className="text-xs text-white/75">
                Validation automatique dans 3 s…
              </p>
            </div>
            <button
              type="button"
              onClick={onCancelFlashTask}
              className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#0F2537]"
            >
              Annuler
            </button>
          </div>
        )}

        {/* Alerte d'approche GPS (coupée automatiquement si mode Repos) */}
        {geoAlert && !isRestMode && (
          <div
            role="alert"
            className="rounded-2xl border border-[#0F2537]/20 bg-white px-4 py-3 shadow-card"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#0F2537]">
                Approche de {geoAlert.city} ({geoAlert.distanceMeters} m ·{' '}
                {geoAlert.ringtone === 'A' ? 'Sonnerie A' : 'Sonnerie B'})
              </p>
              <button
                type="button"
                onClick={onDismissGeoAlert}
                className="text-xs font-semibold text-[#636E72]"
              >
                OK
              </button>
            </div>
            <ul className="mt-1.5 space-y-1 text-xs text-[#2D3436]">
              {geoAlert.tasks.map((t) => (
                <li key={t.id} className="truncate font-medium">
                  • {t.titre}
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[11px] text-[#636E72]">
              {geoAlert.spokeAloud
                ? 'Écouteur privé détecté : briefing lu à voix haute.'
                : 'Mode vie privée : sonnerie seule (aucune lecture haut-parleur).'}
            </p>
          </div>
        )}

        {/* Barre horizontale des 7 jours cliquables */}
        <nav
          aria-label="Jours de la semaine"
          className="flex items-center justify-between rounded-full bg-[#EAEAE6] p-1.5"
        >
          {JOURS_SEMAINE.map((day) => {
            const isSelected = day === selectedDay;
            const hasTasks = daysWithTasks.has(day);
            return (
              <button
                key={day}
                type="button"
                onClick={() => handleDayClick(day)}
                className={`relative flex flex-1 flex-col items-center justify-center rounded-full py-2 text-sm font-medium transition-all active:scale-95 ${
                  isSelected
                    ? 'bg-[#0F2537] font-semibold text-white shadow-sm'
                    : 'text-[#2D3436] hover:bg-black/5'
                }`}
              >
                <span>{day}</span>
                {/* Petit point bleu indicateur sous les jours ayant des tâches prévues */}
                <span
                  aria-hidden="true"
                  className={`mt-0.5 h-1.5 w-1.5 rounded-full transition-opacity ${
                    hasTasks
                      ? isSelected
                        ? 'bg-sky-300 opacity-100'
                        : 'bg-[#0F2537] opacity-90'
                      : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </nav>
      </div>

      {/* Zone centrale : Grand bouton microphone circulaire avec anneaux concentriques */}
      <div className="flex flex-1 flex-col items-center justify-center">
        <div className="relative flex items-center justify-center">
          {/* Anneau externe */}
          <div
            className={`absolute h-64 w-64 rounded-full border-2 border-[#0F2537]/15 transition-transform duration-300 ${
              isRecording ? 'animate-mic-ring scale-105 border-[#0F2537]/30' : ''
            }`}
          />
          {/* Anneau intermédiaire */}
          <div
            className={`absolute h-52 w-52 rounded-full border-[3px] border-[#0F2537]/30 transition-transform duration-300 ${
              isRecording ? 'animate-mic-ring border-[#0F2537]/50' : ''
            }`}
          />
          {/* Anneau interne */}
          <div
            className={`absolute h-44 w-44 rounded-full border-[4px] border-[#0F2537]/75 bg-[#0F2537]/5 transition-transform duration-200 ${
              isRecording ? 'scale-105' : ''
            }`}
          />

          {/* Bouton microphone central */}
          <button
            type="button"
            onClick={handleMicPress}
            aria-label={isRecording ? "Arrêter l'enregistrement vocal" : 'Parler à votre assistant'}
            className={`relative z-10 flex h-36 w-36 items-center justify-center rounded-full text-white shadow-mic transition-all active:scale-95 ${
              isRecording ? 'bg-[#2E7D32] scale-105' : 'bg-[#0F2537]'
            }`}
          >
            <Mic className="h-16 w-16 stroke-[2]" />
          </button>
        </div>

        {/* Retour discret en cas d'enregistrement */}
        <div className="mt-10 min-h-[24px] text-center">
          {voiceStatusMessage && (
            <p className="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-[#0F2537] shadow-sm">
              {voiceStatusMessage}
            </p>
          )}
        </div>
      </div>

      {/* Zone basse : Deux boutons fixes côte à côte (Bilan et Repos) */}
      <footer className="grid grid-cols-2 gap-3.5">
        <button
          type="button"
          onClick={handleBilanClick}
          className="flex h-16 items-center justify-center rounded-2xl bg-[#0F2537] text-xl font-semibold text-white shadow-sm transition-transform active:scale-[0.98]"
        >
          Bilan
        </button>

        <button
          type="button"
          onClick={handleRestClick}
          className={`flex h-16 items-center justify-center gap-2 rounded-2xl text-xl font-semibold text-white shadow-sm transition-all active:scale-[0.98] ${
            isRestMode ? 'bg-[#2E7D32]' : 'bg-[#4D4F4E]'
          }`}
        >
          {isRestMode ? 'Repos actif' : 'Repos'}
        </button>
      </footer>
    </div>
  );
};
