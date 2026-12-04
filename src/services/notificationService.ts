import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { Tache } from '../types/models';
import {
  addDaysIso,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  toIsoDate,
} from '../utils/dates';

export const ALARM_CHANNEL_ID = 'assistant-memoire-alarms';
export const DEFAULT_ALARM_TIME = '08:30';

const ALARM_ID_BASE = 1_000_000;
const ALARM_ID_SPAN = 2_000_000_000;
const MAX_SCHEDULED = 400; // Android limite à ~500 alarmes par application
const ROUTINE_HORIZON_DAYS = 30;
const ONE_OFF_HORIZON_DAYS = 365;
const EXACT_ALARM_ASKED_KEY = 'assistant_memoire_exact_alarm_asked_v1';

export interface AlarmSyncResult {
  supported: boolean;
  notificationsGranted: boolean;
  exactAlarmGranted: boolean;
  scheduled: number;
}

function hash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function alarmIdFor(taskId: string, isoDate: string): number {
  return ALARM_ID_BASE + (hash32(`${taskId}|${isoDate}`) % ALARM_ID_SPAN);
}

function parseTime(heure?: string): { hour: number; minute: number } {
  const fallback = DEFAULT_ALARM_TIME.split(':').map(Number);
  const match = (heure ?? '').trim().match(/^(\d{1,2})\s*[h:]\s*(\d{0,2})$/i);
  if (!match) return { hour: fallback[0], minute: fallback[1] };
  const hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (hour > 23 || minute > 59) return { hour: fallback[0], minute: fallback[1] };
  return { hour, minute };
}

function buildTriggerDate(isoDate: string, heure?: string): Date {
  const { hour, minute } = parseTime(heure);
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
}

/** Crée (une fois) le canal Android à importance maximale : son + vibration + réveil de l'écran. */
export async function ensureAlarmChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.createChannel({
      id: ALARM_CHANNEL_ID,
      name: 'Alarmes Assistant Mémoire',
      description: 'Rappels de tâches, achats et rendez-vous (sonnerie même écran éteint)',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
    });
  } catch {
    // Canal déjà créé ou API indisponible
  }
}

/** Demande POST_NOTIFICATIONS et vérifie l'autorisation d'alarmes exactes (Android 12+). */
export async function requestNotificationPermissions(): Promise<{
  notificationsGranted: boolean;
  exactAlarmGranted: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { notificationsGranted: false, exactAlarmGranted: false };
  }

  let notificationsGranted = false;
  try {
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    notificationsGranted = perm.display === 'granted';
  } catch {
    notificationsGranted = false;
  }

  let exactAlarmGranted = true;
  try {
    const exact = await LocalNotifications.checkExactNotificationSetting();
    exactAlarmGranted = exact.exact_alarm === 'granted';
  } catch {
    exactAlarmGranted = true; // Android < 12 : pas d'autorisation spéciale requise
  }

  return { notificationsGranted, exactAlarmGranted };
}

/** Ouvre l'écran Android « Alarmes et rappels » (une seule fois par installation). */
export async function requestExactAlarmAccessOnce(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    if (localStorage.getItem(EXACT_ALARM_ASKED_KEY) === 'true') return false;
    localStorage.setItem(EXACT_ALARM_ASKED_KEY, 'true');
    await LocalNotifications.changeExactNotificationSetting();
    return true;
  } catch {
    return false;
  }
}

async function cancelManagedAlarms(): Promise<void> {
  const pending = await LocalNotifications.getPending();
  const toCancel = pending.notifications
    .filter((n) => n.id >= ALARM_ID_BASE || (n.id >= 50000 && n.id < 60000))
    .map((n) => ({ id: n.id }));
  if (toCancel.length > 0) {
    await LocalNotifications.cancel({ notifications: toCancel });
  }
}

/**
 * Reprogramme toutes les alarmes natives (AlarmManager via Capacitor, allowWhileIdle) :
 * - tâches ponctuelles à venir (08:30 par défaut si aucune heure),
 * - routines quotidiennes sur les 30 prochains jours (bornées par date_fin).
 * Le mode Repos coupe 100 % des alarmes.
 */
export async function syncAlarms(taches: Tache[], isRestMode: boolean): Promise<AlarmSyncResult> {
  if (!Capacitor.isNativePlatform()) {
    return { supported: false, notificationsGranted: false, exactAlarmGranted: false, scheduled: 0 };
  }

  const perms = await requestNotificationPermissions();
  await ensureAlarmChannel();

  try {
    await cancelManagedAlarms();
  } catch {
    // Ignore : on tente tout de même de reprogrammer
  }

  if (isRestMode || !perms.notificationsGranted) {
    return { supported: true, ...perms, scheduled: 0 };
  }

  const now = Date.now();
  const todayIso = toIsoDate(new Date());
  const candidates: Array<{ id: number; at: Date; title: string; body: string }> = [];

  for (const task of taches) {
    if (task.frequence === 'quotidien') {
      for (let i = 0; i <= ROUTINE_HORIZON_DAYS; i += 1) {
        const iso = addDaysIso(todayIso, i);
        if (!isTaskActiveOnDate(task, iso) || isTaskDoneOnDate(task, iso)) continue;
        const at = buildTriggerDate(iso, task.heure);
        if (at.getTime() <= now + 5000) continue;
        candidates.push({
          id: alarmIdFor(task.id, iso),
          at,
          title: `Rappel quotidien · ${task.heure || DEFAULT_ALARM_TIME}`,
          body: task.titre,
        });
      }
    } else {
      if (task.statut === 'fait') continue;
      if (task.date < todayIso || task.date > addDaysIso(todayIso, ONE_OFF_HORIZON_DAYS)) continue;
      const at = buildTriggerDate(task.date, task.heure);
      if (at.getTime() <= now + 5000) continue;
      candidates.push({
        id: alarmIdFor(task.id, task.date),
        at,
        title: `${task.activite} · ${task.heure || DEFAULT_ALARM_TIME}`,
        body: [task.titre, task.lieu_personnalise || task.lieu_wilaya].filter(Boolean).join(' — '),
      });
    }
  }

  candidates.sort((a, b) => a.at.getTime() - b.at.getTime());
  const selected = candidates.slice(0, MAX_SCHEDULED);

  if (selected.length > 0) {
    try {
      await LocalNotifications.schedule({
        notifications: selected.map((c) => ({
          id: c.id,
          title: c.title,
          body: c.body,
          channelId: ALARM_CHANNEL_ID,
          schedule: { at: c.at, allowWhileIdle: true },
        })),
      });
    } catch {
      return { supported: true, ...perms, scheduled: 0 };
    }
  }

  return { supported: true, ...perms, scheduled: selected.length };
}

/** Notification immédiate de test (Menu Technique) pour valider son/vibration/canal. */
export async function sendTestAlarm(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const perms = await requestNotificationPermissions();
  if (!perms.notificationsGranted) return false;
  await ensureAlarmChannel();
  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: ALARM_ID_BASE - 1,
          title: 'Test Assistant Mémoire',
          body: 'Si vous entendez ce son, les alarmes fonctionnent.',
          channelId: ALARM_CHANNEL_ID,
          schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}
