import React, { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarDays,
  Check,
  Clock,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Compass,
  Mic,
  Moon,
  Navigation,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  Wand2,
  WifiOff,
  Wind,
} from 'lucide-react';
import type { FileAudio, Lieu, Tache } from '../types/models';
import type { ExtractedTaskPayload } from '../services/aiRouter';
import type { GeoAlertEvent } from '../services/geoRadarService';
import type { WeatherIconKind, WeatherSnapshot } from '../services/weatherService';
import {
  formatFrenchFullDate,
  formatHourFromIsoTimestamp,
  getDaylightTintClass,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  normalizeHeureForSort,
  toIsoDate,
} from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';

interface HomeScreenProps {
  currentCity: string;
  lieux: Lieu[];
  taches: Tache[];
  audioList: FileAudio[];
  weather: WeatherSnapshot | null;
  isLocatingGps: boolean;
  isRestMode: boolean;
  isOnline: boolean;
  toastMessage: string | null;
  flashTask: ExtractedTaskPayload | null;
  geoAlert: GeoAlertEvent | null;
  onRefreshGps: () => Promise<void>;
  onChangeCity: (city: string) => void;
  onSyncNow: () => Promise<void>;
  onOpenTechMenu: () => void;
  onToggleTaskForToday: (id: string) => Promise<void>;
  onEditTask: (task: Tache) => void;
  onPlayAudio: (entry: FileAudio) => void;
  onConvertAudioToTask: (entry: FileAudio) => Promise<void>;
  onDeleteAudio: (id: string) => Promise<void>;
  onOpenWeek: () => void;
  onOpenMonth: () => void;
  onOpenCreate: () => void;
  onOpenBilan: () => void;
  onToggleRestMode: () => void;
  onCancelFlashTask: () => void;
  onDismissGeoAlert: () => void;
}

function WeatherGlyph({ icon }: { icon: WeatherIconKind }) {
  switch (icon) {
    case 'sun':
      return <Sun className="h-9 w-9 text-amber-500" />;
    case 'partly-cloudy':
      return <CloudSun className="h-9 w-9 text-amber-500" />;
    case 'cloudy':
      return <Cloud className="h-9 w-9 text-slate-500" />;
    case 'fog':
      return <CloudFog className="h-9 w-9 text-slate-500" />;
    case 'rain':
      return <CloudRain className="h-9 w-9 text-sky-600" />;
    case 'storm':
      return <CloudLightning className="h-9 w-9 text-indigo-700" />;
    case 'snow':
      return <Snowflake className="h-9 w-9 text-sky-500" />;
  }
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  currentCity,
  lieux,
  taches,
  audioList,
  weather,
  isLocatingGps,
  isRestMode,
  isOnline,
  toastMessage,
  flashTask,
  geoAlert,
  onRefreshGps,
  onChangeCity,
  onSyncNow,
  onOpenTechMenu,
  onToggleTaskForToday,
  onEditTask,
  onPlayAudio,
  onConvertAudioToTask,
  onDeleteAudio,
  onOpenWeek,
  onOpenMonth,
  onOpenCreate,
  onOpenBilan,
  onToggleRestMode,
  onCancelFlashTask,
  onDismissGeoAlert,
}) => {
  const [isSyncing, setIsSyncing] = useState(false);
  const [showCityPicker, setShowCityPicker] = useState(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = useMemo(() => new Date(), []);
  const todayIso = toIsoDate(today);
  const tintClass = getDaylightTintClass();

  const todayTasks = useMemo(() => {
    return taches
      .filter((t) => isTaskActiveOnDate(t, todayIso))
      .sort((a, b) => normalizeHeureForSort(a.heure).localeCompare(normalizeHeureForSort(b.heure)));
  }, [taches, todayIso]);

  const doneCount = todayTasks.filter((t) => isTaskDoneOnDate(t, todayIso)).length;
  const progressPct = todayTasks.length > 0 ? Math.round((doneCount / todayTasks.length) * 100) : 0;

  const nextReminder = useMemo(() => {
    return todayTasks.find((t) => !isTaskDoneOnDate(t, todayIso)) ?? null;
  }, [todayTasks, todayIso]);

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

  const handleSyncPress = async () => {
    await triggerHaptic('light');
    setIsSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setTimeout(() => setIsSyncing(false), 600);
    }
  };

  const handleGpsPress = async () => {
    await triggerHaptic('medium');
    await onRefreshGps();
  };

  const flashLocation = flashTask
    ? flashTask.lieu_personnalise || flashTask.lieu_wilaya
    : '';

  return (
    <div
      className={`flex h-full flex-col bg-gradient-to-b ${tintClass} text-[#2D3436] select-none`}
    >
      {/* Zone défilable principale (En-tête + Météo + Focus + Tâches + Audios) */}
      <div className="flex-1 overflow-y-auto px-4 pb-4 pt-3 space-y-3.5">
        {/* EN-TÊTE GPS EN DIRECT (appui long 3s -> Menu Technique caché) */}
        <header
          onPointerDown={startHeaderLongPress}
          onPointerUp={clearHeaderLongPress}
          onPointerLeave={clearHeaderLongPress}
          onPointerCancel={clearHeaderLongPress}
          className="flex items-center justify-between pt-1"
        >
          <div className="flex items-center gap-1.5">
            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EAEAE6] px-2.5 py-1 text-xs font-semibold text-[#2D3436]">
                <WifiOff className="h-3.5 w-3.5" />
                Hors-ligne
              </span>
            )}
            {toastMessage && (
              <span className="inline-flex items-center rounded-full bg-[#0F2537] px-3 py-1 text-xs font-semibold text-white shadow-sm">
                {toastMessage}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleGpsPress}
              aria-label="Actualiser la position GPS"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0F2537] shadow-sm active:scale-95 transition-transform"
            >
              <Navigation
                className={`h-4 w-4 stroke-[2.2] ${isLocatingGps ? 'animate-pulse text-[#2E7D32]' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={handleSyncPress}
              aria-label="Synchroniser"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#2D3436] shadow-sm active:scale-95 transition-transform"
            >
              <RefreshCw
                className={`h-4 w-4 stroke-[2] ${isSyncing ? 'animate-spin text-[#0F2537]' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={() => setShowCityPicker((prev) => !prev)}
              className="rounded-full bg-white px-3.5 py-1.5 text-sm font-bold text-[#0F2537] shadow-sm active:scale-95 transition-transform"
            >
              {currentCity}
            </button>
          </div>
        </header>

        {/* Sélecteur manuel des 58 wilayas & communes en secours */}
        {showCityPicker && (
          <div className="rounded-2xl border border-stone-200 bg-white p-3 shadow-card">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#636E72]">
                Choisir une wilaya ({lieux.length} lieux)
              </span>
              <button
                type="button"
                onClick={() => setShowCityPicker(false)}
                className="text-xs font-bold text-[#0F2537]"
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
                    className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-semibold ${
                      active
                        ? 'bg-[#0F2537] text-white'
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

        {/* Bandeau calme Mode Repos */}
        {isRestMode && (
          <div
            role="status"
            className="flex items-center justify-between rounded-2xl border border-[#0F2537]/15 bg-[#0F2537]/10 px-4 py-3 text-[#0F2537]"
          >
            <div className="flex items-center gap-2.5">
              <Moon className="h-5 w-5 shrink-0" />
              <div>
                <p className="text-sm font-bold leading-tight">Mode Repos activé</p>
                <p className="text-xs text-[#2D3436]/80">
                  Toutes les alertes et notifications quotidiennes sont coupées.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleRestMode}
              className="rounded-full bg-[#0F2537] px-3 py-1.5 text-xs font-bold text-white"
            >
              Reprendre
            </button>
          </div>
        )}

        {/* Validation éclair 3 secondes */}
        {flashTask && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-2xl bg-[#0F2537] px-4 py-3 text-white shadow-card"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {flashTask.frequence === 'quotidien' ? 'Routine' : flashTask.activite} :{' '}
                {flashTask.titre}
                {flashTask.heure ? ` (${flashTask.heure})` : ''}
                {flashLocation ? ` — ${flashLocation}` : ''}
              </p>
              <p className="text-xs text-white/75">Validation automatique dans 3 s…</p>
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

        {/* Alerte approche GPS */}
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
                className="text-xs font-bold text-[#636E72]"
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
          </div>
        )}

        {/* SOMMET — Carte Météo & Vent en direct (Open-Meteo + boussole orientée) */}
        <section className="rounded-3xl bg-white p-4 shadow-card border border-stone-200/70">
          {weather ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F7F7F5]">
                  <WeatherGlyph icon={weather.icon} />
                </div>
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-extrabold text-[#0F2537]">
                      {weather.temperatureC}°C
                    </span>
                    <span className="text-sm font-semibold text-[#2D3436]">
                      {weather.label}
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-[#636E72]">
                    {weather.city} · Relevé {formatHourFromIsoTimestamp(weather.updatedAt)}
                    {weather.fromCache ? ' (cache hors-ligne)' : ''}
                  </p>
                </div>
              </div>

              {/* Boussole de direction exacte du vent + vitesse km/h */}
              <div className="flex flex-col items-center rounded-2xl bg-[#F7F7F5] px-3 py-2">
                <div className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#0F2537]/20 bg-white">
                  <Compass className="h-8 w-8 text-[#0F2537]/15" />
                  <span
                    aria-label={`Direction du vent ${weather.windCardinal}`}
                    className="absolute text-[#0F2537] transition-transform duration-500"
                    style={{ transform: `rotate(${weather.windDirectionDeg}deg)` }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2L16.5 19L12 15.5L7.5 19L12 2Z" />
                    </svg>
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1 text-[11px] font-bold text-[#0F2537]">
                  <Wind className="h-3 w-3" />
                  <span>
                    {weather.windSpeedKmh} km/h {weather.windCardinal}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between text-xs font-medium text-[#636E72]">
              <span>Météo locale en cours de chargement…</span>
              <span>{currentCity}</span>
            </div>
          )}
        </section>

        {/* CENTRE — Date exacte du jour + barre de progression douce */}
        <section className="rounded-3xl bg-white p-4 shadow-card border border-stone-200/70 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DDF3E4] px-2.5 py-0.5 text-[11px] font-bold text-[#2E7D32]">
                Aujourd’hui
              </span>
              <h1 className="mt-1 text-xl font-extrabold tracking-tight text-[#0F2537]">
                {formatFrenchFullDate(today)}
              </h1>
            </div>
            <span className="text-xs font-bold text-[#0F2537]">
              {doneCount}/{todayTasks.length} fait{doneCount > 1 ? 's' : ''}
            </span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EAEAE6]">
            <div
              className="h-full rounded-full bg-[#2E7D32] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Carte Focus : Prochain rappel */}
          {nextReminder ? (
            <div className="rounded-2xl bg-[#0F2537] p-3.5 text-white">
              <div className="flex items-center justify-between text-[11px] font-semibold text-sky-200">
                <span className="inline-flex items-center gap-1 uppercase tracking-wider">
                  <Sparkles className="h-3.5 w-3.5" />
                  Prochain rappel
                </span>
                {nextReminder.heure && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-white">
                    <Clock className="h-3 w-3" />
                    {nextReminder.heure}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onEditTask(nextReminder)}
                className="mt-1.5 block w-full text-left"
              >
                <p className="text-base font-bold leading-snug">{nextReminder.titre}</p>
                <p className="mt-0.5 text-xs text-white/75">
                  {[
                    nextReminder.frequence === 'quotidien' ? 'Routine quotidienne' : nextReminder.activite,
                    nextReminder.lieu_personnalise || nextReminder.lieu_wilaya,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </button>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#DDF3E4]/70 px-4 py-3 text-sm font-semibold text-[#2E7D32]">
              Bravo ! Toutes vos tâches du jour sont accomplies.
            </div>
          )}
        </section>

        {/* Liste épurée des tâches & routines d'aujourd'hui */}
        <section className="space-y-2.5">
          <h2 className="px-1 text-sm font-bold uppercase tracking-wider text-[#636E72]">
            Programme d’aujourd’hui ({todayTasks.length})
          </h2>

          {todayTasks.length === 0 ? (
            <div className="rounded-2xl bg-white px-4 py-5 text-center text-sm text-[#636E72] shadow-card">
              Aucun rappel prévu aujourd’hui. Appuyez sur <strong>+ Créer</strong> pour en ajouter.
            </div>
          ) : (
            <div className="space-y-2">
              {todayTasks.map((tache) => {
                const isDone = isTaskDoneOnDate(tache, todayIso);
                return (
                  <div
                    key={tache.id}
                    className="flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3.5 shadow-card border border-stone-200/60"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await triggerHaptic('medium');
                        await onToggleTaskForToday(tache.id);
                      }}
                      aria-label={isDone ? 'Décocher la tâche' : 'Cocher la tâche'}
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 transition-colors active:scale-90 ${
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
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[#636E72]">
                          {tache.frequence === 'quotidien' && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#0F2537]/10 px-2 py-0.5 font-bold text-[#0F2537]">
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

        {/* Section Messages vocaux enregistrés (X) */}
        {audioList.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-1.5 px-1 text-sm font-bold uppercase tracking-wider text-[#636E72]">
              <Mic className="h-4 w-4 text-[#0F2537]" />
              Messages vocaux enregistrés ({audioList.length})
            </h2>

            <div className="space-y-2">
              {audioList.map((entry) => (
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
                      className="inline-flex items-center gap-1 rounded-xl bg-[#0F2537] px-3 py-1.5 text-xs font-bold text-white active:scale-95"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Écouter
                    </button>

                    <button
                      type="button"
                      onClick={() => onConvertAudioToTask(entry)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#DDF3E4] px-3 py-1.5 text-xs font-bold text-[#2E7D32] active:scale-95"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Convertir en tâche
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteAudio(entry.id)}
                      className="ml-auto inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 active:scale-95"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Supprimer
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* BAS — Pavé de boutons sculptés en relief 3D (avec safe-area Android) */}
      <footer
        className="border-t border-stone-200/80 bg-[#F7F7F5]/95 px-4 pt-3 pb-4 backdrop-blur-sm space-y-2.5"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        {/* Ligne 1 : Semaine | Mois | + Créer (boutons 3D sculptés) */}
        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onOpenWeek();
            }}
            className="flex h-13 items-center justify-center gap-1.5 rounded-2xl border border-stone-300 border-b-4 border-b-[#0F2537]/40 bg-white py-3 text-sm font-extrabold text-[#0F2537] shadow-md transition-all active:translate-y-[2px] active:border-b-2"
          >
            <CalendarDays className="h-4 w-4" />
            <span>Semaine</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onOpenMonth();
            }}
            className="flex h-13 items-center justify-center gap-1.5 rounded-2xl border border-stone-300 border-b-4 border-b-[#0F2537]/40 bg-white py-3 text-sm font-extrabold text-[#0F2537] shadow-md transition-all active:translate-y-[2px] active:border-b-2"
          >
            <Calendar className="h-4 w-4" />
            <span>Mois</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onOpenCreate();
            }}
            className="flex h-13 items-center justify-center gap-1 rounded-2xl border border-[#1B5E20] border-b-4 border-b-[#1B5E20] bg-[#2E7D32] py-3 text-sm font-extrabold text-white shadow-md transition-all active:translate-y-[2px] active:border-b-2"
          >
            <Plus className="h-4 w-4 stroke-[3]" />
            <span>Créer</span>
          </button>
        </div>

        {/* Ligne 2 : Bilan | Repos */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onOpenBilan();
            }}
            className="flex h-12 items-center justify-center rounded-2xl border-b-4 border-b-[#071420] bg-[#0F2537] text-base font-bold text-white shadow-md transition-all active:translate-y-[2px] active:border-b-2"
          >
            Bilan
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onToggleRestMode();
            }}
            className={`flex h-12 items-center justify-center rounded-2xl border-b-4 text-base font-bold text-white shadow-md transition-all active:translate-y-[2px] active:border-b-2 ${
              isRestMode
                ? 'border-b-[#1B5E20] bg-[#2E7D32]'
                : 'border-b-[#2D3436] bg-[#4D4F4E]'
            }`}
          >
            {isRestMode ? 'Repos actif' : 'Repos'}
          </button>
        </div>
      </footer>
    </div>
  );
};
