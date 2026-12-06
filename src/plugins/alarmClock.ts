import { registerPlugin } from '@capacitor/core';

export interface NativeAlarmItem {
  id: number;
  triggerAtMs: number;
  title: string;
  body: string;
}

export interface NativeAlarmScheduleResult {
  scheduled: number;
  exactCount?: number;
  approximateCount?: number;
  failedCount?: number;
}

export interface NativeAlarmEvent {
  timestampMs: number;
  status: string;
  alarmId: number;
  label: string;
}

export interface AlarmClockPluginInterface {
  scheduleAlarms(options: { alarms: NativeAlarmItem[] }): Promise<NativeAlarmScheduleResult>;
  cancelAllAlarms(): Promise<{ cancelled: boolean }>;
  getAlarmEvents(): Promise<{ events: NativeAlarmEvent[] }>;
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimizations(): Promise<{ alreadyIgnoring: boolean; prompted: boolean }>;
}

export const AlarmClock = registerPlugin<AlarmClockPluginInterface>('AlarmClock');
