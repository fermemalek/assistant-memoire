import { registerPlugin } from '@capacitor/core';

export interface NativeAlarmItem {
  id: number;
  triggerAtMs: number;
  title: string;
  body: string;
}

export interface AlarmClockPluginInterface {
  scheduleAlarms(options: { alarms: NativeAlarmItem[] }): Promise<{ scheduled: number }>;
  cancelAllAlarms(): Promise<{ cancelled: boolean }>;
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<{ alreadyIgnoring: boolean; prompted: boolean }>;
}

export const AlarmClock = registerPlugin<AlarmClockPluginInterface>('AlarmClock');
