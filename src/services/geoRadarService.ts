import { Capacitor } from '@capacitor/core';
import { Geolocation, type Position } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { NativeGnss } from '../plugins/nativeGnss';
import { ALARM_CHANNEL_ID, ensureAlarmChannel } from './notificationService';
import { reverseGeocodeCity } from './geocodingService';
import { LIEUX_ALGERIE } from '../data/wilayas';
import type { ActiviteType, Lieu, Tache } from '../types/models';
import { speakText } from '../utils/speech';
import { triggerHaptic } from '../utils/haptics';

export interface GeoAlertEvent {
  city: string;
  distanceMeters: number;
  speedKmh: number;
  radiusMeters: number;
  tasks: Tache[];
  ringtone: 'A' | 'B';
  spokeAloud: boolean;
  privateHeadsetConnected: boolean;
  simulated?: boolean;
}

export interface LocatedCityResult {
  city: string;
  wilaya: string;
  lat: number;
  lon: number;
  accuracyMeters: number | null;
  timestamp: string;
  fromGps: boolean;
}

const MAX_COMMUNE_RADIUS_M = 25000;
const MAX_WILAYA_RADIUS_M = 80000;
const GNSS_POSITION_TIMEOUT_MS = 20000;
const GNSS_WATCH_FALLBACK_TIMEOUT_MS = 15000;
const MIN_AUTO_LOCATE_INTERVAL_MS = 15000;

/**
 * Résout la commune/wilaya algérienne la plus proche à partir de coordonnées GPS réelles.
 * Ne se replie JAMAIS sur Alger si les coordonnées sont hors rayon connu.
 */
export function resolveCityFromCoordinates(
  lat: number,
  lon: number,
): { city: string | null; wilaya: string | null; nearestKnownDistMeters: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { city: null, wilaya: null, nearestKnownDistMeters: Infinity };
  }

  let bestCommune: Lieu | null = null;
  let bestCommuneDist = Infinity;
  let bestWilaya: Lieu | null = null;
  let bestWilayaDist = Infinity;

  for (const lieu of LIEUX_ALGERIE) {
    const d = haversineDistanceMeters(lat, lon, lieu.latitude, lieu.longitude);
    if (lieu.type === 'commune' && d < bestCommuneDist) {
      bestCommuneDist = d;
      bestCommune = lieu;
    } else if (lieu.type === 'wilaya' && d < bestWilayaDist) {
      bestWilayaDist = d;
      bestWilaya = lieu;
    }
  }

  const nearestKnownDistMeters = Math.min(bestCommuneDist, bestWilayaDist);

  if (bestCommune && bestCommuneDist <= MAX_COMMUNE_RADIUS_M) {
    return {
      city: bestCommune.nom,
      wilaya: bestCommune.wilaya_parent ?? bestCommune.nom,
      nearestKnownDistMeters,
    };
  }

  if (bestWilaya && bestWilayaDist <= MAX_WILAYA_RADIUS_M) {
    return {
      city: bestWilaya.nom,
      wilaya: bestWilaya.nom,
      nearestKnownDistMeters,
    };
  }

  return { city: null, wilaya: null, nearestKnownDistMeters };
}

const EARTH_RADIUS_M = 6371000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Distance Haversine en mètres entre deux points GPS. */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Cap (azimut 0..360°) entre point A et point B. */
export function computeBearingDegrees(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function angleDiffDegrees(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Rayon de déclenchement adaptatif :
 * - À pied (< 12 km/h) : 50 m
 * - En voiture (>= 12 km/h) : 500 m à 1000 m selon la vitesse
 */
export function computeAdaptiveRadiusMeters(speedKmh: number): number {
  if (speedKmh < 12) return 50;
  if (speedKmh >= 60) return 1000;
  const ratio = (speedKmh - 12) / (60 - 12);
  return Math.round(500 + ratio * 500);
}

/**
 * Sonnerie A (douce et rythmée) pour un Achat — synthétisée via Web Audio API.
 */
export function playRingtoneA(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 659.25]; // C5 E5 G5 E5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + idx * 0.14;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.14);
    });
    setTimeout(() => {
      void ctx.close();
    }, 900);
  } catch {
    // Ignore audio context restrictions
  }
}

/**
 * Sonnerie B (deux tons nets) pour une Tâche ou un Rendez-vous — synthétisée via Web Audio API.
 */
export function playRingtoneB(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const tones = [
      { freq: 698.46, offset: 0, dur: 0.16 }, // F5
      { freq: 932.33, offset: 0.22, dur: 0.22 }, // Bb5
    ];
    for (const tone of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + tone.offset;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(tone.freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + tone.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + tone.dur + 0.02);
    }
    setTimeout(() => {
      void ctx.close();
    }, 800);
  } catch {
    // Ignore audio context restrictions
  }
}

/**
 * Détection vie privée : vérifie si un kit mains libres / écouteur privé est connecté
 * avant d'autoriser la lecture vocale à haute voix.
 */
export async function isPrivateHeadsetConnected(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return false;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const headsetRegex =
      /(headset|headphone|earphone|earbud|buds|airpods|bluetooth|casque|ecouteur|écouteur|hands-free|mains libres)/i;
    return devices.some(
      (d) =>
        (d.kind === 'audiooutput' || d.kind === 'audioinput') &&
        headsetRegex.test(d.label || ''),
    );
  } catch {
    return false;
  }
}

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

class GeoRadarService {
  private watchId: string | null = null;
  private lastPosition: { lat: number; lon: number; ts: number } | null = null;
  private lastAlertByCity = new Map<string, number>();
  private readonly COOLDOWN_MS = 10 * 60 * 1000; // 10 min par ville
  private lastGeocodeTs = 0;
  private inFlightLocate: Promise<LocatedCityResult | null> | null = null;
  private lastLocateAttemptTs = 0;

  private async acquirePositionViaWatch(timeoutMs: number): Promise<Position | null> {
    return new Promise((resolve) => {
      let settled = false;
      let tempWatchId: string | null = null;

      const finish = (pos: Position | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (tempWatchId) {
          const idToClear = tempWatchId;
          tempWatchId = null;
          void Geolocation.clearWatch({ id: idToClear }).catch(() => undefined);
        }
        resolve(pos);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);

      void Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
        (position: Position | null) => {
          if (position && Number.isFinite(position.coords.latitude) && Number.isFinite(position.coords.longitude)) {
            finish(position);
          }
        },
      )
        .then((id) => {
          if (settled) {
            void Geolocation.clearWatch({ id }).catch(() => undefined);
          } else {
            tempWatchId = id;
          }
        })
        .catch(() => finish(null));
    });
  }

  private async buildLocatedResult(pos: Position): Promise<LocatedCityResult | null> {
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return null;
    }

    const accuracyMeters =
      typeof pos.coords.accuracy === 'number' &&
      Number.isFinite(pos.coords.accuracy) &&
      pos.coords.accuracy >= 0
        ? Math.round(pos.coords.accuracy)
        : null;

    const timestamp =
      typeof pos.timestamp === 'number' &&
      Number.isFinite(pos.timestamp) &&
      pos.timestamp > 0
        ? new Date(pos.timestamp).toISOString()
        : new Date().toISOString();

    const resolved = resolveCityFromCoordinates(lat, lon);
    let city = resolved.city;
    let wilaya = resolved.wilaya;

    // Hors du dictionnaire local (> 3 km d'un lieu connu) : géocodage inverse optionnel (uniquement si en ligne)
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (isOnline && resolved.nearestKnownDistMeters > 3000) {
      const place = await reverseGeocodeCity(lat, lon);
      if (place) {
        city = place.commune;
        wilaya = place.wilaya;
      }
    }

    // Ne jamais inventer « Alger » : conserver la position GPS réelle même hors dictionnaire local
    const finalCity = city ?? 'Position GPS';
    const finalWilaya = wilaya ?? '';

    return {
      city: finalCity,
      wilaya: finalWilaya,
      lat,
      lon,
      accuracyMeters,
      timestamp,
      fromGps: true,
    };
  }

  /**
   * Appelle @capacitor/geolocation (haute précision GNSS) avec limitation des tentatives
   * pour préserver la batterie et repli temporaire watchPosition sur Android hors GSM.
   */
  async locateCurrentCity(options?: { force?: boolean }): Promise<LocatedCityResult | null> {
    if (this.inFlightLocate) {
      return this.inFlightLocate;
    }

    const force = Boolean(options?.force);
    const now = Date.now();
    if (!force && this.lastLocateAttemptTs > 0 && now - this.lastLocateAttemptTs < MIN_AUTO_LOCATE_INTERVAL_MS) {
      return null;
    }
    this.lastLocateAttemptTs = now;

    const task = (async (): Promise<LocatedCityResult | null> => {
      try {
        if (Capacitor.isNativePlatform()) {
          await Geolocation.requestPermissions();
        }

        let pos: Position | null = null;

        // 1. Sur Android natif : priorité au plugin GNSS autonome (LocationManager.GPS_PROVIDER, sans GSM/Wi-Fi/GMS)
        if (Capacitor.isNativePlatform()) {
          try {
            const gnssFix = await NativeGnss.acquireGnssFix({
              timeoutMs: 25000,
              targetAccuracyMeters: 35,
            });
            if (Number.isFinite(gnssFix.latitude) && Number.isFinite(gnssFix.longitude)) {
              pos = {
                timestamp: gnssFix.timestamp || Date.now(),
                coords: {
                  latitude: gnssFix.latitude,
                  longitude: gnssFix.longitude,
                  accuracy: gnssFix.accuracy >= 0 ? gnssFix.accuracy : 0,
                  altitude: null,
                  altitudeAccuracy: null,
                  heading: null,
                  speed: null,
                },
              };
            }
          } catch {
            // Repli complémentaire ci-dessous (ex. intérieur sans vue ciel -> FusedLocation / réseau si disponible)
          }
        }

        // 2. Solution complémentaire : @capacitor/geolocation (Web/PC ou intérieur avec Wi-Fi/GSM)
        if (!pos) {
          try {
            pos = await Geolocation.getCurrentPosition({
              enableHighAccuracy: true,
              timeout: GNSS_POSITION_TIMEOUT_MS,
              maximumAge: force ? 0 : 30000,
            });
          } catch {
            if (Capacitor.isNativePlatform()) {
              pos = await this.acquirePositionViaWatch(GNSS_WATCH_FALLBACK_TIMEOUT_MS);
            }
          }
        }

        if (!pos) return null;
        return await this.buildLocatedResult(pos);
      } catch {
        return null;
      } finally {
        this.inFlightLocate = null;
      }
    })();

    this.inFlightLocate = task;
    return task;
  }

  async startWatching(
    getContext: () => { taches: Tache[]; isRestMode: boolean },
    onCityDetected: (cityName: string) => void,
    onAlert: (alert: GeoAlertEvent) => void,
    onPositionUpdate?: (loc: LocatedCityResult) => void,
  ): Promise<void> {
    if (this.watchId) return;

    try {
      if (Capacitor.isNativePlatform()) {
        await Geolocation.requestPermissions();
        await LocalNotifications.requestPermissions();
      }

      const id = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: GNSS_POSITION_TIMEOUT_MS, maximumAge: 10000 },
        (position: Position | null) => {
          if (!position) return;
          const { taches, isRestMode } = getContext();
          void this.handlePosition(position, taches, isRestMode, onCityDetected, onAlert, onPositionUpdate);
        },
      );
      this.watchId = id;
    } catch {
      // Sur PC sans GPS ou permission refusée : le radar reste prêt pour le simulateur
    }
  }

  async stopWatching(): Promise<void> {
    if (!this.watchId) return;
    try {
      await Geolocation.clearWatch({ id: this.watchId });
    } catch {
      // Ignore
    }
    this.watchId = null;
  }

  private async handlePosition(
    pos: Position,
    taches: Tache[],
    isRestMode: boolean,
    onCityDetected: (cityName: string) => void,
    onAlert: (alert: GeoAlertEvent) => void,
    onPositionUpdate?: (loc: LocatedCityResult) => void,
  ): Promise<void> {
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const now = Date.now();
    const accuracyMeters =
      typeof pos.coords.accuracy === 'number' &&
      Number.isFinite(pos.coords.accuracy) &&
      pos.coords.accuracy >= 0
        ? Math.round(pos.coords.accuracy)
        : null;
    const timestamp =
      typeof pos.timestamp === 'number' &&
      Number.isFinite(pos.timestamp) &&
      pos.timestamp > 0
        ? new Date(pos.timestamp).toISOString()
        : new Date(now).toISOString();

    let speedMs = typeof pos.coords.speed === 'number' && pos.coords.speed >= 0 ? pos.coords.speed : 0;
    let headingDeg =
      typeof pos.coords.heading === 'number' && pos.coords.heading >= 0 ? pos.coords.heading : null;

    if (this.lastPosition) {
      const dtSec = Math.max(1, (now - this.lastPosition.ts) / 1000);
      const movedM = haversineDistanceMeters(this.lastPosition.lat, this.lastPosition.lon, lat, lon);
      if (speedMs === 0 && movedM > 2) {
        speedMs = movedM / dtSec;
      }
      if (headingDeg === null && movedM > 5) {
        headingDeg = computeBearingDegrees(this.lastPosition.lat, this.lastPosition.lon, lat, lon);
      }
    }

    this.lastPosition = { lat, lon, ts: now };

    const speedKmh = Math.round(speedMs * 3.6);
    const radiusMeters = computeAdaptiveRadiusMeters(speedKmh);

    // Ville la plus proche pour mise à jour discrète de la barre d'état
    const resolved = resolveCityFromCoordinates(lat, lon);
    if (resolved.city && resolved.nearestKnownDistMeters <= 6000) {
      onCityDetected(resolved.city);
      onPositionUpdate?.({
        city: resolved.city,
        wilaya: resolved.wilaya ?? '',
        lat,
        lon,
        accuracyMeters,
        timestamp,
        fromGps: true,
      });
    } else if (now - this.lastGeocodeTs > 120000) {
      // Loin de tout lieu connu : identification optionnelle via Nominatim si en ligne, sinon dictionnaire local / GPS brut
      this.lastGeocodeTs = now;
      const fallbackName = resolved.city ?? 'Position GPS';
      const fallbackWilaya = resolved.wilaya ?? '';
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (isOnline) {
        void reverseGeocodeCity(lat, lon).then((place) => {
          const finalCity = place?.commune ?? fallbackName;
          const finalWilaya = place?.wilaya ?? fallbackWilaya;
          onCityDetected(finalCity);
          onPositionUpdate?.({
            city: finalCity,
            wilaya: finalWilaya,
            lat,
            lon,
            accuracyMeters,
            timestamp,
            fromGps: true,
          });
        });
      } else {
        onCityDetected(fallbackName);
        onPositionUpdate?.({
          city: fallbackName,
          wilaya: fallbackWilaya,
          lat,
          lon,
          accuracyMeters,
          timestamp,
          fromGps: true,
        });
      }
    }

    // Mode Repos : coupe 100 % des alertes
    if (isRestMode) return;

    // Vérification des villes contenant des tâches prévues (a_faire)
    const pendingTasks = taches.filter((t) => t.statut === 'a_faire');
    if (pendingTasks.length === 0) return;

    for (const lieu of LIEUX_ALGERIE) {
      const dist = haversineDistanceMeters(lat, lon, lieu.latitude, lieu.longitude);
      if (dist > radiusMeters) continue;

      // En voiture, vérifie le vecteur de direction (on se rapproche de la ville)
      if (speedKmh >= 12 && headingDeg !== null) {
        const bearingToCity = computeBearingDegrees(lat, lon, lieu.latitude, lieu.longitude);
        if (angleDiffDegrees(headingDeg, bearingToCity) > 60) {
          continue;
        }
      }

      const normLieu = normalize(lieu.nom);
      const matchingTasks = pendingTasks
        .filter(
          (t) =>
            normalize(t.lieu_personnalise) === normLieu ||
            normalize(t.lieu_wilaya) === normLieu,
        )
        .slice(0, 3); // Briefing d'approche limité aux 3 tâches prioritaires

      if (matchingTasks.length === 0) continue;

      const lastNotified = this.lastAlertByCity.get(lieu.nom) ?? 0;
      if (now - lastNotified < this.COOLDOWN_MS) continue;

      this.lastAlertByCity.set(lieu.nom, now);
      const alertEvent = await this.dispatchAlert(
        lieu.nom,
        Math.round(dist),
        speedKmh,
        radiusMeters,
        matchingTasks,
        false,
      );
      onAlert(alertEvent);
      break;
    }
  }

  /**
   * Simulateur de trajet GPS pour tester les alertes d'approche depuis un PC.
   */
  async simulateApproach(
    targetCityName: string,
    speedKmh: number,
    taches: Tache[],
    isRestMode: boolean,
  ): Promise<GeoAlertEvent | null> {
    if (isRestMode) return null;

    const normTarget = normalize(targetCityName);
    const matching = taches
      .filter(
        (t) =>
          t.statut === 'a_faire' &&
          (normalize(t.lieu_personnalise) === normTarget ||
            normalize(t.lieu_wilaya) === normTarget),
      )
      .slice(0, 3);

    const fallbackTasks: Tache[] =
      matching.length > 0
        ? matching
        : [
            {
              id: `sim-${Date.now()}`,
              titre: `Vérification prévue à ${targetCityName}`,
              jour_semaine: 'Lun',
              date: new Date().toISOString().slice(0, 10),
              lieu_wilaya: targetCityName,
              lieu_personnalise: targetCityName,
              activite: 'Achat',
              statut: 'a_faire',
              montant_dzd: null,
            },
          ];

    const radiusMeters = computeAdaptiveRadiusMeters(speedKmh);
    const simulatedDistance = speedKmh >= 12 ? Math.round(radiusMeters * 0.75) : 35;

    return this.dispatchAlert(
      targetCityName,
      simulatedDistance,
      speedKmh,
      radiusMeters,
      fallbackTasks,
      true,
    );
  }

  private async dispatchAlert(
    city: string,
    distanceMeters: number,
    speedKmh: number,
    radiusMeters: number,
    tasks: Tache[],
    simulated: boolean,
  ): Promise<GeoAlertEvent> {
    const primaryActivity: ActiviteType = tasks[0]?.activite ?? 'Tache';
    const ringtone: 'A' | 'B' = primaryActivity === 'Achat' ? 'A' : 'B';

    await triggerHaptic('heavy');
    if (ringtone === 'A') {
      playRingtoneA();
    } else {
      playRingtoneB();
    }

    const privateHeadsetConnected = await isPrivateHeadsetConnected();
    let spokeAloud = false;

    const summaryText = `Approche de ${city}. ${tasks.length} priorité${
      tasks.length > 1 ? 's' : ''
    } : ${tasks.map((t) => t.titre).join(', ')}.`;

    // Protection vie privée : lecture vocale uniquement si kit mains libres / écouteur privé
    if (privateHeadsetConnected) {
      spokeAloud = speakText(summaryText);
    }

    // Notification locale Capacitor (sur Android)
    try {
      if (Capacitor.isNativePlatform()) {
        await ensureAlarmChannel();
        await LocalNotifications.schedule({
          notifications: [
            {
              id: Math.floor(Date.now() % 100000),
              title: `Approche de ${city} (${distanceMeters} m)`,
              body: tasks.map((t) => `• ${t.titre}`).join('\n'),
              channelId: ALARM_CHANNEL_ID,
              schedule: { at: new Date(Date.now() + 250), allowWhileIdle: true },
            },
          ],
        });
      }
    } catch {
      // Ignore notification errors on web
    }

    return {
      city,
      distanceMeters,
      speedKmh,
      radiusMeters,
      tasks,
      ringtone,
      spokeAloud,
      privateHeadsetConnected,
      simulated,
    };
  }
}

export const geoRadarService = new GeoRadarService();
