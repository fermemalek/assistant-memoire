import React, { useCallback, useEffect, useRef, useState } from 'react';
import { dbService } from './db/storage';
import { HomeScreen } from './components/HomeScreen';
import { PlanningScreen } from './components/PlanningScreen';
import { BilanScreen } from './components/BilanScreen';
import { TechMenuModal } from './components/TechMenuModal';
import { routeToAI, type ExtractedTaskPayload } from './services/aiRouter';
import { voiceService } from './services/voiceService';
import { geoRadarService, type GeoAlertEvent } from './services/geoRadarService';
import {
  ensureRecoveryKey,
  getBackupBadgeLabel,
  runDailyEncryptedBackup,
} from './services/backupService';
import { speakText } from './utils/speech';
import type { AppScreen, FileAudio, JourSemaine, Lieu, Tache } from './types/models';

export const App: React.FC = () => {
  const [screen, setScreen] = useState<AppScreen>('accueil');
  const [selectedDay, setSelectedDay] = useState<JourSemaine>('Lun');
  const [currentCity, setCurrentCity] = useState<string>('Alger');
  const [isRestMode, setIsRestMode] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [taches, setTaches] = useState<Tache[]>([]);
  const [lieux, setLieux] = useState<Lieu[]>([]);
  const [audioQueue, setAudioQueue] = useState<FileAudio[]>([]);
  const [isReady, setIsReady] = useState<boolean>(false);

  // États Étape 1B : capture vocale, validation éclair 3s, GPS, sauvegarde, menu caché
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [voiceStatusMessage, setVoiceStatusMessage] = useState<string | null>(null);
  const [flashTask, setFlashTask] = useState<ExtractedTaskPayload | null>(null);
  const [geoAlert, setGeoAlert] = useState<GeoAlertEvent | null>(null);
  const [backupBadgeLabel, setBackupBadgeLabel] = useState<string>(() =>
    getBackupBadgeLabel(),
  );
  const [isTechMenuOpen, setIsTechMenuOpen] = useState<boolean>(false);

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestContextRef = useRef<{ taches: Tache[]; isRestMode: boolean; currentCity: string }>({
    taches: [],
    isRestMode: false,
    currentCity: 'Alger',
  });

  useEffect(() => {
    latestContextRef.current = { taches, isRestMode, currentCity };
  }, [taches, isRestMode, currentCity]);

  const showTransientVoiceStatus = useCallback((msg: string, durationMs = 2600) => {
    setVoiceStatusMessage(msg);
    setTimeout(() => {
      setVoiceStatusMessage((current) => (current === msg ? null : current));
    }, durationMs);
  }, []);

  const loadData = useCallback(async () => {
    ensureRecoveryKey();
    await dbService.init();
    const [loadedTaches, loadedLieux, loadedAudio] = await Promise.all([
      dbService.getTaches(),
      dbService.getLieux(),
      dbService.getFileAudio(),
    ]);
    setTaches(loadedTaches);
    setLieux(loadedLieux);
    setAudioQueue(loadedAudio);
    setIsReady(true);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
          date: new Date().toISOString().slice(0, 10),
          lieu_wilaya: extracted.lieu_wilaya,
          lieu_personnalise: extracted.lieu_personnalise,
          activite: extracted.activite,
          statut: 'a_faire',
          montant_dzd: extracted.montant_dzd,
        };
        await dbService.addTache(newTask);
        setTaches((prev) => [newTask, ...prev]);
        setFlashTask(null);
        flashTimerRef.current = null;
        showTransientVoiceStatus('Tâche enregistrée');
      }, 3000);
    },
    [showTransientVoiceStatus],
  );

  const handleCancelFlashTask = useCallback(() => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setFlashTask(null);
    showTransientVoiceStatus('Ajout annulé');
  }, [showTransientVoiceStatus]);

  // Traitement automatique de la file hors-ligne + sauvegarde quotidienne dès retour réseau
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
      showTransientVoiceStatus(
        `${processed} mémo${processed > 1 ? 's' : ''} hors-ligne traité${processed > 1 ? 's' : ''}`,
      );
    }

    const backupRes = await runDailyEncryptedBackup(false);
    if (backupRes.ok) {
      setBackupBadgeLabel(getBackupBadgeLabel());
    }
  }, [showTransientVoiceStatus]);

  // Surveillance réseau (@capacitor/network)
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

  // Radar GPS adaptatif (@capacitor/geolocation + @capacitor/local-notifications)
  useEffect(() => {
    void geoRadarService.startWatching(
      () => ({
        taches: latestContextRef.current.taches,
        isRestMode: latestContextRef.current.isRestMode,
      }),
      (detectedCity) => setCurrentCity(detectedCity),
      (alert) => setGeoAlert(alert),
    );
    return () => {
      void geoRadarService.stopWatching();
    };
  }, []);

  const handleSelectDayFromHome = (day: JourSemaine) => {
    setSelectedDay(day);
    setScreen('planning');
  };

  const handleToggleTask = async (id: string) => {
    const target = taches.find((t) => t.id === id);
    if (!target) return;
    const nextStatut = target.statut === 'fait' ? 'a_faire' : 'fait';
    await dbService.updateTacheStatut(id, nextStatut);
    setTaches((prev) => prev.map((t) => (t.id === id ? { ...t, statut: nextStatut } : t)));
  };

  const handleReportAllTomorrow = async (ids: string[]) => {
    const updated = await dbService.reporterTachesVersDemain(ids);
    setTaches(updated);
  };

  const handleCancelPendingTasks = async (ids: string[]) => {
    const remaining = await dbService.deleteTaches(ids);
    setTaches(remaining);
  };

  const handleToggleMicRecording = async () => {
    if (!isRecording) {
      const { hasHardwareMic } = await voiceService.startRecording();
      setIsRecording(true);
      setVoiceStatusMessage(
        hasHardwareMic
          ? 'Écoute en cours… Appuyez pour terminer'
          : 'Micro PC absent — mode mémo hors-ligne actif…',
      );
      return;
    }

    setIsRecording(false);
    setVoiceStatusMessage('Analyse en cours…');
    const result = await voiceService.stopRecording(currentCity);
    setAudioQueue((prev) => [result.audioEntry, ...prev]);

    if (result.queuedOffline || !result.extracted) {
      showTransientVoiceStatus('Enregistré en file hors-ligne (écoutable dans Planning)', 3200);
      return;
    }

    setVoiceStatusMessage(null);
    scheduleFlashValidation(result.extracted);
  };

  const handleSimulateVoicePhrase = async (phrase: string) => {
    const extracted = await routeToAI(phrase, currentCity, isOnline);
    scheduleFlashValidation(extracted);
  };

  const handleSimulateGpsApproach = async (city: string, speedKmh: number) => {
    setCurrentCity(city);
    const alert = await geoRadarService.simulateApproach(city, speedKmh, taches, isRestMode);
    if (alert) {
      setGeoAlert(alert);
    } else if (isRestMode) {
      showTransientVoiceStatus('Mode Repos actif : alerte GPS bloquée');
    }
  };

  const handlePlayAudioNote = (entry: FileAudio) => {
    const playedBlob = voiceService.playAudioEntry(entry);
    if (!playedBlob && entry.transcription) {
      speakText(entry.transcription);
    }
  };

  const pendingOfflineAudio = audioQueue.filter((a) => a.statut === 'en_attente');

  if (!isReady) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F7F7F5] text-[#0F2537]">
        <p className="text-base font-semibold">Chargement local…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto h-full w-full max-w-md overflow-hidden bg-[#F7F7F5] shadow-sm">
      {screen === 'accueil' && (
        <HomeScreen
          selectedDay={selectedDay}
          currentCity={currentCity}
          lieux={lieux}
          taches={taches}
          isRestMode={isRestMode}
          isOnline={isOnline}
          audioQueueCount={pendingOfflineAudio.length}
          isRecording={isRecording}
          voiceStatusMessage={voiceStatusMessage}
          flashTask={flashTask}
          geoAlert={geoAlert}
          onSelectDay={handleSelectDayFromHome}
          onOpenBilan={() => setScreen('bilan')}
          onToggleRestMode={() => {
            setIsRestMode((prev) => {
              const next = !prev;
              if (next) setGeoAlert(null);
              return next;
            });
          }}
          onChangeCity={setCurrentCity}
          onToggleMicRecording={handleToggleMicRecording}
          onCancelFlashTask={handleCancelFlashTask}
          onDismissGeoAlert={() => setGeoAlert(null)}
          onSyncNow={handleNetworkStableSync}
          onOpenTechMenu={() => setIsTechMenuOpen(true)}
        />
      )}

      {screen === 'planning' && (
        <PlanningScreen
          initialDay={selectedDay}
          taches={taches}
          offlineAudioQueue={pendingOfflineAudio}
          onPlayAudioNote={handlePlayAudioNote}
          onToggleTask={handleToggleTask}
          onBack={() => setScreen('accueil')}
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

      <TechMenuModal
        isOpen={isTechMenuOpen}
        isRestMode={isRestMode}
        onClose={() => setIsTechMenuOpen(false)}
        onConfigSaved={(msg) => showTransientVoiceStatus(msg)}
        onSimulateGpsApproach={handleSimulateGpsApproach}
        onBackupCompleted={(label) => setBackupBadgeLabel(label)}
        onSimulateVoicePhrase={handleSimulateVoicePhrase}
      />
    </div>
  );
};

export default App;
