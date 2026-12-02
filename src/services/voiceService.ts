import { Network } from '@capacitor/network';
import { dbService } from '../db/storage';
import { routeToAI, type ExtractedTaskPayload } from './aiRouter';
import type { FileAudio, Tache } from '../types/models';

export interface VoiceStopResult {
  audioEntry: FileAudio;
  extracted: ExtractedTaskPayload | null;
  queuedOffline: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as new () => SpeechRecognitionLike) : null;
}

/**
 * Son de confirmation discret synthétisé via Web Audio API (aucun fichier externe requis).
 */
export function playConfirmTone(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12); // A5
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
    setTimeout(() => {
      void ctx.close();
    }, 300);
  } catch {
    // Ignore audio context restrictions
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

class VoiceService {
  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private audioChunks: Blob[] = [];
  private recognition: SpeechRecognitionLike | null = null;
  private liveTranscript = '';
  private startTimestamp = 0;
  private isRecording = false;
  private networkUnsubscribe: (() => Promise<void>) | null = null;

  async startRecording(): Promise<{ hasHardwareMic: boolean }> {
    if (this.isRecording) return { hasHardwareMic: Boolean(this.mediaRecorder) };

    this.audioChunks = [];
    this.liveTranscript = '';
    this.startTimestamp = Date.now();
    this.isRecording = true;

    let hasHardwareMic = false;

    // 1. Capture audio réelle via MediaRecorder (repli propre si micro absent sur PC)
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof MediaRecorder !== 'undefined'
    ) {
      try {
        this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';

        this.mediaRecorder = mimeType
          ? new MediaRecorder(this.mediaStream, { mimeType })
          : new MediaRecorder(this.mediaStream);

        this.mediaRecorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) {
            this.audioChunks.push(ev.data);
          }
        };
        this.mediaRecorder.start(250);
        hasHardwareMic = true;
      } catch {
        // Pas de micro ou permission refusée : repli propre sans bloquer l'app
        this.mediaRecorder = null;
        this.mediaStream = null;
      }
    }

    // 2. Reconnaissance vocale parallèle si disponible (fr-FR / darja latin)
    const SpeechCtor = getSpeechRecognitionCtor();
    if (SpeechCtor) {
      try {
        this.recognition = new SpeechCtor();
        this.recognition.lang = 'fr-FR';
        this.recognition.continuous = true;
        this.recognition.interimResults = true;
        this.recognition.onresult = (ev: SpeechRecognitionEventLike) => {
          const parts: string[] = [];
          for (let i = 0; i < ev.results.length; i += 1) {
            const item = ev.results[i]?.[0]?.transcript;
            if (item) parts.push(item.trim());
          }
          this.liveTranscript = parts.join(' ').trim();
        };
        this.recognition.onerror = () => {
          // Ignore silently
        };
        this.recognition.start();
      } catch {
        this.recognition = null;
      }
    }

    return { hasHardwareMic };
  }

  async stopRecording(
    currentCity: string,
    manualFallbackText?: string,
    targetDateIso?: string,
  ): Promise<VoiceStopResult> {
    const durationMs = Math.max(600, Date.now() - this.startTimestamp);
    this.isRecording = false;

    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }

    let base64Audio: string | null = null;
    let mimeType = 'audio/webm';

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      const recorder = this.mediaRecorder;
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });

      mimeType = recorder.mimeType || 'audio/webm';
      if (this.audioChunks.length > 0) {
        const blob = new Blob(this.audioChunks, { type: mimeType });
        try {
          base64Audio = await blobToBase64(blob);
        } catch {
          base64Audio = null;
        }
      }
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    this.mediaRecorder = null;

    // Son de confirmation discret
    playConfirmTone();

    const transcript = (
      manualFallbackText?.trim() ||
      this.liveTranscript.trim() ||
      `Mémo vocal enregistré à ${currentCity}`
    ).trim();

    const online = await this.isNetworkConnected();

    const audioEntry: FileAudio = {
      id: `aud-${Date.now()}`,
      tache_id: null,
      chemin_fichier: `offline_notes/note_${Date.now()}.webm`,
      donnees_base64: base64Audio,
      mime_type: mimeType,
      transcription: transcript,
      duree_ms: durationMs,
      statut: online ? 'traite' : 'en_attente',
      cree_le: new Date().toISOString(),
    };

    await dbService.addFileAudio(audioEntry);

    if (!online) {
      return {
        audioEntry,
        extracted: null,
        queuedOffline: true,
      };
    }

    const extracted = await routeToAI(transcript, currentCity, true, targetDateIso);
    return {
      audioEntry,
      extracted,
      queuedOffline: false,
    };
  }

  async isNetworkConnected(): Promise<boolean> {
    try {
      const status = await Network.getStatus();
      return status.connected;
    } catch {
      return typeof navigator !== 'undefined' ? navigator.onLine : true;
    }
  }

  /**
   * Traite automatiquement la file d'attente vocale hors-ligne dès le retour du réseau.
   */
  async processOfflineQueue(
    fallbackCity: string,
    onTaskCreated: (task: Tache) => void,
  ): Promise<number> {
    const online = await this.isNetworkConnected();
    if (!online) return 0;

    const queue = await dbService.getFileAudio();
    const pending = queue.filter((item) => item.statut === 'en_attente');
    let processedCount = 0;

    for (const item of pending) {
      try {
        const text = item.transcription?.trim() || `Mémo vocal à ${fallbackCity}`;
        const extracted = await routeToAI(text, fallbackCity, true);
        const newTask: Tache = {
          id: `t-aud-${Date.now()}-${processedCount}`,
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
        await dbService.updateFileAudioStatut(item.id, 'traite', newTask.id);
        onTaskCreated(newTask);
        processedCount += 1;
      } catch {
        await dbService.updateFileAudioStatut(item.id, 'erreur');
      }
    }

    return processedCount;
  }

  /**
   * Écoute le retour d'une connexion stable via @capacitor/network.
   */
  async startNetworkWatcher(
    onStatusChange: (connected: boolean, connectionType: string) => void,
  ): Promise<void> {
    try {
      const initial = await Network.getStatus();
      onStatusChange(initial.connected, initial.connectionType);

      const handle = await Network.addListener('networkStatusChange', (status) => {
        onStatusChange(status.connected, status.connectionType);
      });
      this.networkUnsubscribe = async () => {
        await handle.remove();
      };
    } catch {
      // Fallback événements navigateur
      const onOnline = () => onStatusChange(true, 'wifi');
      const onOffline = () => onStatusChange(false, 'none');
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      this.networkUnsubscribe = async () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      };
    }
  }

  async stopNetworkWatcher(): Promise<void> {
    if (this.networkUnsubscribe) {
      await this.networkUnsubscribe();
      this.networkUnsubscribe = null;
    }
  }

  /**
   * Rejoue un enregistrement audio local stocké en base64 dans file_audio.
   */
  playAudioEntry(entry: FileAudio): boolean {
    if (!entry.donnees_base64) return false;
    try {
      const mime = entry.mime_type || 'audio/webm';
      const audio = new Audio(`data:${mime};base64,${entry.donnees_base64}`);
      void audio.play();
      return true;
    } catch {
      return false;
    }
  }
}

export const voiceService = new VoiceService();
