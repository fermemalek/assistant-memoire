import React, { useEffect, useState } from 'react';
import { Calendar, Mic, NotebookPen, Repeat, Send, Square, Volume2, X } from 'lucide-react';
import {
  ACTIVITES,
  type ActiviteType,
  type FrequenceTache,
} from '../types/models';
import type { SpeechLocale } from '../plugins/nativeSpeech';
import type { VoiceCaptureMode } from '../services/voiceService';
import { addDaysIso, formatFrenchShortDate, toIsoDate } from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';
import { TimeInput24h } from './TimeInput24h';

export type CreateMode = 'tache' | 'remarque';

interface CreateModalProps {
  isOpen: boolean;
  initialMode: CreateMode;
  targetDateIso: string;
  currentCity: string;
  isRecording: boolean;
  partialTranscript?: string;
  voiceDiagnostic?: string | null;
  onClose: () => void;
  onStartVoice: (options: { locale: SpeechLocale; mode: VoiceCaptureMode }) => Promise<void>;
  onStopVoiceAndSave: (targetDateIso: string) => Promise<boolean>;
  onStopVoiceForRemark: () => Promise<string | null>;
  onCreateFromText: (input: {
    text: string;
    targetDateIso: string;
    heure?: string;
    activite?: ActiviteType;
    frequence?: FrequenceTache;
  }) => Promise<void>;
  onCreateRemarque: (text: string) => Promise<void>;
}

function formatTimer(seconds: number): string {
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export const CreateModal: React.FC<CreateModalProps> = ({
  isOpen,
  initialMode,
  targetDateIso,
  currentCity,
  isRecording,
  partialTranscript = '',
  voiceDiagnostic = null,
  onClose,
  onStartVoice,
  onStopVoiceAndSave,
  onStopVoiceForRemark,
  onCreateFromText,
  onCreateRemarque,
}) => {
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [selectedDate, setSelectedDate] = useState<string>(targetDateIso);
  const [speechLocale, setSpeechLocale] = useState<SpeechLocale>('fr-FR');
  const [activeVoiceMode, setActiveVoiceMode] = useState<VoiceCaptureMode>('dictation');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [textInput, setTextInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [heureInput, setHeureInput] = useState('');
  const [frequence, setFrequence] = useState<FrequenceTache>('ponctuel');
  const [activite, setActivite] = useState<ActiviteType | 'auto'>('auto');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setSelectedDate(targetDateIso);
    }
  }, [isOpen, initialMode, targetDateIso]);

  useEffect(() => {
    if (!isRecording) {
      setElapsedSec(0);
      return;
    }
    const interval = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isRecording]);

  if (!isOpen) return null;

  const todayIso = toIsoDate(new Date());
  const tomorrowIso = addDaysIso(todayIso, 1);
  const in7DaysIso = addDaysIso(todayIso, 7);

  const handleVoiceAction = async (captureMode: VoiceCaptureMode = 'dictation') => {
    await triggerHaptic('heavy');
    if (!isRecording) {
      setActiveVoiceMode(captureMode);
      await onStartVoice({ locale: speechLocale, mode: captureMode });
    } else {
      const success = await onStopVoiceAndSave(selectedDate);
      // Conserver le formulaire et le diagnostic si aucune transcription n'a été obtenue.
      if (success) onClose();
    }
  };

  const handleSubmitText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await triggerHaptic('medium');
      await onCreateFromText({
        text: textInput.trim(),
        targetDateIso: selectedDate,
        heure: heureInput.trim() || undefined,
        activite: activite === 'auto' ? undefined : activite,
        frequence: frequence === 'quotidien' ? 'quotidien' : undefined,
      });
      setTextInput('');
      setHeureInput('');
      setFrequence('ponctuel');
      setActivite('auto');
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemarkDictation = async () => {
    await triggerHaptic('heavy');
    if (!isRecording) {
      await onStartVoice({ locale: speechLocale, mode: 'dictation' });
    } else {
      const saved = await onStopVoiceForRemark();
      if (saved) {
        setNoteInput('');
        onClose();
      }
    }
  };

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await triggerHaptic('medium');
      await onCreateRemarque(noteInput.trim());
      setNoteInput('');
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Créer une tâche ou une remarque"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
    >
      <div
        className="max-h-[94vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#F7F7F5] text-[#2D3436] shadow-2xl sm:rounded-3xl"
        style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
      >
        {/* En-tête */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-[#0F2537]">
              {mode === 'tache' ? 'Ajouter un rappel' : 'Ajouter une remarque'}
            </h2>
            <p className="text-xs font-medium text-[#636E72]">
              {mode === 'tache'
                ? `${formatFrenchShortDate(selectedDate)} · ${currentCity || 'Position inconnue'}`
                : 'Note libre · sans date ni heure'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EAEAE6] text-[#2D3436]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Choix clair : Tâche / Rendez-vous  ≠  Remarque */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#EAEAE6] p-1.5">
            <button
              type="button"
              disabled={isRecording}
              onClick={() => setMode('tache')}
              className={`rounded-xl py-2.5 text-sm font-bold transition ${
                mode === 'tache'
                  ? 'bg-[#0F2537] text-white shadow-sm'
                  : 'text-[#2D3436]'
              }`}
            >
              Tâche / Rendez-vous
            </button>
            <button
              type="button"
              disabled={isRecording}
              onClick={() => setMode('remarque')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold transition ${
                mode === 'remarque'
                  ? 'bg-[#0F2537] text-white shadow-sm'
                  : 'text-[#2D3436]'
              }`}
            >
              <NotebookPen className="h-4 w-4" />
              Remarque
            </button>
          </div>

          {mode === 'remarque' ? (
            /* Mode Remarque : note textuelle libre (aucune date, heure ni alarme) */
            <form
              onSubmit={handleSubmitNote}
              className="space-y-3 rounded-2xl bg-white p-4 shadow-card"
            >
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-[#636E72]">
                  Votre remarque
                </span>
                <textarea
                  rows={5}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Ex : Pompe n°2 bruyante, vérifier le roulement. Code du portail : 4821."
                  className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2.5 text-sm text-[#2D3436] focus:border-[#0F2537] focus:outline-none"
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#636E72]">Langue</span>
                <select value={speechLocale} onChange={(e) => setSpeechLocale(e.target.value as SpeechLocale)} disabled={isRecording} className="rounded-lg border border-stone-300 bg-white px-2 py-2 text-sm">
                  <option value="fr-FR">Français</option>
                  <option value="ar-DZ">Darja / arabe algérien</option>
                </select>
              </div>
              <button type="button" onClick={handleRemarkDictation} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0F2537] py-3 text-sm font-bold text-white">
                <Mic className="h-5 w-5" />
                {isRecording ? 'Terminer et enregistrer la remarque' : 'Dicter une remarque'}
              </button>
              {partialTranscript && <p className="rounded-lg bg-emerald-50 p-3 text-sm">{partialTranscript}</p>}
              {voiceDiagnostic && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{voiceDiagnostic}</p>}
              <p className="text-[11px] font-medium text-[#636E72]">La dictée est enregistrée comme remarque, sans créer de tâche ni de rappel.</p>
              <button
                type="submit"
                disabled={!noteInput.trim() || isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#2E7D32] py-3 text-sm font-bold text-white shadow-sm transition-transform active:scale-[0.99] disabled:opacity-50"
              >
                <NotebookPen className="h-4 w-4" />
                <span>{isSubmitting ? 'Enregistrement…' : 'Enregistrer la remarque'}</span>
              </button>
            </form>
          ) : (
            <>
              {/* Date modifiable + raccourcis rapides (partagée par les parcours voix ET texte) */}
              <div className="space-y-2 rounded-2xl bg-white p-3.5 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#636E72]">
                    <Calendar className="h-3.5 w-3.5 text-[#0F2537]" />
                    Date prévue
                  </label>
                  <input
                    type="date"
                    aria-label="Date prévue"
                    value={selectedDate}
                    disabled={isRecording}
                    onChange={(e) => {
                      if (e.target.value) setSelectedDate(e.target.value);
                    }}
                    className="rounded-xl border border-stone-300 bg-[#F7F7F5] px-2.5 py-1 text-xs font-bold text-[#0F2537] focus:border-[#0F2537] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: "Aujourd'hui", iso: todayIso },
                    { label: 'Demain', iso: tomorrowIso },
                    { label: 'Dans 7 jours', iso: in7DaysIso },
                  ].map((shortcut) => (
                    <button
                      key={shortcut.label}
                      type="button"
                      disabled={isRecording}
                      onClick={() => setSelectedDate(shortcut.iso)}
                      className={`rounded-xl px-2 py-1.5 text-[11px] font-bold transition ${
                        selectedDate === shortcut.iso
                          ? 'bg-[#0F2537] text-white'
                          : 'bg-[#F0F0EC] text-[#2D3436]'
                      }`}
                    >
                      {shortcut.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dictée vocale native Android / PWA + sélecteur langue + mémo audio durable */}
              <div className="flex flex-col items-center rounded-2xl bg-white p-4 shadow-card">
                <div className="mb-3 flex w-full items-center justify-center gap-1.5">
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={() => setSpeechLocale('fr-FR')}
                    className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                      speechLocale === 'fr-FR'
                        ? 'bg-[#0F2537] text-white'
                        : 'bg-[#EAEAE6] text-[#2D3436]'
                    }`}
                  >
                    Français (FR)
                  </button>
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={() => setSpeechLocale('ar-DZ')}
                    className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                      speechLocale === 'ar-DZ'
                        ? 'bg-[#0F2537] text-white'
                        : 'bg-[#EAEAE6] text-[#2D3436]'
                    }`}
                  >
                    العربية · الدارجة (DZ)
                  </button>
                </div>

                <div className="relative flex items-center justify-center">
                  {isRecording && (
                    <>
                      <span className="absolute h-28 w-28 animate-ping rounded-full bg-red-500/25" />
                      <span className="absolute h-24 w-24 rounded-full border-4 border-red-500/60" />
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleVoiceAction('dictation')}
                    aria-label={isRecording ? 'Arrêter la dictée' : 'Démarrer la dictée vocale'}
                    className={`relative z-10 flex h-20 w-20 items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 ${
                      isRecording ? 'bg-red-600' : 'bg-[#0F2537]'
                    }`}
                  >
                    {isRecording ? (
                      <Square className="h-7 w-7 fill-current" />
                    ) : (
                      <Mic className="h-9 w-9" />
                    )}
                  </button>
                </div>

                {isRecording ? (
                  <div className="mt-3 flex w-full flex-col items-center gap-2">
                    <span className="font-mono text-xl font-bold tracking-wider text-red-600">
                      {formatTimer(elapsedSec)}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {activeVoiceMode === 'audio_memo'
                        ? 'Enregistrement mémo audio…'
                        : `Écoute (${speechLocale === 'ar-DZ' ? 'Arabe / Darja' : 'Français'})…`}
                    </span>
                    {partialTranscript && (
                      <p className="w-full rounded-xl bg-slate-50 px-3 py-2 text-center text-xs font-medium text-[#0F2537] border border-slate-200">
                        « {partialTranscript} »
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleVoiceAction(activeVoiceMode)}
                      className="rounded-full bg-red-600 px-5 py-2 text-xs font-bold text-white shadow-sm active:scale-95"
                    >
                      Arrêter et analyser
                    </button>
                  </div>
                ) : (
                  <div className="mt-3 flex w-full flex-col items-center gap-2">
                    <p className="text-center text-xs font-medium text-[#636E72]">
                      Dictée vocale (validation avant programmation)
                    </p>
                    {voiceDiagnostic && (
                      <p className="w-full rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-[11px] font-semibold text-amber-900">
                        {voiceDiagnostic}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleVoiceAction('audio_memo')}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F0EC] px-3 py-1.5 text-[11px] font-bold text-[#0F2537] active:scale-95"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      Enregistrer un mémo audio (hors-ligne)
                    </button>
                  </div>
                )}
              </div>

              {/* Saisie texte rapide (format 24h strict, sans heure imposée) */}
              <form
                onSubmit={handleSubmitText}
                className="space-y-3 rounded-2xl bg-white p-4 shadow-card"
              >
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#636E72]">
                    Ou écrire une tâche
                  </span>
                  <textarea
                    rows={2}
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Ex : كل يوم à 07:00 faire manger mon bétail, ou Achat filtre à Aïn Oussara..."
                    className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2.5 text-sm text-[#2D3436] focus:border-[#0F2537] focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <span className="block text-[11px] font-semibold text-[#636E72]">
                      Heure (optionnelle · 24h)
                    </span>
                    <TimeInput24h value={heureInput} onChange={setHeureInput} />
                  </div>

                  <div className="space-y-1">
                    <span className="block text-[11px] font-semibold text-[#636E72]">
                      Fréquence
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setFrequence((prev) => (prev === 'quotidien' ? 'ponctuel' : 'quotidien'))
                      }
                      className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                        frequence === 'quotidien'
                          ? 'border-[#0F2537] bg-[#0F2537] text-white'
                          : 'border-stone-300 bg-[#F7F7F5] text-[#2D3436]'
                      }`}
                    >
                      <Repeat className="h-3.5 w-3.5" />
                      {frequence === 'quotidien' ? 'Tous les jours' : 'Une seule fois'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(['auto', ...ACTIVITES] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setActivite(item)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        activite === item
                          ? 'bg-[#0F2537] text-white'
                          : 'bg-[#EAEAE6] text-[#2D3436]'
                      }`}
                    >
                      {item === 'auto' ? 'Auto (IA)' : item}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={!textInput.trim() || isSubmitting}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#2E7D32] py-3 text-sm font-bold text-white shadow-sm transition-transform active:scale-[0.99] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>{isSubmitting ? 'Analyse…' : 'Analyser et valider'}</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
