import { profileStorage, isRecoveryPreview } from './profileRouter.TEST';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { AlarmClock } from '../plugins/alarmClock';
import type { Tache } from '../types/models';
import {
  addDaysIso,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  toIsoDate,
} from '../utils/dates';
import { playRingtoneA, playRingtoneB } from './geoRadarService';

export const ALARM_CHANNEL_ID = 'assistant-memoire-alarms';
export const DEFAULT_ALARM_TIME = '08:30';

const ALARM_ID_BASE = 1_000_000;
const ALARM_ID_SPAN = 2_000_000_000;
const MAX_SCHEDULED = 400;
const ROUTINE_HORIZON_DAYS = 30;
const ONE_OFF_HORIZON_DAYS = 365;
const EXACT_ALARM_ASKED_KEY = 'assistant_memoire_exact_alarm_asked_v1';
const BATTERY_EXEMPTION_ASKED_KEY = 'assistant_memoire_battery_exemption_asked_v1';
const WEB_FIRED_STORAGE_KEY = 'assistant_memoire_web_fired_alarms_v1';

export interface AlarmSyncResult {
  supported: boolean;
  notificationsGranted: boolean;
  exactAlarmGranted: boolean;
  scheduled: number;
}

export interface WebAlarmPopup {
  id: string;
  title: string;
  body: string;
}

let webWatcherInterval: ReturnType<typeof setInterval> | null = null;
let latestWebState: {
  taches: Tache[];
  isRestMode: boolean;
  onPopup?: (popup: WebAlarmPopup) => void;
} = {
  taches: [],
  isRestMode: false,
};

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

function loadFiredWebKeys(): Record<string, number> {
  try {
    const raw = profileStorage().getItem(WEB_FIRED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function markFiredWebKey(key: string): void {
  try {
    const map = loadFiredWebKeys();
    const cutoff = Date.now() - 3 * 24 * 3600 * 1000;
    for (const [k, ts] of Object.entries(map)) {
      if (ts < cutoff) delete map[k];
    }
    map[key] = Date.now();
    profileStorage().setItem(WEB_FIRED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota
  }
}

/** Demande la permission Notification navigateur sur PC. */
export async function requestWebNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    const res = await Notification.requestPermission();
    return res === 'granted';
  } catch {
    return false;
  }
}

function checkDueWebAlarms(): void {
  const { taches, isRestMode, onPopup } = latestWebState;
  if (isRestMode || taches.length === 0) return;

  const now = Date.now();
  const todayIso = toIsoDate(new Date());
  const fired = loadFiredWebKeys();

  for (const task of taches) {
    if (!isTaskActiveOnDate(task, todayIso) || isTaskDoneOnDate(task, todayIso)) continue;
    const triggerAt = buildTriggerDate(todayIso, task.heure).getTime();
    const key = `${task.id}|${todayIso}|${task.heure || DEFAULT_ALARM_TIME}`;
    if (fired[key]) continue;

    // Déclenche si l'heure prévue vient d'être atteinte (fenêtre de 10 min de rattrapage)
    if (now >= triggerAt && now - triggerAt <= 10 * 60 * 1000) {
      markFiredWebKey(key);

      if (task.activite === 'Achat') {
        playRingtoneA();
      } else {
        playRingtoneB();
      }

      const title =
        task.frequence === 'quotidien'
          ? `Rappel quotidien · ${task.heure || DEFAULT_ALARM_TIME}`
          : `${task.activite} · ${task.heure || DEFAULT_ALARM_TIME}`;
      const body = [task.titre, task.lieu_personnalise || task.lieu_wilaya]
        .filter(Boolean)
        .join(' — ');

      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(title, { body, tag: key });
        } catch {
          // Ignore browser restrictions
        }
      }

      if (onPopup) {
        onPopup({ id: key, title, body });
      }
    }
  }
}

/** Crée (une fois) le canal Android à importance maximale : son + vibration + réveil de l'écran. */
export async function ensureAlarmChannel(): Promise<void> {
  if(isRecoveryPreview())return;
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
    // Canal déjà créé
  }
}

/** Demande POST_NOTIFICATIONS sur Android ou Notification API sur PC. */
export async function requestNotificationPermissions(): Promise<{
  notificationsGranted: boolean;
  exactAlarmGranted: boolean;
}> {
  if(isRecoveryPreview())return {notificationsGranted:false,exactAlarmGranted:false};
  if (!Capacitor.isNativePlatform()) {
    const granted = await requestWebNotificationPermission();
    return { notificationsGranted: granted, exactAlarmGranted: true };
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
    exactAlarmGranted = true;
  }

  return { notificationsGranted, exactAlarmGranted };
}

export async function requestExactAlarmAccessOnce(): Promise<boolean> {
  if(isRecoveryPreview())return false;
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

/**
 * Demande une seule fois au premier démarrage l'exemption d'optimisation batterie Android
 * (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS) pour immuniser l'APK contre ColorOS.
 */
export async function requestBatteryExemptionOnFirstBoot(): Promise<boolean> {
  if(isRecoveryPreview())return false;
  if (!Capacitor.isNativePlatform()) return false;
  try {
    if (localStorage.getItem(BATTERY_EXEMPTION_ASKED_KEY) === 'true') return false;
    const status = await AlarmClock.isIgnoringBatteryOptimizations();
    if (status.ignoring) {
      localStorage.setItem(BATTERY_EXEMPTION_ASKED_KEY, 'true');
      return false;
    }
    localStorage.setItem(BATTERY_EXEMPTION_ASKED_KEY, 'true');
    const res = await AlarmClock.requestIgnoreBatteryOptimizations();
    return res.prompted;
  } catch {
    return false;
  }
}

async function cancelManagedAlarms(): Promise<void> {
  try {
    await AlarmClock.cancelAllAlarms();
  } catch {
    // Ignore si plugin non enregistré (web)
  }
  const pending = await LocalNotifications.getPending();
  const toCancel = pending.notifications
    .filter((n) => n.id >= ALARM_ID_BASE || (n.id >= 50000 && n.id < 60000))
    .map((n) => ({ id: n.id }));
  if (toCancel.length > 0) {
    await LocalNotifications.cancel({ notifications: toCancel });
  }
}

/**
 * Programme les alarmes :
 * - Sur Android : AlarmManager natif Capacitor (allowWhileIdle, hors-app).
 * - Sur PC / Web : surveillance locale toutes les 15 s + Notification Windows/Navigateur + sonnerie Web Audio.
 */
export async function syncAlarms(
  taches: Tache[],
  isRestMode: boolean,
  onWebPopup?: (popup: WebAlarmPopup) => void,
): Promise<AlarmSyncResult> {
  if(isRecoveryPreview())throw Error('Aucune replanification en aperçu de récupération');
  if (!Capacitor.isNativePlatform()) {
    latestWebState = { taches, isRestMode, onPopup: onWebPopup };
    if (!webWatcherInterval) {
      webWatcherInterval = setInterval(checkDueWebAlarms, 15000);
    }
    checkDueWebAlarms();
    const granted =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted';
    return {
      supported: true,
      notificationsGranted: granted,
      exactAlarmGranted: true,
      scheduled: isRestMode ? 0 : taches.filter((t) => t.statut !== 'fait').length,
    };
  }

  const perms = await requestNotificationPermissions();
  await ensureAlarmChannel();

  try {
    await cancelManagedAlarms();
  } catch {
    // Ignore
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
    // Priorité au plugin natif AlarmManager.setAlarmClock (icône réveil système + résistance « Tout fermer »)
    try {
      const res = await AlarmClock.scheduleAlarms({
        alarms: selected.map((c) => ({
          id: c.id,
          triggerAtMs: c.at.getTime(),
          title: c.title,
          body: c.body,
        })),
      });
      return { supported: true, ...perms, scheduled: res.scheduled };
    } catch {
      // Repli Capacitor LocalNotifications si nécessaire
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
  }

  return { supported: true, ...perms, scheduled: selected.length };
}

/** Test d'alarme à 5 secondes fonctionnant à la fois sur Android ET sur PC. */
export async function sendTestAlarm(
  onWebPopup?: (popup: WebAlarmPopup) => void,
): Promise<boolean> {
  if(isRecoveryPreview())return false;
  if (!Capacitor.isNativePlatform()) {
    const granted = await requestWebNotificationPermission();
    setTimeout(() => {
      playRingtoneB();
      const title = 'Test Assistant Mémoire (PC)';
      const body = 'Sonnerie et notification PC actives !';
      if (granted && typeof window !== 'undefined' && 'Notification' in window) {
        try {
          new Notification(title, { body });
        } catch {
          // Ignore
        }
      }
      if (onWebPopup) {
        onWebPopup({ id: `test-${Date.now()}`, title, body });
      }
    }, 5000);
    return true;
  }

  const perms = await requestNotificationPermissions();
  if (!perms.notificationsGranted) return false;
  await ensureAlarmChannel();
  try {
    await AlarmClock.scheduleAlarms({
      alarms: [
        {
          id: ALARM_ID_BASE - 1,
          triggerAtMs: Date.now() + 5000,
          title: 'Test Réveil Assistant Mémoire',
          body: 'AlarmManager.setAlarmClock actif (sonne même écran éteint).',
        },
      ],
    });
    return true;
  } catch {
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
}
