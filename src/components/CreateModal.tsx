import React, { useEffect, useState } from 'react';
import { Mic, Repeat, Send, Square, X } from 'lucide-react';
import {
  ACTIVITES,
  type ActiviteType,
  type FrequenceTache,
} from '../types/models';
import { formatFrenchShortDate } from '../utils/dates';
import { triggerHaptic } from '../utils/haptics';

interface CreateModalProps {
  isOpen: boolean;
  targetDateIso: string;
  currentCity: string;
  isRecording: boolean;
  onClose: () => void;
  onStartVoice: () => Promise<void>;
  onStopVoiceAndSave: (targetDateIso: string) => Promise<void>;
  onCreateFromText: (input: {
    text: string;
    targetDateIso: string;
    heure?: string;
    activite?: ActiviteType;
    frequence?: FrequenceTache;
  }) => Promise<void>;
}

function formatTimer(seconds: number): string {
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export const CreateModal: React.FC<CreateModalProps> = ({
  isOpen,
  targetDateIso,
  currentCity,
  isRecording,
  onClose,
  onStartVoice,
  onStopVoiceAndSave,
  onCreateFromText,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [textInput, setTextInput] = useState('');
  const [heureInput, setHeureInput] = useState('');
  const [frequence, setFrequence] = useState<FrequenceTache>('ponctuel');
  const [activite, setActivite] = useState<ActiviteType | 'auto'>('auto');
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const handleVoiceAction = async () => {
    await triggerHaptic('heavy');
    if (!isRecording) {
      await onStartVoice();
    } else {
      await onStopVoiceAndSave(targetDateIso);
      onClose();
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
        targetDateIso,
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Créer une tâche ou un mémo vocal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
    >
      <div
        className="w-full max-w-md rounded-t-3xl bg-[#F7F7F5] text-[#2D3436] shadow-2xl sm:rounded-3xl"
        style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
      >
        {/* En-tête */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-[#0F2537]">Ajouter un rappel</h2>
            <p className="text-xs font-medium text-[#636E72]">
              {formatFrenchShortDate(targetDateIso)} · {currentCity}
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

        <div className="space-y-5 p-5">
          {/* Bloc 1 : Dictée vocale avec anneau pulsant rouge + compteur 00:03 */}
          <div className="flex flex-col items-center rounded-2xl bg-white p-5 shadow-card">
            <div className="relative flex items-center justify-center">
              {isRecording && (
                <>
                  <span className="absolute h-28 w-28 animate-ping rounded-full bg-red-500/25" />
                  <span className="absolute h-24 w-24 rounded-full border-4 border-red-500/60" />
                </>
              )}
              <button
                type="button"
                onClick={handleVoiceAction}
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
              <div className="mt-4 flex flex-col items-center gap-2.5">
                <span className="font-mono text-2xl font-bold tracking-wider text-red-600">
                  {formatTimer(elapsedSec)}
                </span>
                <button
                  type="button"
                  onClick={handleVoiceAction}
                  className="rounded-full bg-red-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm active:scale-95"
                >
                  Arrêter et enregistrer
                </button>
              </div>
            ) : (
              <p className="mt-3 text-center text-xs font-medium text-[#636E72]">
                Appuyez pour dicter en français, arabe ou darja
                <br />
                (converti automatiquement en tâche · audio gardé seulement si hors-ligne)
              </p>
            )}
          </div>

          {/* Bloc 2 : Saisie texte rapide (tâche, remarque ou routine quotidienne) */}
          <form onSubmit={handleSubmitText} className="space-y-3 rounded-2xl bg-white p-4 shadow-card">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-[#636E72]">
                Ou écrire une tâche / remarque
              </span>
              <textarea
                rows={2}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Ex : كل يوم à 7h faire manger mon bétail, ou Achat filtre à Aïn Oussara..."
                className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-3 py-2.5 text-sm text-[#2D3436] focus:border-[#0F2537] focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#636E72]">Heure (optionnel)</span>
                <input
                  type="time"
                  value={heureInput}
                  onChange={(e) => setHeureInput(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 bg-[#F7F7F5] px-2.5 py-2 text-xs font-semibold"
                />
              </label>

              <div className="space-y-1">
                <span className="block text-[11px] font-semibold text-[#636E72]">Fréquence</span>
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
              <span>{isSubmitting ? 'Analyse…' : 'Enregistrer'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
