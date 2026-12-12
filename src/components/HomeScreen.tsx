import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Compass,
  Edit3,
  Mic,
  Moon,
  NotebookPen,
  Navigation,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Snowflake,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Wand2,
  WifiOff,
} from 'lucide-react';
import type { FileAudio, Lieu, Remarque, Tache } from '../types/models';
import type { ExtractedTaskPayload } from '../services/aiRouter';
import type { GeoAlertEvent } from '../services/geoRadarService';
import {
  formatCompactWeatherTime,
  formatLocationAge,
  isWeatherStale,
  type LocationState,
  type WeatherIconKind,
  type WeatherSnapshot,
  type WeatherStatus,
} from '../services/weatherService';
import {
  formatFrenchFullDate,
  formatHourFromIsoTimestamp,
  formatTime24h,
  getDaylightTintClass,
  getTaskTemporalStatus,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  normalizeHeureForSort,
  partitionTodayTasks,
  toIsoDate,
} from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';
import { APP_VERSION_LABEL } from '../version';
import type { WebAlarmPopup } from '../services/notificationService';

interface HomeScreenProps {
  locationState: LocationState;
  lieux: Lieu[];
  taches: Tache[];
  audioList: FileAudio[];
  remarques: Remarque[];
  weather: WeatherSnapshot | null;
  weatherStatus: WeatherStatus;
  isLocatingGps: boolean;
  isRestMode: boolean;
  isOnline: boolean;
  toastMessage: string | null;
  flashTask: ExtractedTaskPayload | null;
  geoAlert: GeoAlertEvent | null;
  webAlarmPopup: WebAlarmPopup | null;
  onDismissWebAlarm: () => void;
  onRefreshGps: () => Promise<void>;
  onRefreshWeather: () => Promise<void>;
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
  onOpenRemarques: () => void;
  onAddRemarque: () => void;
  onToggleRestMode: () => void;
  onCancelFlashTask: () => void;
  onDismissGeoAlert: () => void;
}

function WeatherGlyph({ icon }: { icon: WeatherIconKind }) {
  switch (icon) {
    case 'sun':
      return <Sun className="h-10 w-10 text-amber-500 fill-amber-100" />;
    case 'partly-cloudy':
      return <CloudSun className="h-10 w-10 text-amber-500" />;
    case 'cloudy':
      return <Cloud className="h-10 w-10 text-slate-500" />;
    case 'fog':
      return <CloudFog className="h-10 w-10 text-slate-500" />;
    case 'rain':
      return <CloudRain className="h-10 w-10 text-sky-600" />;
    case 'storm':
      return <CloudLightning className="h-10 w-10 text-indigo-700" />;
    case 'snow':
      return <Snowflake className="h-10 w-10 text-sky-500" />;
  }
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  locationState,
  lieux,
  taches,
  audioList,
  remarques,
  weather,
  weatherStatus,
  isLocatingGps,
  isRestMode,
  isOnline,
  toastMessage,
  flashTask,
  geoAlert,
  webAlarmPopup,
  onDismissWebAlarm,
  onRefreshGps,
  onRefreshWeather,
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
  onOpenRemarques,
  onAddRemarque,
  onToggleRestMode,
  onCancelFlashTask,
  onDismissGeoAlert,
}) => {
  const [isSyncing, setIsSyncing] = useState(false);
  const [showCityPicker, setShowCityPicker] = useState(false);
  const [clockTick, setClockTick] = useState<number>(() => Date.now());
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Actualisation automatique des états temporels (En retard / À venir) calée sur la minute pile,
  // suspendue lorsque l'app passe en arrière-plan (zéro boucle énergivore).
  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let alignTimeoutId: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (alignTimeoutId) {
        clearTimeout(alignTimeoutId);
        alignTimeoutId = null;
      }
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const scheduleAlignedMinuteTick = () => {
      clearTimers();
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const msUntilNextMinute = 60_000 - (Date.now() % 60_000) + 250;
      alignTimeoutId = setTimeout(() => {
        setClockTick(Date.now());
        intervalId = setInterval(() => {
          setClockTick(Date.now());
        }, 60_000);
      }, msUntilNextMinute);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        setClockTick(Date.now());
        scheduleAlignedMinuteTick();
      } else {
        clearTimers();
      }
    };

    scheduleAlignedMinuteTick();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      clearTimers();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, []);

  const today = useMemo(() => new Date(clockTick), [clockTick]);
  const todayIso = toIsoDate(today);
  const tintClass = getDaylightTintClass();

  const todayTasks = useMemo(() => {
    return taches
      .filter((t) => isTaskActiveOnDate(t, todayIso))
      .sort((a, b) => normalizeHeureForSort(a.heure).localeCompare(normalizeHeureForSort(b.heure)));
  }, [taches, todayIso]);

  const completedCount = todayTasks.filter((t) => isTaskDoneOnDate(t, todayIso)).length;
  const totalCount = todayTasks.length;
  const progressPercent = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  const { overdueTasks, nextTask } = useMemo(() => {
    return partitionTodayTasks(todayTasks, todayIso, today);
  }, [todayTasks, todayIso, today]);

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
      // Rafraîchit la météo sur la dernière position connue sans réactiver le GPS
      await onRefreshWeather();
    } finally {
      setTimeout(() => setIsSyncing(false), 600);
    }
  };

  const handleGpsPress = async () => {
    await triggerHaptic('medium');
    await onRefreshGps();
  };

  const displayCity = locationState.city ?? 'Position inconnue';
  const locationDotClass =
    locationState.source === 'gps'
      ? 'bg-emerald-500 animate-pulse'
      : locationState.source === 'last_known'
        ? 'bg-amber-400'
        : locationState.source === 'manual'
          ? 'bg-sky-500'
          : 'bg-slate-400';
  const locationSourceLabel =
    locationState.source === 'gps'
      ? 'GPS'
      : locationState.source === 'last_known'
        ? 'Dernière pos.'
        : locationState.source === 'manual'
          ? 'Manuel'
          : 'Inconnue';
  const locationAge = formatLocationAge(locationState.timestamp);

  const flashLocation = flashTask
    ? flashTask.lieu_personnalise || flashTask.lieu_wilaya
    : '';

  return (
    <div
      className={`flex h-full flex-col bg-gradient-to-b ${tintClass} text-[#0F2537] select-none`}
    >
      {/* Zone défilable principale */}
      <div className="flex-1 overflow-y-auto px-4 pb-6 pt-4 space-y-4">
        {/* EN-TÊTE HAUT : GPS, SYNCHRO & VILLE (Appui long 3s = Menu Technique caché) */}
        <header
          onPointerDown={startHeaderLongPress}
          onPointerUp={clearHeaderLongPress}
          onPointerLeave={clearHeaderLongPress}
          onPointerCancel={clearHeaderLongPress}
          onContextMenu={(e) => {
            e.preventDefault();
            onOpenTechMenu();
          }}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleGpsPress}
              title="Actualiser la position GPS"
              aria-label="Actualiser la position GPS"
              className="rounded-full bg-white p-2.5 text-[#0F2537] shadow-sm transition active:scale-95"
            >
              <Navigation
                className={`h-5 w-5 ${isLocatingGps ? 'animate-pulse text-emerald-600' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={handleSyncPress}
              title="Rafraîchir météo et synchro"
              aria-label="Rafraîchir"
              className="rounded-full bg-white p-2.5 text-[#0F2537] shadow-sm transition active:scale-95"
            >
              <RefreshCw className={`h-5 w-5 ${isSyncing ? 'animate-spin text-emerald-600' : ''}`} />
            </button>

            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-200 px-2.5 py-1 text-[11px] font-bold text-[#2D3436]">
                <WifiOff className="h-3.5 w-3.5" />
                Hors-ligne
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded-full bg-white/80 px-2 py-1 font-mono text-[10px] font-bold text-slate-500 border border-slate-200/70">
              v{APP_VERSION_LABEL}
            </span>
            <button
              type="button"
              onClick={() => setShowCityPicker((prev) => !prev)}
              className="flex max-w-[175px] items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-semibold tracking-wide text-[#0F2537] shadow-sm transition active:bg-gray-100 sm:text-sm"
            >
              <span className="truncate">{displayCity}</span>
              <span className={`h-2 w-2 shrink-0 rounded-full ${locationDotClass}`} />
            </button>
          </div>
        </header>

        {/* Statut transparent de la localisation : source, précision et ancienneté (compact 360px) */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-white/75 px-3 py-1.5 text-[11px] text-slate-600 border border-slate-200/60">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${locationState.source === 'gps'
                  ? 'bg-emerald-100 text-emerald-800'
                  : locationState.source === 'last_known'
                    ? 'bg-amber-100 text-amber-800'
                    : locationState.source === 'manual'
                      ? 'bg-sky-100 text-sky-800'
                      : 'bg-slate-200 text-slate-700'
                }`}
            >
              {locationSourceLabel}
            </span>
            {locationState.source === 'unknown' ? (
              <span className="truncate text-slate-500">
                Activez le GPS ou choisissez une commune
              </span>
            ) : (
              <span className="truncate text-slate-500">
                {locationState.accuracyMeters !== null ? `±${locationState.accuracyMeters} m` : null}
                {locationState.accuracyMeters !== null && locationAge ? ' · ' : null}
                {locationAge || null}
              </span>
            )}
          </div>
          {isLocatingGps && (
            <span className="shrink-0 text-[10px] font-semibold text-emerald-700">
              Recherche GPS…
            </span>
          )}
        </div>

        {/* Toast discret */}
        {toastMessage && (
          <div className="rounded-2xl bg-[#0F2537] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-sm">
            {toastMessage}
          </div>
        )}

        {/* Sélecteur manuel des 58 wilayas en secours */}
        {showCityPicker && (
          <div className="rounded-3xl border border-gray-100 bg-white p-3.5 shadow-sm">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-500">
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
                const active = lieu.nom === locationState.city;
                return (
                  <button
                    key={lieu.id}
                    type="button"
                    onClick={() => {
                      onChangeCity(lieu.nom);
                      setShowCityPicker(false);
                    }}
                    className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-semibold ${active
                      ? 'bg-[#0F2537] text-white'
                      : 'bg-[#F7F7F5] text-[#2D3436] hover:bg-gray-200/70'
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
                  Alertes GPS et notifications quotidiennes en pause.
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

        {/* Validation éclair 3 secondes sans friction */}
        {flashTask && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-2xl bg-[#0F2537] px-4 py-3 text-white shadow-md"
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

        {/* Alerte horaire RDV / Tâche sur PC */}
        {webAlarmPopup && !isRestMode && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl bg-amber-600 px-4 py-3.5 text-white shadow-md"
          >
            <div className="min-w-0">
              <p className="text-xs font-extrabold uppercase tracking-wider text-amber-100">
                🔔 {webAlarmPopup.title}
              </p>
              <p className="mt-0.5 text-sm font-bold">{webAlarmPopup.body}</p>
            </div>
            <button
              type="button"
              onClick={onDismissWebAlarm}
              className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-amber-800"
            >
              OK
            </button>
          </div>
        )}

        {/* Alerte approche GPS */}
        {geoAlert && !isRestMode && (
          <div
            role="alert"
            className="rounded-2xl border border-[#0F2537]/20 bg-white px-4 py-3 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#0F2537]">
                Approche de {geoAlert.city} ({geoAlert.distanceMeters} m ·{' '}
                {geoAlert.ringtone === 'A' ? 'Sonnerie A' : 'Sonnerie B'})
              </p>
              <button
                type="button"
                onClick={onDismissGeoAlert}
                className="text-xs font-bold text-gray-500"
              >
                OK
              </button>
            </div>
            <ul className="mt-1.5 space-y-1 text-xs text-gray-700">
              {geoAlert.tasks.map((t) => (
                <li key={t.id} className="truncate font-medium">
                  • {t.titre}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* CARTE MÉTÉO & VENT (États distincts : chargement, direct, cache, indisponible · 360px) */}
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm">
          {weather ? (
            (() => {
              const stale = isWeatherStale(weather);
              const isCached = weatherStatus === 'cached' || Boolean(weather.fromCache);
              const showHighWindAlert = weather.isHighWind && !isCached && !stale;
              const advisoryText = stale
                ? 'Données anciennes (> 2 h) — vérifier sur place'
                : isCached
                  ? 'Données en cache — vérifier sur place'
                  : weather.sprayWarning;

              return (
                <>
                  <div className="flex items-start justify-between gap-2 px-3.5 pb-3 pt-3.5">
                    {/* Colonne gauche : Commune + Icône + Température + État + Horodatages compacts */}
                    <div className="min-w-0 flex-1">
                      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-extrabold text-[#0F2537]">
                          {weather.city}
                        </span>
                        {isCached && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                            Cache
                          </span>
                        )}
                        {stale && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            &gt; 2 h
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <WeatherGlyph icon={weather.icon} />
                        <span className="text-3xl font-black leading-none tracking-tight text-[#071829] sm:text-4xl">
                          {weather.temperatureC}°C
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-sm font-bold text-[#0F4C5C]">{weather.label}</h3>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                        Ressenti{' '}
                        <span className="font-bold text-[#071829]">{weather.feelsLikeC}°C</span>
                      </p>
                      <p className="mt-0.5 text-[10px] leading-tight text-slate-500">
                        Relevé {formatCompactWeatherTime(weather.observationTime)} ·{' '}
                        {isCached ? 'Cache' : 'Reçu'}{' '}
                        {formatCompactWeatherTime(weather.fetchedAt || weather.updatedAt)}
                      </p>
                    </div>

                    {/* Colonne droite : Boîte Min / Max + Pilule Lever / Coucher du soleil */}
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <div className="grid grid-cols-2 divide-x divide-slate-200 rounded-2xl border border-slate-200/80 bg-[#F7F9FB] px-0.5 py-1.5 text-center">
                        <div className="px-2">
                          <div className="text-[10px] font-semibold text-blue-600">↓ Min</div>
                          <div className="text-xs font-extrabold text-[#071829] sm:text-sm">
                            {weather.minTempC}°
                          </div>
                        </div>
                        <div className="px-2">
                          <div className="text-[10px] font-semibold text-rose-600">↑ Max</div>
                          <div className="text-xs font-extrabold text-rose-600 sm:text-sm">
                            {weather.maxTempC}°
                          </div>
                        </div>
                      </div>

                      <div className="inline-flex items-center gap-1 rounded-full border border-amber-200/90 bg-amber-50/90 px-2 py-1 text-[10px] font-bold text-[#3B2613]">
                        <Sunrise className="h-3 w-3 text-amber-600" />
                        <span>{weather.sunrise}</span>
                        <span className="text-amber-300">|</span>
                        <Sunset className="h-3 w-3 text-orange-600" />
                        <span>{weather.sunset}</span>
                      </div>
                    </div>
                  </div>

                  {/* Bandeau bas plein largeur : jamais d'autorisation de pulvérisation */}
                  <div
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-bold text-white ${showHighWindAlert ? 'bg-[#F24C00]' : 'bg-[#475569]'
                      }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-white" />
                      <span className="whitespace-normal leading-tight">{advisoryText}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-0.5 text-[11px] font-extrabold">
                      <span
                        className="inline-flex items-center justify-center transition-transform duration-500"
                        style={{ transform: `rotate(${weather.windDirectionDeg}deg)` }}
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M12 2L17 20L12 16L7 20L12 2Z" />
                        </svg>
                      </span>
                      <span>
                        {weather.windSpeedKmh} km/h {weather.windCardinal}
                      </span>
                    </div>
                  </div>
                </>
              );
            })()
          ) : weatherStatus === 'loading' ? (
            <div className="flex items-center justify-between px-4 py-4 text-xs font-medium text-slate-500">
              <span>Chargement de la météo pour {displayCity}…</span>
              <RefreshCw className="h-4 w-4 animate-spin text-slate-400" />
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 px-4 py-4">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#0F2537]">
                  Météo indisponible — {displayCity}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {locationState.source === 'unknown'
                    ? 'Activez le GPS ou choisissez une commune pour afficher la météo.'
                    : 'Hors-ligne sans cache compatible ou coordonnées inconnues.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void (locationState.source === 'unknown' ? onRefreshGps() : onRefreshWeather())
                }
                className="shrink-0 rounded-full bg-[#0F2537] px-3 py-1.5 text-[11px] font-bold text-white active:scale-95"
              >
                {locationState.source === 'unknown' ? 'Localiser' : 'Réessayer'}
              </button>
            </div>
          )}
        </section>

        {/* CARTE PROGRESSION, DATE EXACTE & FOCUS PROCHAIN RAPPEL */}
        <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-emerald-700">
              Aujourd’hui
            </span>
            <span className="text-xs font-semibold text-gray-500">
              {completedCount}/{totalCount} faits
            </span>
          </div>

          <h2 className="mb-3 text-xl font-extrabold text-[#0F2537]">
            {formatFrenchFullDate(today)}
          </h2>

          {/* Barre de progression douce */}
          <div className="mb-4 h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* CARTE FOCUS — PROCHAIN RAPPEL */}
          {nextTask ? (
            <button
              type="button"
              onClick={() => onEditTask(nextTask)}
              className="relative block w-full overflow-hidden rounded-2xl bg-[#0F2537] p-4 text-left text-white shadow-md transition active:scale-[0.99]"
            >
              <div className="pointer-events-none absolute right-0 top-0 -translate-y-2 translate-x-2 opacity-10">
                <Compass className="h-24 w-24" />
              </div>
              <div className="mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-emerald-400">
                  {!nextTask.heure ? 'TÂCHE SANS HORAIRE' : normalizeHeureForSort(nextTask.heure) < new Date().toTimeString().slice(0, 5) ? 'RAPPEL EN RETARD' : '⭐ PROCHAIN RAPPEL'}
                </span>
                {nextTask.heure && (
                  <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs">
                    {formatTime24h(nextTask.heure) || nextTask.heure}
                  </span>
                )}
              </div>
              <h4 className="line-clamp-1 text-sm font-bold">{nextTask.titre}</h4>
              <p className="mt-0.5 text-xs text-gray-300">
                {nextTask.frequence === 'quotidien' ? 'Routine quotidienne' : nextTask.activite} •{' '}
                {nextTask.lieu_personnalise || nextTask.lieu_wilaya}
              </p>
            </button>
          ) : overdueTasks.length > 0 ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
              Aucun autre rappel à venir aujourd’hui — {overdueTasks.length} rappel
              {overdueTasks.length > 1 ? 's' : ''} en retard ci-dessous.
            </div>
          ) : (
            <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              Bravo ! Toutes vos tâches du jour sont accomplies.
            </div>
          )}
        </section>

        {/* SECTION EN RETARD (rappels horaires dépassés non accomplis) */}
        {overdueTasks.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-700">
                <AlertTriangle className="h-3.5 w-3.5" />
                EN RETARD ({overdueTasks.length})
              </h3>
            </div>
            <div className="space-y-2">
              {overdueTasks.map((task) => (
                <div
                  key={`overdue-${task.id}`}
                  className="flex items-center justify-between rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 shadow-sm"
                >
                  <div
                    className="flex flex-1 cursor-pointer items-center gap-3 min-w-0"
                    onClick={async () => {
                      await triggerHaptic('medium');
                      await onToggleTaskForToday(task.id);
                    }}
                  >
                    <button
                      type="button"
                      aria-label="Marquer comme accompli"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 border-rose-400 bg-white"
                    />
                    <div className="min-w-0">
                      <h4 className="truncate text-sm font-bold text-rose-950">{task.titre}</h4>
                      <p className="text-xs text-rose-700">
                        Prévu à {task.heure}
                        {task.lieu_personnalise || task.lieu_wilaya
                          ? ` · ${task.lieu_personnalise || task.lieu_wilaya}`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEditTask(task)}
                    aria-label="Modifier la tâche en retard"
                    className="ml-2 shrink-0 p-1.5 text-rose-500 hover:text-rose-800"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* PROGRAMME D'AUJOURD'HUI */}
        <section>
          <div className="mb-3 flex items-center justify-between px-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
              PROGRAMME D’AUJOURD’HUI ({todayTasks.length})
            </h3>
          </div>

          {todayTasks.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white p-5 text-center text-sm text-gray-500 shadow-sm">
              Aucun rappel prévu aujourd’hui. Appuyez sur <strong>+ Créer</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              {todayTasks.map((task) => {
                const completed = isTaskDoneOnDate(task, todayIso);
                const temporalStatus = getTaskTemporalStatus(task, todayIso, today);
                const formatted24h = formatTime24h(task.heure);
                const statusBadge =
                  temporalStatus === 'done'
                    ? { label: 'Accomplie', cls: 'bg-emerald-100 text-emerald-800' }
                    : temporalStatus === 'overdue'
                      ? { label: 'En retard', cls: 'bg-gray-100 text-gray-600' }
                      : temporalStatus === 'upcoming'
                        ? { label: 'À venir', cls: 'bg-sky-100 text-sky-800' }
                        : { label: 'Sans horaire', cls: 'bg-slate-100 text-slate-600' };
                return (
                  <div
                    key={task.id}
                    className={`flex items-center justify-between rounded-2xl border p-4 shadow-sm transition ${completed
                      ? 'border-emerald-200 bg-emerald-50/30'
                      : 'border-gray-100 bg-white'
                      }`}
                  >
                    <div
                      className="flex flex-1 cursor-pointer items-center gap-3.5 min-w-0"
                      onClick={async () => {
                        await triggerHaptic('medium');
                        await onToggleTaskForToday(task.id);
                      }}
                    >
                      <button
                        type="button"
                        aria-label={completed ? 'Décocher la tâche' : 'Cocher la tâche'}
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition ${completed
                          ? 'bg-emerald-600 text-white'
                          : 'border-2 border-gray-300 bg-white'
                          }`}
                      >
                        {completed && <CheckCircle2 className="h-4 w-4" />}
                      </button>

                      <div className="min-w-0">
                        <h4
                          className={`text-sm font-semibold leading-snug ${completed ? 'text-gray-400 line-through' : 'text-gray-800'
                            }`}
                        >
                          {task.titre}
                        </h4>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}>
                            {statusBadge.label}
                          </span>
                          {task.frequence === 'quotidien' && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#0F2537]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#0F2537]">
                              <Repeat className="h-2.5 w-2.5" />
                              Quotidien
                            </span>
                          )}
                          <span>{task.lieu_personnalise || task.lieu_wilaya}</span>
                          {task.montant_dzd ? (
                            <span>• {task.montant_dzd.toLocaleString('fr-DZ')} DA</span>
                          ) : null}
                        </p>
                      </div>
                    </div>

                    <div className="ml-2 flex shrink-0 items-center gap-1.5">
                      {formatted24h && (
                        <span className="rounded-xl border border-gray-100 bg-gray-50 px-2.5 py-1 font-mono text-xs font-bold text-gray-600">
                          {formatted24h}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onEditTask(task)}
                        aria-label="Modifier la tâche"
                        className="p-1.5 text-gray-400 transition hover:text-gray-700"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* REMARQUES (hors agenda) */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-500">
              <NotebookPen className="h-3.5 w-3.5 text-[#0F2537]" />
              REMARQUES ({remarques.length})
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  await triggerHaptic('light');
                  onAddRemarque();
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[#0F2537] px-3 py-1 text-[11px] font-bold text-white active:scale-95"
              >
                <Plus className="h-3 w-3 stroke-[3]" />
                Remarque
              </button>
              {remarques.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await triggerHaptic('light');
                    onOpenRemarques();
                  }}
                  className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-[#0F2537] shadow-sm active:scale-95"
                >
                  Voir tout
                </button>
              )}
            </div>
          </div>

          {remarques.length === 0 ? (
            <button
              type="button"
              onClick={onAddRemarque}
              className="w-full rounded-2xl border border-dashed border-gray-300 bg-white/70 p-4 text-center text-xs font-medium text-gray-500"
            >
              Aucune remarque · touchez pour noter une information terrain
            </button>
          ) : (
            <div className="space-y-2">
              {remarques.slice(0, 3).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={onOpenRemarques}
                  className="block w-full rounded-2xl border border-gray-100 bg-white px-4 py-3 text-left shadow-sm active:scale-[0.99]"
                >
                  <p className="line-clamp-2 whitespace-pre-wrap text-sm font-medium text-gray-800">
                    {r.texte}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* MESSAGES VOCAUX ENREGISTRÉS (file_audio) */}
        {audioList.length > 0 && (
          <section className="space-y-2.5 pb-2">
            <h3 className="flex items-center gap-1.5 px-1 text-xs font-bold uppercase tracking-wider text-gray-500">
              <Mic className="h-3.5 w-3.5 text-[#0F2537]" />
              MESSAGES VOCAUX ENREGISTRÉS ({audioList.length})
            </h3>

            <div className="space-y-2.5">
              {audioList.map((entry) => (
                <div
                  key={entry.id}
                  className="space-y-2.5 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-gray-800">
                      {entry.transcription || (entry.chemin_fichier.includes('/remarque_') ? 'Remarque vocale non transcrite' : entry.chemin_fichier.includes('/tache_') ? 'Tâche vocale non programmée' : 'Mémo vocal ancien — type à préciser')}
                    </p>
                    <span className="shrink-0 font-mono text-xs font-bold text-gray-400">
                      {formatHourFromIsoTimestamp(entry.cree_le)}
                    </span>
                  </div>

                  <div className="text-xs font-semibold text-gray-500">{entry.chemin_fichier.includes('/remarque_') ? 'Remarque · en attente de transcription' : entry.chemin_fichier.includes('/tache_') ? 'Tâche · non programmée' : 'Ancien mémo · origine inconnue'}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlayAudio(entry)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#0F2537] px-3 py-1.5 text-xs font-semibold text-white active:scale-95"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Écouter
                    </button>

                    {!entry.chemin_fichier.includes('/remarque_') && <button
                      type="button"
                      onClick={() => onConvertAudioToTask(entry)}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 active:scale-95"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Convertir en tâche
                    </button>}

                    <button
                      type="button"
                      onClick={() => onDeleteAudio(entry.id)}
                      className="ml-auto inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 active:scale-95"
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

      {/* PAVÉ DE BOUTONS 3D SCULPTÉS (Fixe en bas + safe-area Android) */}
      <footer
        className="border-t border-gray-200/60 bg-[#F7F7F5]/95 px-4 pt-3.5 pb-4 shadow-lg backdrop-blur-md"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mb-2.5 grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onOpenWeek();
            }}
            className="flex items-center justify-center gap-1.5 rounded-2xl border border-gray-100 bg-white px-3 py-3 text-sm font-semibold text-gray-800 shadow-[0_4px_0_0_#e5e7eb] transition hover:bg-gray-50 active:translate-y-1 active:shadow-none"
          >
            <CalendarDays className="h-4 w-4 text-emerald-600" />
            <span>Semaine</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onOpenMonth();
            }}
            className="flex items-center justify-center gap-1.5 rounded-2xl border border-gray-100 bg-white px-3 py-3 text-sm font-semibold text-gray-800 shadow-[0_4px_0_0_#e5e7eb] transition hover:bg-gray-50 active:translate-y-1 active:shadow-none"
          >
            <Calendar className="h-4 w-4 text-blue-600" />
            <span>Mois</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onOpenCreate();
            }}
            className="flex items-center justify-center gap-1 rounded-2xl bg-emerald-700 px-3 py-3 text-sm font-semibold text-white shadow-[0_4px_0_0_#14532d] transition hover:bg-emerald-800 active:translate-y-1 active:shadow-none"
          >
            <Plus className="h-4 w-4" />
            <span>Créer</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onOpenBilan();
            }}
            className="rounded-xl bg-[#0F2537] px-4 py-2.5 text-xs font-semibold tracking-wide text-white shadow-[0_3px_0_0_#07121b] transition hover:bg-[#16334a] active:translate-y-0.5 active:shadow-none"
          >
            Bilan
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('light');
              onOpenRemarques();
            }}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-gray-100 bg-white px-2 py-2.5 text-xs font-semibold tracking-wide text-[#0F2537] shadow-[0_3px_0_0_#e5e7eb] transition hover:bg-gray-50 active:translate-y-0.5 active:shadow-none"
          >
            <NotebookPen className="h-3.5 w-3.5" />
            Remarques
          </button>

          <button
            type="button"
            onClick={async () => {
              await triggerHaptic('medium');
              onToggleRestMode();
            }}
            className={`rounded-xl px-4 py-2.5 text-xs font-semibold tracking-wide text-white transition active:translate-y-0.5 active:shadow-none ${isRestMode
              ? 'bg-emerald-700 shadow-[0_3px_0_0_#14532d]'
              : 'bg-gray-600 shadow-[0_3px_0_0_#374151] hover:bg-gray-700'
              }`}
          >
            {isRestMode ? 'Repos actif' : 'Repos'}
          </button>
        </div>
      </footer>
    </div>
  );
};
