import React, { useCallback, useEffect, useState } from 'react';
import { dbService } from './db/storage';
import { HomeScreen } from './components/HomeScreen';
import { PlanningScreen } from './components/PlanningScreen';
import { BilanScreen } from './components/BilanScreen';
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

  const loadData = useCallback(async () => {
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

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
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

  const handleRecordVoiceNote = async (durationMs: number) => {
    const newEntry: FileAudio = {
      id: `aud-${Date.now()}`,
      tache_id: null,
      chemin_fichier: `offline_notes/note_${Date.now()}.m4a`,
      donnees_base64: null,
      duree_ms: durationMs,
      statut: 'en_attente',
      cree_le: new Date().toISOString(),
    };
    await dbService.addFileAudio(newEntry);
    setAudioQueue((prev) => [newEntry, ...prev]);
  };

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
          audioQueueCount={audioQueue.length}
          onSelectDay={handleSelectDayFromHome}
          onOpenBilan={() => setScreen('bilan')}
          onToggleRestMode={() => setIsRestMode((prev) => !prev)}
          onChangeCity={setCurrentCity}
          onRecordVoiceNote={handleRecordVoiceNote}
        />
      )}

      {screen === 'planning' && (
        <PlanningScreen
          initialDay={selectedDay}
          taches={taches}
          onToggleTask={handleToggleTask}
          onBack={() => setScreen('accueil')}
        />
      )}

      {screen === 'bilan' && (
        <BilanScreen
          taches={taches}
          onReportTomorrow={handleReportAllTomorrow}
          onCancelTasks={handleCancelPendingTasks}
          onBack={() => setScreen('accueil')}
        />
      )}
    </div>
  );
};

export default App;
