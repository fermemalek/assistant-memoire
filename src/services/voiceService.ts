import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { dbService } from '../db/storage';
import { NativeSpeech, type SpeechLocale } from '../plugins/nativeSpeech';
import { routeToAI, type ExtractedTaskPayload } from './aiRouter';
import type { FileAudio, Tache } from '../types/models';

export type VoiceCaptureMode = 'dictation' | 'audio_memo';
export type VoiceEngineUsed = 'native_speech' | 'web_speech' | 'audio_only';

export interface VoiceStartResult {
  started: boolean;
  hasHardwareMic: boolean;
  engine: VoiceEngineUsed;
  errorCode?: string;
  errorMessage?: string;
}

export interface VoiceStopResult {
  audioEntry: FileAudio | null;
  extracted: ExtractedTaskPayload | null;
  queuedOffline: boolean;
  transcript?: string;
  engine: VoiceEngineUsed;
  errorCode?: string;
  errorMessage?: string;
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
interface SpeechRecognitionErrorEventLike {
  error?: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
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
  private webSpeechError: string | null = null;
  private liveTranscript = '';
  private startTimestamp = 0;
  private isRecording = false;
  private activeEngine: VoiceEngineUsed = 'audio_only';
  private partialListener: PluginListenerHandle | null = null;
  private networkUnsubscribe: (() => Promise<void>) | null = null;

  private async cleanupNativeListeners(): Promise<void> {
    if (this.partialListener) {
      try {
        await this.partialListener.remove();
      } catch {
        // Ignore
      }
      this.partialListener = null;
    }
  }

  private async startMediaRecorder(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      return false;
    }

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
      return true;
    } catch {
      this.mediaRecorder = null;
      this.mediaStream = null;
      return false;
    }
  }

  async checkNativeSpeechAvailability(): Promise<{
    available: boolean;
    permissionGranted: boolean;
  }> {
    if (!Capacitor.isNativePlatform()) {
      return {
        available: Boolean(getSpeechRecognitionCtor()),
        permissionGranted: true,
      };
    }
    try {
      return await NativeSpeech.isAvailable();
    } catch {
      return { available: false, permissionGranted: false };
    }
  }

  async startRecording(options?: {
    locale?: SpeechLocale;
    mode?: VoiceCaptureMode;
    onPartialTranscript?: (text: string) => void;
  }): Promise<VoiceStartResult> {
    if (this.isRecording) {
      return {
        started: true,
        hasHardwareMic: Boolean(this.mediaRecorder) || this.activeEngine === 'native_speech',
        engine: this.activeEngine,
      };
    }

    const locale: SpeechLocale = options?.locale ?? 'fr-FR';
    const mode: VoiceCaptureMode = options?.mode ?? 'dictation';

    this.audioChunks = [];
    this.liveTranscript = '';
    this.webSpeechError = null;
    this.startTimestamp = Date.now();
    this.isRecording = true;
    await this.cleanupNativeListeners();

    // 1. Sur Android natif : utiliser SpeechRecognizer natif SEUL (zéro conflit micro avec MediaRecorder)
    if (Capacitor.isNativePlatform() && mode === 'dictation') {
      try {
        const online = await this.isNetworkConnected();
        this.partialListener = await NativeSpeech.addListener('partialResult', (ev) => {
          if (ev.text?.trim()) {
            this.liveTranscript = ev.text.trim();
            options?.onPartialTranscript?.(this.liveTranscript);
          }
        });

        const startRes = await NativeSpeech.startListening({
          locale,
          preferOffline: !online,
        });

        if (startRes.started) {
          this.activeEngine = 'native_speech';
          return {
            started: true,
            hasHardwareMic: true,
            engine: 'native_speech',
          };
        }

        // Si le moteur vocal natif est indisponible ou refusé, bascule propre vers mémo audio durable
        await this.cleanupNativeListeners();
        const hasMic = await this.startMediaRecorder();
        this.activeEngine = 'audio_only';
        if (!hasMic) {
          this.isRecording = false;
        }
        return {
          started: hasMic,
          hasHardwareMic: hasMic,
          engine: 'audio_only',
          errorCode: startRes.errorCode,
          errorMessage: startRes.errorMessage,
        };
      } catch {
        await this.cleanupNativeListeners();
      }
    }

    // En dictée Web, ne pas ouvrir MediaRecorder en parallèle : certains navigateurs
    // Android coupent SpeechRecognition quand deux clients sollicitent le microphone.
    // Un audio n'est conservé qu'en mode mémo explicite ou en panne de réseau.
    const networkAvailable = await this.isNetworkConnected();
    const hasHardwareMic = mode === 'dictation' && !Capacitor.isNativePlatform() && networkAvailable
      ? false
      : await this.startMediaRecorder();

    if (!Capacitor.isNativePlatform() && mode === 'dictation') {
      const SpeechCtor = getSpeechRecognitionCtor();
      if (SpeechCtor) {
        try {
          this.recognition = new SpeechCtor();
          this.recognition.lang = locale;
          this.recognition.continuous = true;
          this.recognition.interimResults = true;
          this.recognition.onresult = (ev: SpeechRecognitionEventLike) => {
            const parts: string[] = [];
            for (let i = 0; i < ev.results.length; i += 1) {
              const item = ev.results[i]?.[0]?.transcript;
              if (item) parts.push(item.trim());
            }
            this.liveTranscript = parts.join(' ').trim();
            if (this.liveTranscript) {
              options?.onPartialTranscript?.(this.liveTranscript);
            }
          };
          this.recognition.onerror = (ev: SpeechRecognitionErrorEventLike) => {
            this.webSpeechError = ev?.error || 'speech_error';
          };
          this.recognition.start();
          this.activeEngine = 'web_speech';
          return { started: true, hasHardwareMic: true, engine: 'web_speech' };
        } catch {
          this.recognition = null;
        }
      }
    }

    this.activeEngine = 'audio_only';
    this.isRecording = false;
    return {
      started: false,
      hasHardwareMic: false,
      engine: 'audio_only',
      errorCode: 'SPEECH_UNAVAILABLE',
      errorMessage: 'Reconnaissance vocale indisponible dans ce navigateur. Aucun mémo parasite créé.',
    };
  }

  async stopRecording(
    currentCity: string,
    manualFallbackText?: string,
    targetDateIso?: string,
    skipTaskAnalysis = false,
  ): Promise<VoiceStopResult> {
    const durationMs = Math.max(600, Date.now() - this.startTimestamp);
    const usedEngine = this.activeEngine;
    this.isRecording = false;

    let nativeTranscript = '';
    let errorCode: string | undefined;
    let errorMessage: string | undefined;

    // 1. Attente propre du résultat final natif Android
    if (usedEngine === 'native_speech' && Capacitor.isNativePlatform()) {
      try {
        const stopRes = await NativeSpeech.stopListening();
        nativeTranscript = (stopRes.transcript || '').trim();
        errorCode = stopRes.errorCode;
        errorMessage = stopRes.errorMessage;
      } catch {
        errorCode = 'STOP_FAILED';
        errorMessage = 'Erreur lors de la finalisation de la reconnaissance vocale.';
      } finally {
        await this.cleanupNativeListeners();
      }
    }

    // 2. Attente propre du résultat final Web SpeechRecognition (PC / PWA)
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 1500);
        rec.onend = done;
        try {
          rec.stop();
        } catch {
          done();
        }
      });
      if (this.webSpeechError && !this.liveTranscript.trim()) {
        errorCode = this.webSpeechError;
        errorMessage = `Reconnaissance vocale navigateur : ${this.webSpeechError}.`;
      }
    }

    // 3. Finalisation MediaRecorder si actif (PC ou mode mémo audio durable)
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

    playConfirmTone();

    const rawTranscript = (
      manualFallbackText?.trim() ||
      nativeTranscript ||
      this.liveTranscript.trim()
    ).trim();
    const hasValidTranscript = rawTranscript.length > 0;
    const online = await this.isNetworkConnected();

    // Conserver uniquement les vrais audios hors connexion : jamais de traces audio
    // d'échec de reconnaissance quand le réseau est disponible.
    let audioEntry: FileAudio | null = null;
    if (!online && base64Audio) {
      audioEntry = {
        id: `aud-${Date.now()}`,
        tache_id: null,
        chemin_fichier: `offline_notes/${skipTaskAnalysis ? 'remarque' : 'tache'}_${Date.now()}.webm`,
        donnees_base64: base64Audio,
        mime_type: mimeType,
        transcription: hasValidTranscript ? rawTranscript : null,
        duree_ms: durationMs,
        statut: 'en_attente',
        cree_le: new Date().toISOString(),
      };
      await dbService.addFileAudio(audioEntry);
    }

    // Jamais de transcription inventée : si aucune transcription, on renvoie le diagnostic + audio conservé
    if (!hasValidTranscript) {
      return {
        audioEntry,
        extracted: null,
        queuedOffline: Boolean(audioEntry && !online),
        engine: usedEngine,
        errorCode: errorCode ?? 'EMPTY_TRANSCRIPT',
        errorMessage:
          errorMessage ??
          (!online && audioEntry
            ? 'Hors connexion : mémo audio conservé pour traitement ultérieur.'
            : 'Reconnaissance vocale échouée : aucun nouvel audio enregistré.'),
      };
    }

    if (skipTaskAnalysis) {
      return { audioEntry, extracted: null, queuedOffline: false, transcript: rawTranscript, engine: usedEngine };
    }

    try {
      const extracted = await routeToAI(rawTranscript, currentCity, online, targetDateIso);
      return {
        audioEntry,
        extracted,
        queuedOffline: false,
        transcript: rawTranscript,
        engine: usedEngine,
      };
    } catch {
      // En ligne : ne pas persister de mémo inutile pour une erreur du modèle.
      // Hors ligne : le fichier audio véritable reste disponible pour reprise.
      return {
        audioEntry,
        extracted: null,
        queuedOffline: Boolean(audioEntry && !online),
        transcript: rawTranscript,
        engine: usedEngine,
        errorCode: 'ANALYSIS_FAILED',
        errorMessage: online
          ? 'La transcription a réussi, mais la conversion a échoué. Aucun audio ajouté.'
          : 'Hors connexion : audio conservé pour traitement ultérieur.',
      };
    }
  }

  async isNetworkConnected(): Promise<boolean> {
    // L'icône 4G/Wi-Fi ne prouve pas que le réseau Internet répond.
    // Contrôle HTTPS léger vers un service public CORS, sans cache ni données privées.
    try {
      const status = await Network.getStatus();
      if (!status.connected) return false;
    } catch {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(
        'https://api.open-meteo.com/v1/forecast?latitude=36.75&longitude=3.05&current=temperature_2m',
        { method: 'GET', cache: 'no-store', signal: controller.signal },
      );
      return response.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Traite la file d'attente vocale hors-ligne (uniquement les entrées déjà transcrites).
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
        const text = item.transcription?.trim();
        if (!text) continue;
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
        await dbService.deleteFileAudio(item.id);
        onTaskCreated(newTask);
        processedCount += 1;
      } catch {
        await dbService.updateFileAudioStatut(item.id, 'erreur');
      }
    }

    return processedCount;
  }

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
