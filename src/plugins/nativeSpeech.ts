import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type SpeechLocale = 'fr-FR' | 'ar-DZ';

export interface NativeSpeechAvailability {
  available: boolean;
  permissionGranted: boolean;
}

export interface NativeSpeechStartResult {
  started: boolean;
  locale?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface NativeSpeechStopResult {
  transcript: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface NativeSpeechPluginInterface {
  isAvailable(): Promise<NativeSpeechAvailability>;
  startListening(options?: {
    locale?: SpeechLocale;
    preferOffline?: boolean;
  }): Promise<NativeSpeechStartResult>;
  stopListening(): Promise<NativeSpeechStopResult>;
  cancelListening(): Promise<{ cancelled: boolean }>;
  addListener(
    eventName: 'partialResult',
    listenerFunc: (event: { text: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'speechStatus',
    listenerFunc: (event: { state: 'listening' | 'processing' }) => void,
  ): Promise<PluginListenerHandle>;
}

export const NativeSpeech = registerPlugin<NativeSpeechPluginInterface>('NativeSpeech');
