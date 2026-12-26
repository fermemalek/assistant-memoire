// Les cibles précises sont locales à l'appareil. Jamais déduites du cache Nominatim,
// ni ajoutées au payload Tache envoyé lors d'une synchronisation cloud.
import { profileStorage,assertProfileWritable } from './profileRouter.TEST';
import { Capacitor } from '@capacitor/core';
import { Geolocation, type Position } from '@capacitor/geolocation';
import { LIEUX_ALGERIE } from '../data/wilayas';
import type { Tache } from '../types/models';

const PREFIX = 'assistant_memoire_task_geo_target_v1_';
const MAX_CAPTURE_AGE_MS = 30000;
const MAX_CONFIRM_DELAY_MS = 60000;
const MAX_SAVE_DELAY_MS = 10 * 60 * 1000;
export const MAX_TARGET_ACCURACY_METERS = 20;

type Destination = Pick<Tache, 'lieu_personnalise' | 'lieu_wilaya'>;
type TargetTask = Pick<Tache, 'id' | 'lieu_personnalise' | 'lieu_wilaya'>;

export interface GeoCapture {
  name: string;
  wilaya: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  capturedAt: number;
}

export interface ConfirmedGeoTarget extends GeoCapture {
  version: 1;
  source: 'device-gps-user-confirmed-v1';
  confirmedAt: number;
}

export type GeoTargetDecision =
  | { mode: 'keep' }
  | { mode: 'remove' }
  | { mode: 'set'; target: ConfirmedGeoTarget };

export function normalizeDestination(value: string): string {
  return (typeof value === 'string' ? value : '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

export function sameGeoDestination(target: GeoCapture, destination: Destination): boolean {
  return !!normalizeDestination(destination.lieu_personnalise)
    && normalizeDestination(target.name) === normalizeDestination(destination.lieu_personnalise)
    && normalizeDestination(target.wilaya) === normalizeDestination(destination.lieu_wilaya);
}

export function requiresExplicitGeoTarget(destination: Destination): boolean {
  const name = normalizeDestination(destination.lieu_personnalise);
  return !!name && !LIEUX_ALGERIE.some((place) => normalizeDestination(place.nom) === name);
}

function validPoint(point: GeoCapture): boolean {
  return typeof point.name === 'string' && !!normalizeDestination(point.name)
    && typeof point.wilaya === 'string' && !!normalizeDestination(point.wilaya)
    && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
    && Number.isFinite(point.accuracyMeters) && point.accuracyMeters > 0
    && point.accuracyMeters <= MAX_TARGET_ACCURACY_METERS
    && Number.isFinite(point.capturedAt) && point.capturedAt > 0;
}

function capturePosition(destination: Destination, position: Position, now: number): GeoCapture {
  const target: GeoCapture = {
    name: destination.lieu_personnalise.trim(),
    wilaya: destination.lieu_wilaya.trim(),
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyMeters: position.coords.accuracy,
    capturedAt: position.timestamp,
  };
  if (!validPoint(target) || now - target.capturedAt < 0 || now - target.capturedAt > MAX_CAPTURE_AGE_MS) {
    throw new Error('Point GPS absent, trop ancien ou trop imprécis (20 m maximum). Recommencez sur place.');
  }
  return target;
}

/** Appelée uniquement à la demande explicite de l'utilisateur, présent au lieu cible. */
export async function captureTaskGeoPoint(destination: Destination): Promise<GeoCapture> {
  assertProfileWritable();
  if (!normalizeDestination(destination.lieu_personnalise) || !normalizeDestination(destination.lieu_wilaya)) {
    throw new Error('Renseignez le lieu précis et sa wilaya avant le relevé GPS.');
  }
  // Figer la destination avant l'attente de permission et du fix.
  const requested = { ...destination };
  if (Capacitor.isNativePlatform()) await Geolocation.requestPermissions();
  const position = await Geolocation.getCurrentPosition({
    enableHighAccuracy: true,
    timeout: 10000,
    maximumAge: 0,
  });
  return capturePosition(requested, position, Date.now());
}

/** Confirmation explicite après présentation du point au propriétaire de la tâche. */
export function confirmTaskGeoPoint(capture: GeoCapture, destination: Destination): ConfirmedGeoTarget {
  const now = Date.now();
  if (!validPoint(capture) || !sameGeoDestination(capture, destination)
    || now - capture.capturedAt < 0 || now - capture.capturedAt > MAX_CONFIRM_DELAY_MS) {
    throw new Error('La destination ou la fraîcheur du relevé a changé. Relevez le point à nouveau.');
  }
  return { ...capture, source: 'device-gps-user-confirmed-v1', version: 1, confirmedAt: now };
}

export function validConfirmation(value: unknown): value is ConfirmedGeoTarget {
  if (!value || typeof value !== 'object') return false;
  const target = value as ConfirmedGeoTarget;
  return target.version === 1 && target.source === 'device-gps-user-confirmed-v1'
    && validPoint(target) && Number.isFinite(target.confirmedAt)
    && target.confirmedAt >= target.capturedAt
    && target.confirmedAt - target.capturedAt <= MAX_CONFIRM_DELAY_MS
    && target.confirmedAt <= Date.now();
}

export function geoTargetStorageKey(taskId: string): string {
  if (typeof taskId !== 'string' || !taskId.trim()) throw new Error('Identifiant de tâche invalide.');
  return PREFIX + encodeURIComponent(taskId);
}

function decodeStored(value: string | null, task: TargetTask): ConfirmedGeoTarget | null {
  if (!value) return null;
  try {
    const row = JSON.parse(value) as { taskId?: unknown; target?: unknown };
    if (row.taskId !== task.id || !validConfirmation(row.target) || !sameGeoDestination(row.target, task)) {
      return null;
    }
    return row.target;
  } catch {
    return null;
  }
}

/** Disponible hors réseau; ne consulte jamais le cache géographique approximatif. */
export function getTaskGeoTarget(task: TargetTask): ConfirmedGeoTarget | null {
  try {
    return decodeStored(profileStorage().getItem(geoTargetStorageKey(task.id)), task);
  } catch {
    return null;
  }
}

/** Un point invalide déjà enregistré ne doit pas être remplacé silencieusement par
 * un centre administratif. Il doit être relevé de nouveau ou retiré. */
export function hasStoredTaskGeoTarget(task: Pick<Tache, 'id'>): boolean {
  try { return profileStorage().getItem(geoTargetStorageKey(task.id)) !== null; } catch { return false; }
}

export function forgetTaskGeoTarget(taskId: string): void {
  try { profileStorage().removeItem(geoTargetStorageKey(taskId)); } catch { /* stockage indisponible */ }
}

export function invalidateChangedTaskGeoTarget(task: TargetTask): void {
  try {
    const stored = profileStorage().getItem(geoTargetStorageKey(task.id));
    if (!stored) return;
    const row = JSON.parse(stored) as { taskId?: unknown; target?: unknown };
    if (row.taskId === task.id && validConfirmation(row.target) && !sameGeoDestination(row.target, task)) {
      forgetTaskGeoTarget(task.id);
    }
  } catch { /* un enregistrement illisible reste désarmé jusqu'à retrait/relevé */ }
}

/**
 * Persistance par ID de tâche, destination et wilaya. On n'invoque pas l'écriture de
 * tâche si le point demandé ne peut être enregistré. Si la tâche échoue, remettre
 * exactement le contenu antérieur. Ne pas relancer automatiquement après erreur.
 */
export async function saveTaskWithGeoTarget(
  task: TargetTask,
  decision: GeoTargetDecision,
  saveTask: () => Promise<void>,
): Promise<void> {
  if (decision.mode === 'keep') {
    await saveTask();
    invalidateChangedTaskGeoTarget(task);
    return;
  }
  const key = geoTargetStorageKey(task.id);
  const previous = profileStorage().getItem(key);
  if (decision.mode === 'set' && (
    !validConfirmation(decision.target)
    || !sameGeoDestination(decision.target, task)
    || Date.now() - decision.target.confirmedAt > MAX_SAVE_DELAY_MS
  )) {
    throw new Error('Point GPS non confirmé pour cette destination. Recommencez le relevé.');
  }
  try {
    if (decision.mode === 'set') {
      profileStorage().setItem(key, JSON.stringify({ taskId: task.id, target: decision.target }));
      if (!getTaskGeoTarget(task)) throw new Error('Impossible de relire le point GPS enregistré.');
    } else {
      profileStorage().removeItem(key);
    }
    await saveTask();
  } catch (err) {
    // Ne jamais laisser une nouvelle cible rattachée à une tâche dont l'écriture a échoué.
    try {
      if (previous !== null) profileStorage().setItem(key, previous);
      else profileStorage().removeItem(key);
    } catch {
      forgetTaskGeoTarget(task.id);
    }
    throw err;
  }
}
