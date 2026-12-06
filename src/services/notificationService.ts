import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { AlarmClock } from '../plugins/alarmClock';
import type { Tache } from '../types/models';
import {
  addDaysIso,
  isTaskActiveOnDate,
  isTaskDoneOnDate,
  parseExplicitTimeMinutes,
  toIsoDate,
} from '../utils/dates';
import { loadTechConfig } from './configService';
import { playRingtoneA, playRingtoneB } from './geoRadarService';

export const ALARM_CHANNEL_ID = 'assistant-memoire-alarms-v2';
export const DEFAULT_MORNING_DIGEST_TIME = '08:30';

const ALARM_ID_BASE = 1_000_000;
const ALARM_ID_SPAN = 2_000_000_000;
const MAX_SCHEDULED = 400;
const ROUTINE_HORIZON_DAYS = 30;
const ONE_OFF_HORIZON_DAYS = 365;
const EXACT_ALARM_ASKED_KEY = 'assistant_memoire_exact_alarm_asked_v1';
const BATTERY_EXEMPTION_ASKED_KEY = 'assistant_memoire_battery_exemption_asked_v1';
const WEB_FIRED_STORAGE_KEY = 'assistant_memoire_web_fired_alarms_v1';
const ALARM_EVENT_LOG_KEY = 'assistant_memoire_alarm_event_log_v1';
const MAX_ALARM_LOG_ENTRIES = 100;

export type AlarmEventStatus =
  | 'exact'
  | 'approximate'
  | 'failed'
  | 'triggered'
  | 'missed'
  | 'cancelled_rest';

export interface AlarmEventRecord {
  timestamp: string;
  status: AlarmEventStatus;
  alarmId?: number;
  taskId?: string;
  label: string;
}

export interface AlarmCandidate {
  id: number;
  at: Date;
  title: string;
  body: string;
  taskId?: string;
  isDigest?: boolean;
}

export interface AlarmSyncResult {
  supported: boolean;
  notificationsGranted: boolean;
  exactAlarmGranted: boolean;
  scheduled: number;
  exactCount: number;
  approximateCount: number;
  failedCount: number;
  missedCount: number;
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

function buildExplicitTriggerDate(isoDate: string, heure?: string): Date | null {
  const mins = parseExplicitTimeMinutes(heure);
  if (mins === null) return null;
  const hour = Math.floor(mins / 60);
  const minute = mins % 60;
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
}

/** Charge le journal local durable des événements d'alarme (borné à 100 entrées). */
export function loadAlarmEventLog(): AlarmEventRecord[] {
  try {
    const raw = localStorage.getItem(ALARM_EVENT_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AlarmEventRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordAlarmEvent(event: Omit<AlarmEventRecord, 'timestamp'> & { timestamp?: string }): void {
  try {
    const list = loadAlarmEventLog();
    list.push({
      timestamp: event.timestamp ?? new Date().toISOString(),
      status: event.status,
      alarmId: event.alarmId,
      taskId: event.taskId,
      label: event.label,
    });
    const trimmed = list.slice(-MAX_ALARM_LOG_ENTRIES);
    localStorage.setItem(ALARM_EVENT_LOG_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota
  }
}

/**
 * Réconcilie les rappels horaires dépassés d'aujourd'hui sans jamais les marquer comme accomplis.
 */
export function reconcileMissedAlarms(taches: Tache[], nowDate: Date = new Date()): Tache[] {
  const todayIso = toIsoDate(nowDate);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const existingLog = loadAlarmEventLog();
  const loggedKeys = new Set(
    existingLog
      .filter((e) => e.status === 'missed' && e.timestamp.slice(0, 10) === todayIso)
      .map((e) => e.taskId),
  );

  const missed: Tache[] = [];
  for (const task of taches) {
    if (!isTaskActiveOnDate(task, todayIso) || isTaskDoneOnDate(task, todayIso)) continue;
    const mins = parseExplicitTimeMinutes(task.heure);
    if (mins === null) continue;
    if (mins < nowMinutes) {
      missed.push(task);
      if (!loggedKeys.has(task.id)) {
        recordAlarmEvent({
          status: 'missed',
          taskId: task.id,
          label: `${task.titre} (${task.heure})`,
        });
      }
    }
  }
  return missed;
}

/**
 * Construit la liste des alarmes à programmer :
 * - Tâches avec horaire explicite -> alarme individuelle à l'heure exacte.
 * - Tâches sans horaire -> JAMAIS de 08:30 individuel ; optionnellement 1 seul rappel matinal groupé.
 */
export function buildAlarmCandidates(
  taches: Tache[],
  todayIso: string,
  nowMs: number,
  digestConfig: { enabled: boolean; time: string } = {
    enabled: true,
    time: DEFAULT_MORNING_DIGEST_TIME,
  },
): AlarmCandidate[] {
  const candidates: AlarmCandidate[] = [];
  const untimedByDate = new Map<string, Tache[]>();

  for (const task of taches) {
    if (task.frequence === 'quotidien') {
      for (let i = 0; i <= ROUTINE_HORIZON_DAYS; i += 1) {
        const iso = addDaysIso(todayIso, i);
        if (!isTaskActiveOnDate(task, iso) || isTaskDoneOnDate(task, iso)) continue;
        const at = buildExplicitTriggerDate(iso, task.heure);
        if (!at) {
          if (i <= 7) {
            const list = untimedByDate.get(iso) ?? [];
            list.push(task);
            untimedByDate.set(iso, list);
          }
          continue;
        }
        if (at.getTime() <= nowMs + 5000) continue;
        candidates.push({
          id: alarmIdFor(task.id, iso),
          at,
          taskId: task.id,
          title: `Rappel quotidien · ${task.heure}`,
          body: task.titre,
        });
      }
    } else {
      if (task.statut === 'fait') continue;
      if (task.date < todayIso || task.date > addDaysIso(todayIso, ONE_OFF_HORIZON_DAYS)) continue;
      const at = buildExplicitTriggerDate(task.date, task.heure);
      if (!at) {
        const list = untimedByDate.get(task.date) ?? [];
        list.push(task);
        untimedByDate.set(task.date, list);
        continue;
      }
      if (at.getTime() <= nowMs + 5000) continue;
      candidates.push({
        id: alarmIdFor(task.id, task.date),
        at,
        taskId: task.id,
        title: `${task.activite} · ${task.heure}`,
        body: [task.titre, task.lieu_personnalise || task.lieu_wilaya].filter(Boolean).join(' — '),
      });
    }
  }

  // Rappel matinal groupé optionnel pour les tâches sans horaire fixe
  if (digestConfig.enabled) {
    for (const [iso, untimedTasks] of untimedByDate.entries()) {
      if (untimedTasks.length === 0) continue;
      const at = buildExplicitTriggerDate(iso, digestConfig.time);
      if (!at || at.getTime() <= nowMs + 5000) continue;
      candidates.push({
        id: alarmIdFor('__morning_digest__', iso),
        at,
        isDigest: true,
        title: `Rappel du matin · ${untimedTasks.length} tâche${untimedTasks.length > 1 ? 's' : ''} sans horaire`,
        body: untimedTasks
          .slice(0, 3)
          .map((t) => `• ${t.titre}`)
          .join('\n'),
      });
    }
  }

  candidates.sort((a, b) => a.at.getTime() - b.at.getTime());
  return candidates.slice(0, MAX_SCHEDULED);
}

function loadFiredWebKeys(): Record<string, number> {
  try {
    const raw = localStorage.getItem(WEB_FIRED_STORAGE_KEY);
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
    localStorage.setItem(WEB_FIRED_STORAGE_KEY, JSON.stringify(map));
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
    const triggerDate = buildExplicitTriggerDate(todayIso, task.heure);
    if (!triggerDate) continue; // Tâche sans horaire : pas d'alarme individuelle
    const triggerAt = triggerDate.getTime();
    const key = `${task.id}|${todayIso}|${task.heure}`;
    if (fired[key]) continue;

    // Déclenche si l'heure prévue vient d'être atteinte (fenêtre de 10 min de rattrapage)
    if (now >= triggerAt && now - triggerAt <= 10 * 60 * 1000) {
      markFiredWebKey(key);
      recordAlarmEvent({ status: 'triggered', taskId: task.id, label: `${task.titre} (${task.heure})` });

      if (task.activite === 'Achat') {
        playRingtoneA();
      } else {
        playRingtoneB();
      }

      const title =
        task.frequence === 'quotidien'
          ? `Rappel quotidien · ${task.heure}`
          : `${task.activite} · ${task.heure}`;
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

/** Crée le canal Android privé versionné v2 (visibilité 0 = VISIBILITY_PRIVATE). */
export async function ensureAlarmChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.createChannel({
      id: ALARM_CHANNEL_ID,
      name: 'Alarmes Assistant Mémoire',
      description: 'Rappels de tâches, achats et rendez-vous (écran verrouillé privé)',
      importance: 5,
      visibility: 0,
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
 * (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).
 */
export async function requestBatteryExemptionOnFirstBoot(): Promise<boolean> {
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
  try {
    const pending = await LocalNotifications.getPending();
    const toCancel = pending.notifications
      .filter((n) => n.id >= ALARM_ID_BASE || (n.id >= 50000 && n.id < 60000))
      .map((n) => ({ id: n.id }));
    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
    }
  } catch {
    // Ignore
  }
}

/**
 * Synchronise les alarmes sans jamais supprimer les anciennes alarmes valides avant de réussir la programmation.
 * Réconcilie les alarmes manquées sans marquer les tâches comme accomplies.
 */
export async function syncAlarms(
  taches: Tache[],
  isRestMode: boolean,
  onWebPopup?: (popup: WebAlarmPopup) => void,
): Promise<AlarmSyncResult> {
  const missed = reconcileMissedAlarms(taches);
  const config = loadTechConfig();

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
    const scheduled = isRestMode
      ? 0
      : buildAlarmCandidates(taches, toIsoDate(new Date()), Date.now(), {
          enabled: config.morningDigestEnabled,
          time: config.morningDigestTime,
        }).length;
    return {
      supported: true,
      notificationsGranted: granted,
      exactAlarmGranted: true,
      scheduled,
      exactCount: scheduled,
      approximateCount: 0,
      failedCount: 0,
      missedCount: missed.length,
    };
  }

  const perms = await requestNotificationPermissions();
  await ensureAlarmChannel();

  if (isRestMode || !perms.notificationsGranted) {
    try {
      await cancelManagedAlarms();
      if (isRestMode) {
        recordAlarmEvent({ status: 'cancelled_rest', label: 'Alarmes suspendues (Mode Repos)' });
      }
    } catch {
      // Ignore
    }
    return {
      supported: true,
      ...perms,
      scheduled: 0,
      exactCount: 0,
      approximateCount: 0,
      failedCount: 0,
      missedCount: missed.length,
    };
  }

  const now = Date.now();
  const todayIso = toIsoDate(new Date());
  const selected = buildAlarmCandidates(taches, todayIso, now, {
    enabled: config.morningDigestEnabled,
    time: config.morningDigestTime,
  });

  if (selected.length === 0) {
    try {
      await cancelManagedAlarms();
    } catch {
      // Ignore
    }
    return {
      supported: true,
      ...perms,
      scheduled: 0,
      exactCount: 0,
      approximateCount: 0,
      failedCount: 0,
      missedCount: missed.length,
    };
  }

  // Priorité au plugin natif AlarmManager (préserve les alarmes valides en cas d'échec partiel)
  try {
    const res = await AlarmClock.scheduleAlarms({
      alarms: selected.map((c) => ({
        id: c.id,
        triggerAtMs: c.at.getTime(),
        title: c.title,
        body: c.body,
      })),
    });
    const exactCount = res.exactCount ?? (perms.exactAlarmGranted ? res.scheduled : 0);
    const approximateCount = res.approximateCount ?? (perms.exactAlarmGranted ? 0 : res.scheduled);
    const failedCount = res.failedCount ?? Math.max(0, selected.length - res.scheduled);

    if (exactCount > 0) {
      recordAlarmEvent({ status: 'exact', label: `${exactCount} alarme(s) exacte(s) programmée(s)` });
    }
    if (approximateCount > 0) {
      recordAlarmEvent({
        status: 'approximate',
        label: `${approximateCount} alarme(s) approximative(s) (permission exacte absente)`,
      });
    }
    if (failedCount > 0) {
      recordAlarmEvent({ status: 'failed', label: `${failedCount} alarme(s) en échec` });
    }

    return {
      supported: true,
      ...perms,
      scheduled: res.scheduled,
      exactCount,
      approximateCount,
      failedCount,
      missedCount: missed.length,
    };
  } catch {
    // Repli Capacitor LocalNotifications sans effacer prématurément si l'appel échoue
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
      recordAlarmEvent({
        status: perms.exactAlarmGranted ? 'exact' : 'approximate',
        label: `${selected.length} alarme(s) programmée(s) via LocalNotifications`,
      });
      return {
        supported: true,
        ...perms,
        scheduled: selected.length,
        exactCount: perms.exactAlarmGranted ? selected.length : 0,
        approximateCount: perms.exactAlarmGranted ? 0 : selected.length,
        failedCount: 0,
        missedCount: missed.length,
      };
    } catch {
      recordAlarmEvent({ status: 'failed', label: 'Échec programmation native des alarmes' });
      return {
        supported: true,
        ...perms,
        scheduled: 0,
        exactCount: 0,
        approximateCount: 0,
        failedCount: selected.length,
        missedCount: missed.length,
      };
    }
  }
}

/** Test d'alarme à 5 secondes fonctionnant à la fois sur Android ET sur PC. */
export async function sendTestAlarm(
  onWebPopup?: (popup: WebAlarmPopup) => void,
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    const granted = await requestWebNotificationPermission();
    setTimeout(() => {
      playRingtoneB();
      const title = 'Test Assistant Mémoire (PC)';
      const body = 'Sonnerie et notification PC actives !';
      recordAlarmEvent({ status: 'triggered', label: title });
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
          body: 'AlarmManager.setAlarmClock actif (canal privé v2).',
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
