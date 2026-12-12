import React, { useCallback, useEffect, useRef, useState } from 'react';
import { dbService } from './db/storage';
import { HomeScreen } from './components/HomeScreen';
import { WeekScreen } from './components/WeekScreen';
import { MonthCalendarScreen } from './components/MonthCalendarScreen';
import { DayFullScreen } from './components/DayFullScreen';
import { BilanScreen } from './components/BilanScreen';
import { TechMenuModal } from './components/TechMenuModal';
import { CreateModal, type CreateMode } from './components/CreateModal';
import { RemarquesScreen } from './components/RemarquesScreen';
import { TaskEditModal } from './components/TaskEditModal';
import { VoiceConfirmModal } from './components/VoiceConfirmModal';
import { routeToAI, rememberVoiceCorrection, type ExtractedTaskPayload } from './services/aiRouter';
import { voiceService, type VoiceCaptureMode } from './services/voiceService';
import type { SpeechLocale } from './plugins/nativeSpeech';
import { geoRadarService, type GeoAlertEvent } from './services/geoRadarService';
import {
  requestBatteryExemptionOnFirstBoot,
  requestExactAlarmAccessOnce,
  requestWebNotificationPermission,
  sendTestAlarm,
  syncAlarms,
  type WebAlarmPopup,
} from './services/notificationService';
import {
  isSupabaseConfigured,
  syncWithSupabase,
  type SyncResult,
} from './services/supabaseSync';
import {
  fetchLiveWeather,
  getCoordinatesForCity,
  loadCachedWeather,
  loadLastKnownGpsPosition,
  saveLastKnownGpsPosition,
  type LastKnownGpsPosition,
  type LocationState,
  type WeatherSnapshot,
  type WeatherStatus,
} from './services/weatherService';
import {
  ensureRecoveryKey,
  getBackupBadgeLabel,
  runDailyEncryptedBackup,
} from './services/backupService';
import { toIsoDate } from './utils/dates';
import { speakText } from './utils/speech';
import type {
  ActiviteType,
  AppScreen,
  FileAudio,
  FrequenceTache,
  Lieu,
  Remarque,
  Tache,
} from './types/models';

export const App: React.FC = () => {
  const [screen, setScreen] = useState<AppScreen>('accueil');
  const [dayOriginScreen, setDayOriginScreen] = useState<'semaine' | 'mois' | 'accueil'>('mois');
  const [selectedDateIso, setSelectedDateIso] = useState<string>(() => toIsoDate(new Date()));

  const initialLastGpsRef = useRef<LastKnownGpsPosition | null>(loadLastKnownGpsPosition());
  const initialLocationState: LocationState = initialLastGpsRef.current
    ? {
        source: 'last_known',
        city: initialLastGpsRef.current.city,
        latitude: initialLastGpsRef.current.latitude,
        longitude: initialLastGpsRef.current.longitude,
        accuracyMeters: initialLastGpsRef.current.accuracyMeters ?? null,
        timestamp: initialLastGpsRef.current.recordedAt,
      }
    : {
        source: 'unknown',
        city: null,
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        timestamp: null,
      };
  const initialCachedWeather =
    initialLocationState.city &&
    initialLocationState.latitude !== null &&
    initialLocationState.longitude !== null
      ? loadCachedWeather({
          city: initialLocationState.city,
          latitude: initialLocationState.latitude,
          longitude: initialLocationState.longitude,
        })
      : null;

  const [locationState, setLocationState] = useState<LocationState>(initialLocationState);
  const currentCity = locationState.city ?? '';
  const [weather, setWeather] = useState<WeatherSnapshot | null>(initialCachedWeather);
  const [weatherStatus, setWeatherStatus] = useState<WeatherStatus>(
    initialCachedWeather
      ? 'cached'
      : initialLocationState.source === 'unknown'
        ? 'unavailable'
        : 'loading',
  );
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);
  const weatherReqSeqRef = useRef<number>(0);
  const lastGpsPositionRef = useRef<LastKnownGpsPosition | null>(initialLastGpsRef.current);

  const [isRestMode, setIsRestMode] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [taches, setTaches] = useState<Tache[]>([]);
  const [lieux, setLieux] = useState<Lieu[]>([]);
  const [audioQueue, setAudioQueue] = useState<FileAudio[]>([]);
  const [remarques, setRemarques] = useState<Remarque[]>([]);
  const [isReady, setIsReady] = useState<boolean>(false);

  // Modales & retours visuels
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [partialTranscript, setPartialTranscript] = useState<string>('');
  const [voiceDiagnostic, setVoiceDiagnostic] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [flashTask, setFlashTask] = useState<ExtractedTaskPayload | null>(null);
  const [geoAlert, setGeoAlert] = useState<GeoAlertEvent | null>(null);
  const [webAlarmPopup, setWebAlarmPopup] = useState<WebAlarmPopup | null>(null);
  const [backupBadgeLabel, setBackupBadgeLabel] = useState<string>(() =>
    getBackupBadgeLabel(),
  );
  const [isTechMenuOpen, setIsTechMenuOpen] = useState<boolean>(false);
  const [createModalDateIso, setCreateModalDateIso] = useState<string | null>(null);
  const [createModalMode, setCreateModalMode] = useState<CreateMode>('tache');
  const [editingTask, setEditingTask] = useState<Tache | null>(null);
  const [pendingVoiceDraft, setPendingVoiceDraft] = useState<{
    draft: ExtractedTaskPayload;
    sourceAudioId?: string;
  } | null>(null);

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestContextRef = useRef<{
    taches: Tache[];
    isRestMode: boolean;
    currentCity: string;
    locationState: LocationState;
  }>({
    taches: [],
    isRestMode: false,
    currentCity: initialLocationState.city ?? '',
    locationState: initialLocationState,
  });

  useEffect(() => {
    latestContextRef.current = { taches, isRestMode, currentCity, locationState };
  }, [taches, isRestMode, currentCity, locationState]);

  const showToast = useCallback((msg: string, durationMs = 2800) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, durationMs);
  }, []);

  const refreshWeatherForCoords = useCallback(
    async (city: string | null, lat: number | null, lon: number | null, force = false) => {
      const reqId = ++weatherReqSeqRef.current;

      if (!city || !city.trim() || lat === null || lon === null) {
        if (weatherReqSeqRef.current === reqId) {
          setWeather(null);
          setWeatherStatus('unavailable');
        }
        return;
      }

      const matchingCache = loadCachedWeather({ city, latitude: lat, longitude: lon });
      if (matchingCache) {
        setWeather(matchingCache);
        setWeatherStatus('cached');
      } else {
        // Supprime immédiatement toute ancienne météo d'une autre localisation
        setWeather(null);
        setWeatherStatus('loading');
      }

      const snap = await fetchLiveWeather(city, lat, lon, { force });
      // Anti-race-condition : ignore toute réponse obsolète
      if (weatherReqSeqRef.current !== reqId) return;

      if (snap) {
        setWeather(snap);
        setWeatherStatus(snap.fromCache ? 'cached' : 'live');
      } else {
        setWeather(null);
        setWeatherStatus('unavailable');
      }
    },
    [],
  );

  /** Rafraîchit la météo sans réactiver le GPS (réutilise la dernière position pertinente disponible). */
  const refreshWeatherWithoutGps = useCallback(
    async (force = false) => {
      const loc = latestContextRef.current.locationState;
      if (!loc.city) {
        await refreshWeatherForCoords(null, null, null, force);
        return;
      }
      const lat = loc.latitude;
      const lon = loc.longitude;
      if (lat !== null && lon !== null) {
        await refreshWeatherForCoords(loc.city, lat, lon, force);
        return;
      }
      const coords = getCoordinatesForCity(loc.city, lastGpsPositionRef.current);
      await refreshWeatherForCoords(loc.city, coords ? coords.lat : null, coords ? coords.lon : null, force);
    },
    [refreshWeatherForCoords],
  );

  const handleRefreshGps = useCallback(
    async (silent = false) => {
      setIsLocatingGps(true);
      try {
        const located = await geoRadarService.locateCurrentCity({ force: !silent });
        if (located) {
          const gpsRecord: LastKnownGpsPosition = {
            city: located.city,
            latitude: located.lat,
            longitude: located.lon,
            recordedAt: located.timestamp,
            accuracyMeters: located.accuracyMeters,
          };
          lastGpsPositionRef.current = gpsRecord;
          saveLastKnownGpsPosition(gpsRecord);
          setLocationState({
            source: 'gps',
            city: located.city,
            latitude: located.lat,
            longitude: located.lon,
            accuracyMeters: located.accuracyMeters,
            timestamp: located.timestamp,
          });
          await refreshWeatherForCoords(located.city, located.lat, located.lon, !silent);
          if (!silent) showToast('Position GPS actualisée');
        } else {
          const loc = latestContextRef.current.locationState;
          if (loc.city) {
            const fallbackCoords =
              loc.latitude !== null && loc.longitude !== null
                ? { lat: loc.latitude, lon: loc.longitude }
                : getCoordinatesForCity(loc.city, lastGpsPositionRef.current);
            await refreshWeatherForCoords(
              loc.city,
              fallbackCoords ? fallbackCoords.lat : null,
              fallbackCoords ? fallbackCoords.lon : null,
              !silent,
            );
            if (!silent) showToast('GPS indisponible — dernière position conservée');
          } else {
            await refreshWeatherForCoords(null, null, null, false);
            if (!silent) showToast('Position GPS indisponible — sélectionnez une commune');
          }
        }
      } finally {
        setIsLocatingGps(false);
      }
    },
    [refreshWeatherForCoords, showToast],
  );

  const handleChangeCityManual = useCallback(
    (city: string) => {
      const coords = getCoordinatesForCity(city, lastGpsPositionRef.current);
      setLocationState({
        source: 'manual',
        city,
        latitude: coords ? coords.lat : null,
        longitude: coords ? coords.lon : null,
        accuracyMeters: null,
        timestamp: new Date().toISOString(),
      });
      void refreshWeatherForCoords(city, coords ? coords.lat : null, coords ? coords.lon : null, true);
    },
    [refreshWeatherForCoords],
  );

  // Chargement initial DB + GPS en direct + météo
  const loadData = useCallback(async () => {
    ensureRecoveryKey();
    await dbService.init();
    const [loadedTaches, loadedLieux, loadedAudio, loadedRemarques] = await Promise.all([
      dbService.getTaches(),
      dbService.getLieux(),
      dbService.getFileAudio(),
      dbService.getRemarques(),
    ]);
    setTaches(loadedTaches);
    setLieux(loadedLieux);
    setAudioQueue(loadedAudio);
    setRemarques(loadedRemarques);
    setIsReady(true);
    void handleRefreshGps(true);
  }, [handleRefreshGps]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Demande d'exemption batterie Android (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS) au premier démarrage
  useEffect(() => {
    if (!isReady) return;
    const t = setTimeout(() => {
      void requestBatteryExemptionOnFirstBoot();
    }, 1500);
    return () => clearTimeout(t);
  }, [isReady]);

  // Alarmes natives Android + surveillance horaire PC/Web : reprogrammation à chaque changement ; coupées en mode Repos
  useEffect(() => {
    if (!isReady) return;
    const timer = setTimeout(async () => {
      const res = await syncAlarms(taches, isRestMode, (popup) => setWebAlarmPopup(popup));
      if (res.supported && res.notificationsGranted && !res.exactAlarmGranted) {
        const opened = await requestExactAlarmAccessOnce();
        if (opened) {
          showToast('Autorisez « Alarmes et rappels » pour des sonneries à l’heure exacte', 5000);
        }
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [taches, isRestMode, isReady, showToast]);

  // Synchronisation cloud optionnelle (Supabase) : le stockage local reste prioritaire
  const runCloudSync = useCallback(async (forceFull = false): Promise<SyncResult> => {
    const result = await syncWithSupabase(forceFull);
    if (result.pulled > 0 || forceFull) {
      const [freshTaches, freshRemarques] = await Promise.all([
        dbService.getTaches(),
        dbService.getRemarques(),
      ]);
      setTaches(freshTaches);
      setRemarques(freshRemarques);
    }
    return result;
  }, []);

  // Validation éclair 3 secondes sans friction
  const scheduleFlashValidation = useCallback(
    (extracted: ExtractedTaskPayload) => {
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
      }
      setFlashTask(extracted);

      flashTimerRef.current = setTimeout(async () => {
        const newTask: Tache = {
          id: `t-v-${Date.now()}`,
          titre: extracted.titre,
          jour_semaine: extracted.jour_semaine,
          date: extracted.date,
          heure: extracted.heure,
          lieu_wilaya: extracted.lieu_wilaya,
          lieu_personnalise: extracted.lieu_personnalise,
          activite: extracted.activite,
          statut: 'a_faire',
          montant_dzd: extracted.montant_dzd,
          frequence: extracted.frequence,
          date_debut: extracted.date_debut,
          validations_dates: [],
        };
        await dbService.addTache(newTask);
        setTaches((prev) => [newTask, ...prev]);
        // Afficher immédiatement le jour enregistré pour éviter un second ajout par doute.
        setSelectedDateIso(newTask.date);
        setDayOriginScreen('accueil');
        setScreen('jour');
        setFlashTask(null);
        flashTimerRef.current = null;
        showToast(
          newTask.frequence === 'quotidien'
            ? `Routine quotidienne créée (${newTask.heure || 'chaque jour'})`
            : 'Tâche enregistrée',
        );
      }, 3000);
    },
    [showToast],
  );

  const handleCancelFlashTask = useCallback(() => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setFlashTask(null);
    showToast('Ajout annulé');
  }, [showToast]);

  // Traitement automatique file hors-ligne + sauvegarde quotidienne dès retour réseau
  const handleNetworkStableSync = useCallback(async () => {
    // Les mémos restent en attente de validation explicite.
    const backupRes = await runDailyEncryptedBackup(false);
    if (backupRes.ok) {
      setBackupBadgeLabel(getBackupBadgeLabel());
    }

    if (isSupabaseConfigured()) {
      await runCloudSync(true);
    }
  }, [showToast, runCloudSync]);

  useEffect(() => {
    void voiceService.startNetworkWatcher((connected) => {
      setIsOnline(connected);
      if (connected) {
        void handleNetworkStableSync();
      }
    });
    return () => {
      void voiceService.stopNetworkWatcher();
    };
  }, [handleNetworkStableSync]);

  // Synchronisation automatique au retour au premier plan (foreground)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isSupabaseConfigured()) {
        void runCloudSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [runCloudSync]);

  // Synchronisation automatique après modification locale (débouncée 2s)
  useEffect(() => {
    if (!isReady || !isSupabaseConfigured()) return;
    const t = setTimeout(() => {
      void runCloudSync();
    }, 2000);
    return () => clearTimeout(t);
  }, [taches, remarques, isReady, runCloudSync]);

  useEffect(() => {
    void geoRadarService.startWatching(
      () => ({
        taches: latestContextRef.current.taches,
        isRestMode: latestContextRef.current.isRestMode,
      }),
      () => undefined,
      (alert) => setGeoAlert(alert),
      (loc) => {
        const prev = latestContextRef.current.locationState;
        const gpsRecord: LastKnownGpsPosition = {
          city: loc.city,
          latitude: loc.lat,
          longitude: loc.lon,
          recordedAt: loc.timestamp,
          accuracyMeters: loc.accuracyMeters,
        };
        lastGpsPositionRef.current = gpsRecord;
        saveLastKnownGpsPosition(gpsRecord);
        setLocationState({
          source: 'gps',
          city: loc.city,
          latitude: loc.lat,
          longitude: loc.lon,
          accuracyMeters: loc.accuracyMeters,
          timestamp: loc.timestamp,
        });
        if (prev.source === 'unknown' || prev.city !== loc.city) {
          void refreshWeatherForCoords(loc.city, loc.lat, loc.lon, false);
        }
      },
    );
    return () => {
      void geoRadarService.stopWatching();
    };
  }, [refreshWeatherForCoords]);

  // Actions tâches
  const handleToggleTaskForDate = async (id: string, isoDate: string) => {
    const updated = await dbService.toggleTacheDoneForDate(id, isoDate);
    setTaches(updated);
  };

  const handleSaveEditedTask = async (updatedTask: Tache) => {
    await dbService.updateTache(updatedTask);
    setTaches((prev) => prev.map((t) => (t.id === updatedTask.id ? updatedTask : t)));
    showToast('Tâche mise à jour');
  };

  const handleDeleteTasks = async (ids: string[]) => {
    const remaining = await dbService.deleteTaches(ids);
    setTaches(remaining);
    showToast(
      ids.length > 1 ? `${ids.length} routines effacées` : 'Tâche supprimée',
    );
  };

  const handleReportAllTomorrow = async (ids: string[]) => {
    const updated = await dbService.reporterTachesVersDemain(ids);
    setTaches(updated);
  };

  const handleCancelPendingTasks = async (ids: string[]) => {
    const remaining = await dbService.deleteTaches(ids);
    setTaches(remaining);
  };

  // Actions Remarques (notes libres hors agenda)
  const triggerBackgroundCloudPush = useCallback(() => {
    if (isSupabaseConfigured()) {
      void runCloudSync();
    }
  }, [runCloudSync]);

  const handleAddRemarque = async (texte: string) => {
    const nowIso = new Date().toISOString();
    const item: Remarque = {
      id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      texte,
      cree_le: nowIso,
      modifie_le: nowIso,
    };
    await dbService.upsertRemarque(item);
    setRemarques((prev) => [item, ...prev]);
    showToast('Remarque enregistrée');
    triggerBackgroundCloudPush();
  };

  const handleUpdateRemarque = async (id: string, texte: string) => {
    const existing = remarques.find((r) => r.id === id);
    if (!existing) return;
    const updated: Remarque = {
      ...existing,
      texte,
      modifie_le: new Date().toISOString(),
    };
    await dbService.upsertRemarque(updated);
    setRemarques((prev) => prev.map((r) => (r.id === id ? updated : r)));
    showToast('Remarque mise à jour');
    triggerBackgroundCloudPush();
  };

  const handleDeleteRemarque = async (id: string) => {
    const remaining = await dbService.deleteRemarques([id]);
    setRemarques(remaining);
    showToast('Remarque supprimée');
    triggerBackgroundCloudPush();
  };

  const handleDeleteAllRemarques = async () => {
    const remaining = await dbService.deleteRemarques(remarques.map((r) => r.id));
    setRemarques(remaining);
    showToast('Toutes les remarques ont été supprimées');
    triggerBackgroundCloudPush();
  };

  const handleTestNativeAlarm = async (): Promise<string> => {
    const ok = await sendTestAlarm((popup) => setWebAlarmPopup(popup));
    return ok
      ? 'Alarme programmée dans 5 secondes (sonnerie + notification).'
      : 'Veuillez autoriser les notifications dans votre navigateur ou sur Android.';
  };

  // Actions vocales & création
  const handleStartVoice = async (options: { locale: SpeechLocale; mode: VoiceCaptureMode }) => {
    setPartialTranscript('');
    setVoiceDiagnostic(null);
    const startRes = await voiceService.startRecording({
      locale: options.locale,
      mode: options.mode,
      onPartialTranscript: (text) => setPartialTranscript(text),
    });
    if (!startRes.started) {
      setIsRecording(false);
      const msg = startRes.errorMessage || 'Microphone ou moteur vocal indisponible.';
      setVoiceDiagnostic(msg);
      showToast(msg, 4000);
      return;
    }
    if (startRes.errorMessage) {
      setVoiceDiagnostic(startRes.errorMessage);
    }
    setIsRecording(true);
  };

  const handleStopVoiceAndSave = async (targetDateIso: string) => {
    setIsRecording(false);
    setPartialTranscript('');
    const result = await voiceService.stopRecording(currentCity, undefined, targetDateIso);

    if (result.audioEntry) {
      setAudioQueue((prev) => [result.audioEntry!, ...prev]);
    }
    if (result.queuedOffline || !result.extracted) {
      const diag =
        result.errorMessage || 'Audio conservé (hors-ligne ou transcription impossible)';
      setVoiceDiagnostic(diag);
      showToast(diag, 4500);
      return false;
    }

    setVoiceDiagnostic(null);
    // Montre automatiquement la tâche extraite pour validation explicite avant programmation
    setPendingVoiceDraft({ draft: result.extracted, sourceAudioId: result.audioEntry?.id });
    return true;
  };

  const handleStopVoiceForRemark = async (): Promise<string | null> => {
    setIsRecording(false);
    const result = await voiceService.stopRecording(currentCity, undefined, undefined, true);
    const transcript = result.transcript?.trim();
    if (result.audioEntry) setAudioQueue((prev) => [result.audioEntry!, ...prev]);
    setPartialTranscript('');
    if (!transcript) {
      const msg = result.errorMessage || 'Aucune parole reconnue. Réessayez la dictée.';
      setVoiceDiagnostic(msg);
      showToast(msg, 4500);
      return null;
    }
    setVoiceDiagnostic(null);
    // La remarque est conservée comme texte, jamais transformée en tâche.
    await handleAddRemarque(transcript);
    // Une remarque déjà transcrite et enregistrée ne doit pas rester comme mémo à convertir en tâche.
    if (result.audioEntry) {
      const remaining = await dbService.deleteFileAudio(result.audioEntry.id);
      setAudioQueue(remaining);
    }
    return transcript;
  };

  const handleConfirmVoiceDraft = async (validatedTask: Tache) => {
    void requestWebNotificationPermission();
    await dbService.addTache(validatedTask);
    setTaches((prev) => [validatedTask, ...prev]);
    if (pendingVoiceDraft) {
      rememberVoiceCorrection(pendingVoiceDraft.draft.titre, validatedTask.titre);
    }

    if (pendingVoiceDraft?.sourceAudioId) {
      const remainingAudio = await dbService.deleteFileAudio(pendingVoiceDraft.sourceAudioId);
      setAudioQueue(remainingAudio);
    }

    setPendingVoiceDraft(null);
    // Montrer immédiatement la journée programmée, même si elle est dans le futur.
    setSelectedDateIso(validatedTask.date);
    setDayOriginScreen('accueil');
    setScreen('jour');
    showToast(
      validatedTask.frequence === 'quotidien'
        ? `Routine validée et programmée (${validatedTask.heure || 'chaque jour'})`
        : 'Tâche validée et programmée',
    );
  };

  const handleCancelVoiceDraft = () => {
    setPendingVoiceDraft(null);
    showToast('Programmation annulée');
  };

  const handleCreateFromText = async (input: {
    text: string;
    targetDateIso: string;
    heure?: string;
    activite?: ActiviteType;
    frequence?: FrequenceTache;
  }) => {
    void requestWebNotificationPermission();
    const extracted = await routeToAI(input.text, currentCity, isOnline, input.targetDateIso);
    const merged: ExtractedTaskPayload = {
      ...extracted,
      heure: input.heure || extracted.heure,
      activite: input.activite || extracted.activite,
      frequence: input.frequence || extracted.frequence,
    };
    scheduleFlashValidation(merged);
  };

  const handleConvertAudioToTask = async (entry: FileAudio) => {
    if (entry.chemin_fichier.includes('/remarque_')) {
      showToast('Ce mémo est une remarque, pas une tâche.');
      return;
    }
    const phrase = entry.transcription?.trim() || window.prompt('Transcription indisponible. Écoutez le mémo puis saisissez son contenu :')?.trim();
    if (!phrase) {
      showToast('Audio conservé : aucune transcription disponible');
      return;
    }
    const extracted = await routeToAI(phrase, currentCity, isOnline);
    // Montre d'abord à l'utilisateur pour validation ; l'audio ne sera supprimé qu'une fois validé
    setPendingVoiceDraft({ draft: extracted, sourceAudioId: entry.id });
  };

  const handleDeleteAudio = async (id: string) => {
    const remaining = await dbService.deleteFileAudio(id);
    setAudioQueue(remaining);
    showToast('Message vocal supprimé');
  };

  const handlePlayAudioNote = (entry: FileAudio) => {
    const playedBlob = voiceService.playAudioEntry(entry);
    if (!playedBlob && entry.transcription) {
      speakText(entry.transcription);
    }
  };

  const handleSimulateVoicePhrase = async (phrase: string) => {
    const extracted = await routeToAI(phrase, currentCity, isOnline);
    setPendingVoiceDraft({ draft: extracted });
  };

  const handleSimulateGpsApproach = async (city: string, speedKmh: number) => {
    handleChangeCityManual(city);
    const alert = await geoRadarService.simulateApproach(city, speedKmh, taches, isRestMode);
    if (alert) {
      setGeoAlert(alert);
    } else if (isRestMode) {
      showToast('Mode Repos actif : alerte GPS bloquée');
    }
  };

  if (!isReady) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F7F7F5] text-[#0F2537]">
        <p className="text-base font-semibold">Chargement local…</p>
      </div>
    );
  }

  const todayIso = toIsoDate(new Date());
  // Affiche uniquement les audios en attente ou en erreur (hors-ligne strict / échec transcription)
  const unresolvedAudioList = audioQueue.filter(
    (a) => a.statut === 'en_attente' || a.statut === 'erreur',
  );

  return (
    <div className="mx-auto h-full w-full max-w-md overflow-hidden bg-[#F7F7F5] shadow-sm">
      {screen === 'accueil' && (
        <HomeScreen
          locationState={locationState}
          lieux={lieux}
          taches={taches}
          audioList={unresolvedAudioList}
          remarques={remarques}
          weather={weather}
          weatherStatus={weatherStatus}
          isLocatingGps={isLocatingGps}
          isRestMode={isRestMode}
          isOnline={isOnline}
          toastMessage={toastMessage}
          flashTask={flashTask}
          geoAlert={geoAlert}
          webAlarmPopup={webAlarmPopup}
          onDismissWebAlarm={() => setWebAlarmPopup(null)}
          onRefreshGps={() => handleRefreshGps(false)}
          onRefreshWeather={() => refreshWeatherWithoutGps(true)}
          onChangeCity={handleChangeCityManual}
          onSyncNow={handleNetworkStableSync}
          onOpenTechMenu={() => setIsTechMenuOpen(true)}
          onToggleTaskForToday={(id) => handleToggleTaskForDate(id, todayIso)}
          onEditTask={setEditingTask}
          onPlayAudio={handlePlayAudioNote}
          onConvertAudioToTask={handleConvertAudioToTask}
          onDeleteAudio={handleDeleteAudio}
          onOpenWeek={() => setScreen('semaine')}
          onOpenMonth={() => setScreen('mois')}
          onOpenCreate={() => {
            setCreateModalMode('tache');
            setCreateModalDateIso(todayIso);
          }}
          onOpenBilan={() => setScreen('bilan')}
          onOpenRemarques={() => setScreen('remarques')}
          onAddRemarque={() => {
            setCreateModalMode('remarque');
            setCreateModalDateIso(todayIso);
          }}
          onToggleRestMode={() => {
            setIsRestMode((prev) => {
              const next = !prev;
              if (next) setGeoAlert(null);
              return next;
            });
          }}
          onCancelFlashTask={handleCancelFlashTask}
          onDismissGeoAlert={() => setGeoAlert(null)}
        />
      )}

      {screen === 'semaine' && (
        <WeekScreen
          taches={taches}
          onSelectDate={(iso) => {
            setSelectedDateIso(iso);
            setDayOriginScreen('semaine');
            setScreen('jour');
          }}
          onBack={() => setScreen('accueil')}
        />
      )}

      {screen === 'mois' && (
        <MonthCalendarScreen
          taches={taches}
          onSelectDate={(iso) => {
            setSelectedDateIso(iso);
            setDayOriginScreen('mois');
            setScreen('jour');
          }}
          onDeleteRoutines={handleDeleteTasks}
          onBack={() => setScreen('accueil')}
        />
      )}

      {screen === 'jour' && (
        <DayFullScreen
          isoDate={selectedDateIso}
          backLabel={dayOriginScreen === 'semaine' ? 'Semaine' : 'Calendrier'}
          taches={taches}
          audioList={unresolvedAudioList}
          onBack={() => setScreen(dayOriginScreen)}
          onAddForDay={(iso) => {
            setCreateModalMode('tache');
            setCreateModalDateIso(iso);
          }}
          onToggleTaskForDate={handleToggleTaskForDate}
          onEditTask={setEditingTask}
          onPlayAudio={handlePlayAudioNote}
          onConvertAudioToTask={handleConvertAudioToTask}
          onDeleteAudio={handleDeleteAudio}
        />
      )}

      {screen === 'bilan' && (
        <BilanScreen
          taches={taches}
          backupBadgeLabel={backupBadgeLabel}
          onReportTomorrow={handleReportAllTomorrow}
          onCancelTasks={handleCancelPendingTasks}
          onBack={() => setScreen('accueil')}
        />
      )}

      {screen === 'remarques' && (
        <RemarquesScreen
          remarques={remarques}
          onAdd={handleAddRemarque}
          onUpdate={handleUpdateRemarque}
          onDelete={handleDeleteRemarque}
          onDeleteAll={handleDeleteAllRemarques}
          onBack={() => setScreen('accueil')}
          onDictate={() => { setCreateModalMode('remarque'); setCreateModalDateIso(todayIso); }}
        />
      )}

      <CreateModal
        isOpen={createModalDateIso !== null}
        initialMode={createModalMode}
        targetDateIso={createModalDateIso ?? todayIso}
        currentCity={currentCity}
        isRecording={isRecording}
        partialTranscript={partialTranscript}
        voiceDiagnostic={voiceDiagnostic}
        onClose={() => {
          setCreateModalDateIso(null);
          setPartialTranscript('');
        }}
        onStartVoice={handleStartVoice}
        onStopVoiceAndSave={handleStopVoiceAndSave}
        onStopVoiceForRemark={handleStopVoiceForRemark}
        onCreateFromText={handleCreateFromText}
        onCreateRemarque={handleAddRemarque}
      />

      <TaskEditModal
        task={editingTask}
        lieux={lieux}
        onClose={() => setEditingTask(null)}
        onSave={handleSaveEditedTask}
        onDelete={(id) => handleDeleteTasks([id])}
      />

      <VoiceConfirmModal
        draft={pendingVoiceDraft?.draft ?? null}
        lieux={lieux}
        onCancel={handleCancelVoiceDraft}
        onConfirm={handleConfirmVoiceDraft}
      />

      <TechMenuModal
        isOpen={isTechMenuOpen}
        isRestMode={isRestMode}
        onClose={() => setIsTechMenuOpen(false)}
        onConfigSaved={(msg) => showToast(msg)}
        onSimulateGpsApproach={handleSimulateGpsApproach}
        onBackupCompleted={(label) => setBackupBadgeLabel(label)}
        onRestoreCompleted={async () => {
          const [freshTaches, freshRemarques] = await Promise.all([
            dbService.getTaches(),
            dbService.getRemarques(),
          ]);
          setTaches(freshTaches);
          setRemarques(freshRemarques);
          showToast('Données locales restaurées avec succès');
        }}
        onSimulateVoicePhrase={handleSimulateVoicePhrase}
        onSyncNow={() => runCloudSync(true)}
        onTestAlarm={handleTestNativeAlarm}
      />
    </div>
  );
};

export default App;
