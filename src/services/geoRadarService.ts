import { isRecoveryPreview } from './profileRouter.TEST';
import { Capacitor } from '@capacitor/core';
import { Geolocation, type Position } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { ALARM_CHANNEL_ID, ensureAlarmChannel } from './notificationService';
import { reverseGeocodeCity } from './geocodingService';
import { getTaskGeoTarget, hasStoredTaskGeoTarget, type ConfirmedGeoTarget } from './taskGeoTarget';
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
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** Une destination précise prévaut sur la wilaya, jamais les deux. */
function taskTargetsPlace(task: Tache, normLieu: string): boolean {
  const explicitDestination = normalize(task.lieu_personnalise || '');
  return (explicitDestination || normalize(task.lieu_wilaya || '')) === normLieu;
}

class GeoRadarService {
  private watchId: string | null = null;
  private lastPosition: { lat: number; lon: number; ts: number } | null = null;
  private lastAlertByCity = new Map<string, number>();
  private readonly COOLDOWN_MS = 10 * 60 * 1000; // 10 min par ville
  private lastGeocodeTs = 0;

  /**
   * Appelle réellement @capacitor/geolocation (getCurrentPosition haute précision)
   * pour détecter la commune/wilaya algérienne la plus proche (Benhar, Aïn Oussara, Djelfa, Alger…).
   */
  async locateCurrentCity(): Promise<{
    city: string;
    lat: number;
    lon: number;
    wilaya: string;
    fromGps: boolean;
  } | null> {
    if(isRecoveryPreview())return null;
    try {
      if (Capacitor.isNativePlatform()) {
        await Geolocation.requestPermissions();
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 15000,
      });
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;

      // Priorité aux communes de terrain (Benhar, Aïn Oussara) dans un rayon de 25 km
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

      const detected =
        bestCommune && bestCommuneDist <= 25000
          ? bestCommune
          : bestWilaya ?? LIEUX_ALGERIE[15];

      let city = detected.nom;
      let wilaya = detected.type === 'commune' ? (detected.wilaya_parent ?? detected.nom) : detected.nom;

      // Hors du dictionnaire local (> 3 km d'un lieu connu) : géocodage inverse national (OpenStreetMap)
      const nearestKnownDist = Math.min(bestCommuneDist, bestWilayaDist);
      if (nearestKnownDist > 3000) {
        const place = await reverseGeocodeCity(lat, lon);
        if (place) {
          city = place.commune;
          wilaya = place.wilaya;
        }
      }

      return {
        city,
        wilaya,
        lat,
        lon,
        fromGps: true,
      };
    } catch {
      return null;
    }
  }

  async startWatching(
    getContext: () => { taches: Tache[]; isRestMode: boolean },
    onCityDetected: (cityName: string) => void,
    onAlert: (alert: GeoAlertEvent) => void,
  ): Promise<void> {
    if(isRecoveryPreview())return;
    if (this.watchId) return;

    try {
      if (Capacitor.isNativePlatform()) {
        await Geolocation.requestPermissions();
        await LocalNotifications.requestPermissions();
      }

      const id = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
        (position: Position | null) => {
          if (!position) return;
          const { taches, isRestMode } = getContext();
          void this.handlePosition(position, taches, isRestMode, onCityDetected, onAlert);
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
  ): Promise<void> {
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    const now = Date.now();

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

    const speedKmh = Math.round(speedMs * 3.6);
    const radiusMeters = computeAdaptiveRadiusMeters(speedKmh);

    // Un fix dont l'incertitude dépasse le rayon ne prouve pas la proximité.
    // Ne pas enregistrer un fix rejeté : il fausserait la vitesse/cap du suivant.
    const accuracy = pos.coords.accuracy;
    if (
      !Number.isFinite(lat) || Math.abs(lat) > 90 ||
      !Number.isFinite(lon) || Math.abs(lon) > 180 ||
      !Number.isFinite(radiusMeters) ||
      !Number.isFinite(accuracy) || accuracy < 0 || accuracy > radiusMeters
    ) return;

    this.lastPosition = { lat, lon, ts: now };

    // Ville la plus proche pour mise à jour discrète de la barre d'état
    let nearest: Lieu | null = null;
    let nearestDist = Infinity;
    for (const lieu of LIEUX_ALGERIE) {
      const d = haversineDistanceMeters(lat, lon, lieu.latitude, lieu.longitude);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = lieu;
      }
    }
    if (nearest && nearestDist <= 6000) {
      onCityDetected(nearest.nom);
    } else if (now - this.lastGeocodeTs > 120000) {
      // Loin de tout lieu connu : identification de la commune réelle via Nominatim (avec cache local)
      this.lastGeocodeTs = now;
      const fallbackName = nearest && nearestDist <= 25000 ? nearest.nom : null;
      void reverseGeocodeCity(lat, lon).then((place) => {
        if (place) onCityDetected(place.commune);
        else if (fallbackName) onCityDetected(fallbackName);
      });
    }

    // Mode Repos : coupe 100 % des alertes
    if (isRestMode) return;

    // Vérification des villes contenant des tâches prévues (a_faire)
    const pendingTasks = taches.filter((t) => t.statut === 'a_faire');
    if (pendingTasks.length === 0) return;

    // Cibles explicites de tâche : le point GPS confirmé est indépendant du
    // géocodage approximatif et disponible sur cet appareil sans Internet.
    const preciseGroups = new Map<string, { target: ConfirmedGeoTarget; tasks: Tache[] }>();
    const preciseTaskIds = new Set<string>();
    for (const task of pendingTasks) {
      const target = getTaskGeoTarget(task);
      // Même un point invalide enregistré bloque le fallback administratif.
      if (target || hasStoredTaskGeoTarget(task)) preciseTaskIds.add(task.id);
      if (!target) continue;
      const key = JSON.stringify(['pin', normalize(target.name), normalize(target.wilaya), target.latitude, target.longitude]);
      const group = preciseGroups.get(key);
      if (group) {
        group.tasks.push(task);
        // Pour un même point, appliquer l'incertitude la plus conservatrice.
        if (target.accuracyMeters > group.target.accuracyMeters) group.target = target;
      } else {
        preciseGroups.set(key, { target, tasks: [task] });
      }
    }
    for (const [key, { target, tasks }] of preciseGroups) {
      const dist = haversineDistanceMeters(lat, lon, target.latitude, target.longitude);
      // Les deux incertitudes sont prises en compte, pas seulement la distance affichée.
      if (dist + accuracy + target.accuracyMeters > radiusMeters) continue;
      if (speedKmh >= 12 && headingDeg !== null && dist > accuracy + target.accuracyMeters) {
        const bearing = computeBearingDegrees(lat, lon, target.latitude, target.longitude);
        if (angleDiffDegrees(headingDeg, bearing) > 60) continue;
      }
      const lastNotified = this.lastAlertByCity.get(key) ?? 0;
      if (now - lastNotified < this.COOLDOWN_MS) continue;
      this.lastAlertByCity.set(key, now);
      onAlert(await this.dispatchAlert(
        target.name,
        Math.round(dist),
        speedKmh,
        radiusMeters,
        tasks.slice(0, 3),
        false,
      ));
      return;
    }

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
        .filter((t) => !preciseTaskIds.has(t.id) && taskTargetsPlace(t, normLieu))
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
          taskTargetsPlace(t, normTarget),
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
