import { LIEUX_ALGERIE } from '../data/wilayas';

export type WeatherIconKind =
  | 'sun'
  | 'partly-cloudy'
  | 'cloudy'
  | 'fog'
  | 'rain'
  | 'storm'
  | 'snow';

export type CardinalDirection = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SO' | 'O' | 'NO';

export type WeatherStatus = 'loading' | 'live' | 'cached' | 'unavailable';

export interface WeatherSnapshot {
  city: string;
  latitude: number;
  longitude: number;
  temperatureC: number;
  feelsLikeC: number;
  minTempC: number;
  maxTempC: number;
  sunrise: string;
  sunset: string;
  windSpeedKmh: number;
  windDirectionDeg: number;
  windCardinal: CardinalDirection;
  weatherCode: number;
  label: string;
  icon: WeatherIconKind;
  sprayWarning: string;
  isHighWind: boolean;
  /** Heure des données météo fournie par l'API Open-Meteo (current.time). */
  observationTime: string;
  /** Heure exacte de téléchargement (ISO UTC). */
  fetchedAt: string;
  /** Alias rétrocompatible de fetchedAt. */
  updatedAt: string;
  fromCache?: boolean;
}

export type LocationSource = 'gps' | 'last_known' | 'manual' | 'unknown';

export interface LocationState {
  source: LocationSource;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  timestamp: string | null;
}

export interface LastKnownGpsPosition {
  city: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters?: number | null;
}

export interface FetchWeatherOptions {
  /** Force un appel réseau même si un relevé très récent existe en cache. */
  force?: boolean;
  /** Intervalle minimal (ms) avant de relancer un appel réseau pour la même position. */
  minRefreshIntervalMs?: number;
}

const WEATHER_CACHE_KEY = 'assistant_memoire_weather_cache_v3';
const LEGACY_WEATHER_CACHE_KEY = 'assistant_memoire_weather_cache_v2';
const LAST_GPS_POS_KEY = 'assistant_memoire_last_gps_pos_v2';
const LEGACY_LAST_GPS_POS_KEY = 'assistant_memoire_last_gps_pos_v1';

export const WEATHER_FETCH_TIMEOUT_MS = 4500;
/** Seuil configurable indicatif de fraîcheur (2 heures). Ne constitue pas une garantie agricole. */
export const DEFAULT_WEATHER_STALE_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MIN_REFRESH_MS = 60 * 1000;
const COORD_TOLERANCE_DEG = 0.01;

const VALID_CARDINALS = new Set<CardinalDirection>(['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']);
const VALID_ICONS = new Set<WeatherIconKind>([
  'sun',
  'partly-cloudy',
  'cloudy',
  'fog',
  'rain',
  'storm',
  'snow',
]);

/** Mutualisation des requêtes simultanées identiques. */
const inFlightRequests = new Map<string, Promise<WeatherSnapshot | null>>();

function normalizeCityName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidTimestamp(v: unknown): v is string {
  if (typeof v !== 'string' || !v.trim()) return false;
  return Number.isFinite(Date.parse(v));
}

export function degreesToCardinal(deg: number): CardinalDirection {
  const normalized = ((deg % 360) + 360) % 360;
  const dirs: CardinalDirection[] = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round(normalized / 45) % 8;
  return dirs[idx];
}

function decodeWmoCode(code: number): { label: string; icon: WeatherIconKind } {
  if (code === 0) return { label: 'Ciel dégagé', icon: 'sun' };
  if (code === 1 || code === 2) return { label: 'Partiellement nuageux', icon: 'partly-cloudy' };
  if (code === 3) return { label: 'Couvert', icon: 'cloudy' };
  if (code === 45 || code === 48) return { label: 'Brouillard', icon: 'fog' };
  if (code >= 51 && code <= 67) return { label: 'Pluie légère', icon: 'rain' };
  if (code >= 71 && code <= 77) return { label: 'Neige', icon: 'snow' };
  if (code >= 80 && code <= 82) return { label: 'Averses', icon: 'rain' };
  if (code >= 95) return { label: 'Orage', icon: 'storm' };
  return { label: 'Temps variable', icon: 'partly-cloudy' };
}

function extractHHMM(isoDateTime?: string, fallback = '--:--'): string {
  if (typeof isoDateTime !== 'string') return fallback;
  const match = isoDateTime.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : fallback;
}

/** Formate un horodatage ISO/local de façon compacte pour écrans 360 px (ex. "06/12 08:00"). */
export function formatCompactWeatherTime(isoOrLocal: string): string {
  const ms = Date.parse(isoOrLocal);
  if (!Number.isFinite(ms)) return '--:--';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

/** Formate l'ancienneté d'une position de façon compacte pour écrans 360 px. */
export function formatLocationAge(isoTimestamp: string | null, nowMs = Date.now()): string {
  if (!isoTimestamp) return '';
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "à l'instant";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `il y a ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `il y a ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  return `il y a ${diffDays} j`;
}

/**
 * Indique si les données météo dépassent le seuil configurable (2 h par défaut).
 * Seuil purement indicatif, ne constituant pas une garantie de sécurité agricole.
 */
export function isWeatherStale(
  snapshot: WeatherSnapshot,
  staleThresholdMs = DEFAULT_WEATHER_STALE_MS,
  nowMs = Date.now(),
): boolean {
  const obsMs = Date.parse(snapshot.observationTime);
  const fetchMs = Date.parse(snapshot.fetchedAt || snapshot.updatedAt);
  const refMs =
    Number.isFinite(obsMs) && Number.isFinite(fetchMs)
      ? Math.min(obsMs, fetchMs)
      : Number.isFinite(fetchMs)
        ? fetchMs
        : obsMs;
  if (!Number.isFinite(refMs)) return true;
  return nowMs - refMs > staleThresholdMs;
}

function validateWeatherSnapshot(raw: unknown): WeatherSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.city !== 'string' || !obj.city.trim()) return null;
  if (!isFiniteNum(obj.latitude) || obj.latitude < -90 || obj.latitude > 90) return null;
  if (!isFiniteNum(obj.longitude) || obj.longitude < -180 || obj.longitude > 180) return null;

  if (
    !isFiniteNum(obj.temperatureC) ||
    !isFiniteNum(obj.feelsLikeC) ||
    !isFiniteNum(obj.minTempC) ||
    !isFiniteNum(obj.maxTempC) ||
    !isFiniteNum(obj.windSpeedKmh) ||
    obj.windSpeedKmh < 0 ||
    !isFiniteNum(obj.windDirectionDeg) ||
    !isFiniteNum(obj.weatherCode)
  ) {
    return null;
  }

  if (
    typeof obj.windCardinal !== 'string' ||
    !VALID_CARDINALS.has(obj.windCardinal as CardinalDirection)
  ) {
    return null;
  }
  if (typeof obj.icon !== 'string' || !VALID_ICONS.has(obj.icon as WeatherIconKind)) {
    return null;
  }
  if (typeof obj.label !== 'string' || !obj.label.trim()) return null;

  const fetchedAt = isValidTimestamp(obj.fetchedAt)
    ? obj.fetchedAt
    : isValidTimestamp(obj.updatedAt)
      ? obj.updatedAt
      : null;
  if (!fetchedAt) return null;

  const observationTime = isValidTimestamp(obj.observationTime) ? obj.observationTime : fetchedAt;
  const isHighWind = obj.windSpeedKmh >= 15;

  return {
    city: obj.city.trim(),
    latitude: obj.latitude,
    longitude: obj.longitude,
    temperatureC: obj.temperatureC,
    feelsLikeC: obj.feelsLikeC,
    minTempC: obj.minTempC,
    maxTempC: obj.maxTempC,
    sunrise: typeof obj.sunrise === 'string' && obj.sunrise.trim() ? obj.sunrise : '--:--',
    sunset: typeof obj.sunset === 'string' && obj.sunset.trim() ? obj.sunset : '--:--',
    windSpeedKmh: obj.windSpeedKmh,
    windDirectionDeg: obj.windDirectionDeg,
    windCardinal: obj.windCardinal as CardinalDirection,
    weatherCode: obj.weatherCode,
    label: obj.label.trim(),
    icon: obj.icon as WeatherIconKind,
    isHighWind,
    sprayWarning: isHighWind
      ? 'Pulvérisation déconseillée — vent fort'
      : 'Vent faible — vérifier les conditions sur place',
    observationTime,
    fetchedAt,
    updatedAt: fetchedAt,
    fromCache: true,
  };
}

export function matchesWeatherLocation(
  snapshot: WeatherSnapshot,
  expected?: { city?: string; latitude?: number; longitude?: number },
): boolean {
  if (!expected) return true;
  if (
    expected.city &&
    normalizeCityName(snapshot.city) !== normalizeCityName(expected.city)
  ) {
    return false;
  }
  if (
    isFiniteNum(expected.latitude) &&
    Math.abs(snapshot.latitude - expected.latitude) > COORD_TOLERANCE_DEG
  ) {
    return false;
  }
  if (
    isFiniteNum(expected.longitude) &&
    Math.abs(snapshot.longitude - expected.longitude) > COORD_TOLERANCE_DEG
  ) {
    return false;
  }
  return true;
}

/**
 * Charge et valide strictement le cache météo local.
 * Rejette tout JSON corrompu, valeur non finie, horodatage invalide ou localisation incompatible.
 */
export function loadCachedWeather(expected?: {
  city?: string;
  latitude?: number;
  longitude?: number;
}): WeatherSnapshot | null {
  try {
    localStorage.removeItem(LEGACY_WEATHER_CACHE_KEY);
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const validated = validateWeatherSnapshot(parsed);
    if (!validated) {
      localStorage.removeItem(WEATHER_CACHE_KEY);
      return null;
    }
    if (!matchesWeatherLocation(validated, expected)) {
      return null;
    }
    return {
      ...validated,
      fromCache: true,
      sprayWarning: 'Données en cache — vérifier sur place',
    };
  } catch {
    try {
      localStorage.removeItem(WEATHER_CACHE_KEY);
    } catch {
      // Ignore
    }
    return null;
  }
}

function saveCachedWeather(snapshot: WeatherSnapshot): void {
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota
  }
}

export function saveLastKnownGpsPosition(pos: LastKnownGpsPosition): void {
  if (
    !pos.city.trim() ||
    !isFiniteNum(pos.latitude) ||
    !isFiniteNum(pos.longitude) ||
    !isValidTimestamp(pos.recordedAt)
  ) {
    return;
  }
  const accuracyMeters =
    isFiniteNum(pos.accuracyMeters) && pos.accuracyMeters >= 0
      ? Math.round(pos.accuracyMeters)
      : null;
  try {
    localStorage.setItem(
      LAST_GPS_POS_KEY,
      JSON.stringify({
        city: pos.city.trim(),
        latitude: pos.latitude,
        longitude: pos.longitude,
        recordedAt: pos.recordedAt,
        accuracyMeters,
      }),
    );
  } catch {
    // Ignore quota
  }
}

export function loadLastKnownGpsPosition(): LastKnownGpsPosition | null {
  try {
    // Purge l'ancienne clé v1 (pouvant contenir un ancien défaut Alger d'avant v2)
    localStorage.removeItem(LEGACY_LAST_GPS_POS_KEY);
    const raw = localStorage.getItem(LAST_GPS_POS_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw) as Partial<LastKnownGpsPosition>;
    if (
      typeof obj.city !== 'string' ||
      !obj.city.trim() ||
      !isFiniteNum(obj.latitude) ||
      !isFiniteNum(obj.longitude) ||
      !isValidTimestamp(obj.recordedAt)
    ) {
      return null;
    }
    const accuracyMeters =
      isFiniteNum(obj.accuracyMeters) && obj.accuracyMeters >= 0
        ? Math.round(obj.accuracyMeters)
        : null;
    return {
      city: obj.city.trim(),
      latitude: obj.latitude,
      longitude: obj.longitude,
      recordedAt: obj.recordedAt,
      accuracyMeters,
    };
  } catch {
    return null;
  }
}

/**
 * Résout les coordonnées d'une commune/wilaya du dictionnaire local ou de la dernière position GPS connue.
 * Ne se replie JAMAIS automatiquement sur Alger si la commune est inconnue.
 */
export function getCoordinatesForCity(
  cityName: string,
  lastGps?: LastKnownGpsPosition | null,
): { lat: number; lon: number } | null {
  const norm = normalizeCityName(cityName);
  if (!norm) return null;

  if (lastGps && normalizeCityName(lastGps.city) === norm) {
    return { lat: lastGps.latitude, lon: lastGps.longitude };
  }

  const found = LIEUX_ALGERIE.find((l) => normalizeCityName(l.nom) === norm);
  if (found) {
    return { lat: found.latitude, lon: found.longitude };
  }

  return null;
}

/**
 * Récupère la météo, le vent, min/max et lever/coucher du soleil via Open-Meteo (gratuit, sans clé API)
 * avec mutualisation des requêtes simultanées, validation stricte et repli cache local compatible.
 */
export async function fetchLiveWeather(
  city: string,
  latitude: number,
  longitude: number,
  options: FetchWeatherOptions = {},
): Promise<WeatherSnapshot | null> {
  if (!city.trim() || !isFiniteNum(latitude) || !isFiniteNum(longitude)) {
    return null;
  }

  const fallback = (): WeatherSnapshot | null =>
    loadCachedWeather({ city, latitude, longitude });

  // Évite les requêtes répétitives inutiles si un relevé très récent existe déjà pour la même localisation
  const minRefresh = options.minRefreshIntervalMs ?? DEFAULT_MIN_REFRESH_MS;
  if (!options.force && minRefresh > 0) {
    const recent = fallback();
    if (recent) {
      const ageMs = Date.now() - Date.parse(recent.fetchedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < minRefresh) {
        return recent;
      }
    }
  }

  // Mutualisation des requêtes simultanées identiques
  const reqKey = `${normalizeCityName(city)}|${latitude.toFixed(3)}|${longitude.toFixed(3)}`;
  const existing = inFlightRequests.get(reqKey);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<WeatherSnapshot | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEATHER_FETCH_TIMEOUT_MS);

    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(4)}` +
        `&longitude=${longitude.toFixed(4)}` +
        `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m` +
        `&daily=temperature_2m_min,temperature_2m_max,sunrise,sunset&forecast_days=1&timezone=auto`;

      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        return fallback();
      }

      const data = (await res.json()) as {
        current?: {
          time?: unknown;
          temperature_2m?: unknown;
          apparent_temperature?: unknown;
          weather_code?: unknown;
          wind_speed_10m?: unknown;
          wind_direction_10m?: unknown;
        };
        daily?: {
          temperature_2m_min?: unknown[];
          temperature_2m_max?: unknown[];
          sunrise?: unknown[];
          sunset?: unknown[];
        };
      };

      const cur = data.current;
      const minRaw = data.daily?.temperature_2m_min?.[0];
      const maxRaw = data.daily?.temperature_2m_max?.[0];

      if (
        !cur ||
        !isFiniteNum(cur.weather_code) ||
        !isFiniteNum(cur.wind_direction_10m) ||
        !isFiniteNum(cur.wind_speed_10m) ||
        cur.wind_speed_10m < 0 ||
        !isFiniteNum(cur.temperature_2m) ||
        !isFiniteNum(cur.apparent_temperature) ||
        !isFiniteNum(minRaw) ||
        !isFiniteNum(maxRaw)
      ) {
        return fallback();
      }

      const fetchedAt = new Date().toISOString();
      const observationTime = isValidTimestamp(cur.time) ? cur.time : fetchedAt;
      const code = cur.weather_code;
      const windDeg = cur.wind_direction_10m;
      const windSpeed = Math.round(cur.wind_speed_10m);
      const temp = Math.round(cur.temperature_2m * 10) / 10;
      const feels = Math.round(cur.apparent_temperature * 10) / 10;
      const minT = Math.round(minRaw * 10) / 10;
      const maxT = Math.round(maxRaw * 10) / 10;
      const decoded = decodeWmoCode(code);
      const isHighWind = windSpeed >= 15;

      const snapshot: WeatherSnapshot = {
        city: city.trim(),
        latitude,
        longitude,
        temperatureC: temp,
        feelsLikeC: feels,
        minTempC: minT,
        maxTempC: maxT,
        sunrise: extractHHMM(
          typeof data.daily?.sunrise?.[0] === 'string' ? data.daily.sunrise[0] : undefined,
        ),
        sunset: extractHHMM(
          typeof data.daily?.sunset?.[0] === 'string' ? data.daily.sunset[0] : undefined,
        ),
        windSpeedKmh: windSpeed,
        windDirectionDeg: Math.round(windDeg),
        windCardinal: degreesToCardinal(windDeg),
        weatherCode: code,
        label: decoded.label,
        icon: decoded.icon,
        isHighWind,
        sprayWarning: isHighWind
          ? 'Pulvérisation déconseillée — vent fort'
          : 'Vent faible — vérifier les conditions sur place',
        observationTime,
        fetchedAt,
        updatedAt: fetchedAt,
        fromCache: false,
      };

      saveCachedWeather(snapshot);
      return snapshot;
    } catch {
      return fallback();
    } finally {
      clearTimeout(timer);
      inFlightRequests.delete(reqKey);
    }
  })();

  inFlightRequests.set(reqKey, promise);
  return promise;
}

/** Exposé uniquement pour les tests unitaires afin de réinitialiser les requêtes en cours. */
export function _resetInFlightWeatherRequestsForTest(): void {
  inFlightRequests.clear();
}
