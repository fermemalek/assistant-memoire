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
import { routeToAI, type ExtractedTaskPayload } from './services/aiRouter';
import { voiceService } from './services/voiceService';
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
  type LocationState,
  type WeatherSnapshot,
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

  const [locationState, setLocationState] = useState<LocationState>(() => {
    const cached = loadLastKnownGpsPosition();
    if (cached) {
      return {
        source: 'last_known',
        city: cached.city,
        latitude: cached.latitude,
        longitude: cached.longitude,
        accuracyMeters: cached.accuracyMeters,
        timestamp: cached.recordedAt,
      };
    }
    return {
      source: 'unknown',
      city: null,
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      timestamp: null,
    };
  });
  const currentCity = locationState.city ?? '';
  const [weather, setWeather] = useState<WeatherSnapshot | null>(() => loadCachedWeather());
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);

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
  const latestContextRef = useRef<{ taches: Tache[]; isRestMode: boolean; currentCity: string }>({
    taches: [],
    isRestMode: false,
    currentCity: '',
  });

  useEffect(() => {
    latestContextRef.current = { taches, isRestMode, currentCity };
  }, [taches, isRestMode, currentCity]);

  const showToast = useCallback((msg: string, durationMs = 2800) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, durationMs);
  }, []);

  const refreshWeatherForCoords = useCallback(async (city: string, lat: number, lon: number) => {
    const snap = await fetchLiveWeather(city, lat, lon);
    if (snap) setWeather(snap);
  }, []);

  const handleRefreshGps = useCallback(
    async (silent = false) => {
      setIsLocatingGps(true);
      try {
        const located = await geoRadarService.locateCurrentCity();
        if (located) {
          saveLastKnownGpsPosition({
            city: located.city,
            latitude: located.lat,
            longitude: located.lon,
            recordedAt: located.timestamp,
            accuracyMeters: located.accuracyMeters,
          });
          setLocationState({
            source: 'gps',
            city: located.city,
            latitude: located.lat,
            longitude: located.lon,
            accuracyMeters: located.accuracyMeters,
            timestamp: located.timestamp,
          });
          await refreshWeatherForCoords(located.city, located.lat, located.lon);
          if (!silent) showToast('Position GPS actualisée');
        } else {
          const existingCity = latestContextRef.current.currentCity;
          if (existingCity) {
            const fallbackCoords = getCoordinatesForCity(existingCity);
            await refreshWeatherForCoords(existingCity, fallbackCoords.lat, fallbackCoords.lon);
          }
          if (!silent) showToast('GPS indisponible — position inchangée');
        }
      } finally {
        setIsLocatingGps(false);
      }
    },
    [refreshWeatherForCoords, showToast],
  );

  const handleChangeCityManual = useCallback(
    (city: string) => {
      const coords = getCoordinatesForCity(city);
      setLocationState({
        source: 'manual',
        city,
        latitude: coords.lat,
        longitude: coords.lon,
        accuracyMeters: null,
        timestamp: new Date().toISOString(),
      });
      void refreshWeatherForCoords(city, coords.lat, coords.lon);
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
    const processed = await voiceService.processOfflineQueue(
      latestContextRef.current.currentCity,
      (createdTask) => {
        setTaches((prev) => [createdTask, ...prev]);
      },
    );
    if (processed > 0) {
      const refreshedAudio = await dbService.getFileAudio();
      setAudioQueue(refreshedAudio);
      showToast(`${processed} mémo${processed > 1 ? 's' : ''} hors-ligne traité${processed > 1 ? 's' : ''}`);
    }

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
      (detectedCity) =>
        setLocationState((prev) => ({
          ...prev,
          source: 'gps',
          city: detectedCity,
          timestamp: new Date().toISOString(),
        })),
      (alert) => setGeoAlert(alert),
    );
    return () => {
      void geoRadarService.stopWatching();
    };
  }, []);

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
  const handleStartVoice = async () => {
    await voiceService.startRecording();
    setIsRecording(true);
  };

  const handleStopVoiceAndSave = async (targetDateIso: string) => {
    setIsRecording(false);
    const result = await voiceService.stopRecording(currentCity, undefined, targetDateIso);

    if (result.queuedOffline || !result.extracted) {
      if (result.audioEntry) {
        setAudioQueue((prev) => [result.audioEntry!, ...prev]);
      }
      showToast('Audio conservé (hors-ligne ou transcription impossible)');
      return;
    }

    // Montre la tâche extraite à l'utilisateur pour validation avant programmation
    setPendingVoiceDraft({ draft: result.extracted });
  };

  const handleConfirmVoiceDraft = async (validatedTask: Tache) => {
    void requestWebNotificationPermission();
    await dbService.addTache(validatedTask);
    setTaches((prev) => [validatedTask, ...prev]);

    if (pendingVoiceDraft?.sourceAudioId) {
      const remainingAudio = await dbService.deleteFileAudio(pendingVoiceDraft.sourceAudioId);
      setAudioQueue(remainingAudio);
    }

    setPendingVoiceDraft(null);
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
    const phrase = entry.transcription?.trim() || `Mémo vocal à ${currentCity}`;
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
          currentCity={currentCity}
          locationState={locationState}
          lieux={lieux}
          taches={taches}
          audioList={unresolvedAudioList}
          remarques={remarques}
          weather={weather}
          isLocatingGps={isLocatingGps}
          isRestMode={isRestMode}
          isOnline={isOnline}
          toastMessage={toastMessage}
          flashTask={flashTask}
          geoAlert={geoAlert}
          webAlarmPopup={webAlarmPopup}
          onDismissWebAlarm={() => setWebAlarmPopup(null)}
          onRefreshGps={() => handleRefreshGps(false)}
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
        />
      )}

      <CreateModal
        isOpen={createModalDateIso !== null}
        initialMode={createModalMode}
        targetDateIso={createModalDateIso ?? todayIso}
        currentCity={currentCity}
        isRecording={isRecording}
        onClose={() => setCreateModalDateIso(null)}
        onStartVoice={handleStartVoice}
        onStopVoiceAndSave={handleStopVoiceAndSave}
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
        onSimulateVoicePhrase={handleSimulateVoicePhrase}
        onSyncNow={() => runCloudSync(true)}
        onTestAlarm={handleTestNativeAlarm}
      />
    </div>
  );
};

export default App;
