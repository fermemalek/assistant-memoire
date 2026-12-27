import { registerPlugin } from '@capacitor/core';

export interface NativeGnssFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
  provider: string;
}

export interface NativeGnssPluginInterface {
  acquireGnssFix(options?: {
    timeoutMs?: number;
    targetAccuracyMeters?: number;
  }): Promise<NativeGnssFix>;
  cancelAcquisition(): Promise<{ cancelled: boolean }>;
  getLastGpsLocation(options?: {
    maxAgeMs?: number;
  }): Promise<({ available: true } & NativeGnssFix) | { available: false }>;
}

export const NativeGnss = registerPlugin<NativeGnssPluginInterface>('NativeGnss');
