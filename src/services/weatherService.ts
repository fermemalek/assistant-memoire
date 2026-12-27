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
  updatedAt: string; // ISO string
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
  accuracyMeters: number | null;
}

const WEATHER_CACHE_KEY = 'assistant_memoire_weather_cache_v2';
const LAST_GPS_POS_KEY = 'assistant_memoire_last_gps_pos_v2';
const LEGACY_LAST_GPS_POS_KEY = 'assistant_memoire_last_gps_pos_v1';

export function loadLastKnownGpsPosition(): LastKnownGpsPosition | null {
  try {
    // Purge de l'ancienne clé v1 pouvant contenir un faux repli "Alger"
    if (localStorage.getItem(LEGACY_LAST_GPS_POS_KEY) !== null) {
      localStorage.removeItem(LEGACY_LAST_GPS_POS_KEY);
    }
    const raw = localStorage.getItem(LAST_GPS_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastKnownGpsPosition>;
    if (
      typeof parsed.city !== 'string' ||
      !parsed.city.trim() ||
      typeof parsed.latitude !== 'number' ||
      !Number.isFinite(parsed.latitude) ||
      typeof parsed.longitude !== 'number' ||
      !Number.isFinite(parsed.longitude) ||
      typeof parsed.recordedAt !== 'string' ||
      !parsed.recordedAt.trim()
    ) {
      return null;
    }
    const accuracyMeters =
      typeof parsed.accuracyMeters === 'number' && Number.isFinite(parsed.accuracyMeters)
        ? Math.round(parsed.accuracyMeters)
        : null;
    return {
      city: parsed.city.trim(),
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      recordedAt: parsed.recordedAt,
      accuracyMeters,
    };
  } catch {
    return null;
  }
}

export function saveLastKnownGpsPosition(pos: {
  city: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters?: number | null;
}): void {
  try {
    const normalized: LastKnownGpsPosition = {
      city: pos.city.trim(),
      latitude: pos.latitude,
      longitude: pos.longitude,
      recordedAt: pos.recordedAt,
      accuracyMeters:
        typeof pos.accuracyMeters === 'number' && Number.isFinite(pos.accuracyMeters)
          ? Math.round(pos.accuracyMeters)
          : null,
    };
    localStorage.setItem(LAST_GPS_POS_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota
  }
}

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
  if (!isoDateTime) return fallback;
  const idx = isoDateTime.indexOf('T');
  return idx >= 0 ? isoDateTime.slice(idx + 1, idx + 6) : fallback;
}

export function loadCachedWeather(): WeatherSnapshot | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeatherSnapshot;
    return { ...parsed, fromCache: true };
  } catch {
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

export function getCoordinatesForCity(cityName: string): { lat: number; lon: number } {
  const norm = cityName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const found = LIEUX_ALGERIE.find(
    (l) =>
      l.nom
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '') === norm,
  );
  if (found) {
    return { lat: found.latitude, lon: found.longitude };
  }
  return { lat: 36.7538, lon: 3.0588 }; // Alger par défaut
}

/**
 * Récupère la météo, le vent, min/max et lever/coucher du soleil via Open-Meteo (gratuit, sans clé API)
 * avec repli automatique sur le cache local en zone blanche.
 */
export async function fetchLiveWeather(
  city: string,
  latitude: number,
  longitude: number,
): Promise<WeatherSnapshot | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(4)}` +
      `&longitude=${longitude.toFixed(4)}` +
      `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m` +
      `&daily=temperature_2m_min,temperature_2m_max,sunrise,sunset&forecast_days=1&timezone=auto`;

    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return loadCachedWeather();
    }

    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
        wind_direction_10m?: number;
      };
      daily?: {
        temperature_2m_min?: number[];
        temperature_2m_max?: number[];
        sunrise?: string[];
        sunset?: string[];
      };
    };

    if (!data.current) {
      return loadCachedWeather();
    }

    const code = Number(data.current.weather_code ?? 0);
    const windDeg = Number(data.current.wind_direction_10m ?? 0);
    const windSpeed = Math.round(Number(data.current.wind_speed_10m ?? 0));
    const temp = Math.round(Number(data.current.temperature_2m ?? 20) * 10) / 10;
    const feels = Math.round(Number(data.current.apparent_temperature ?? temp) * 10) / 10;
    const minT = Math.round(Number(data.daily?.temperature_2m_min?.[0] ?? temp - 4) * 10) / 10;
    const maxT = Math.round(Number(data.daily?.temperature_2m_max?.[0] ?? temp + 5) * 10) / 10;
    const decoded = decodeWmoCode(code);
    const isHighWind = windSpeed >= 15;

    const snapshot: WeatherSnapshot = {
      city,
      latitude,
      longitude,
      temperatureC: temp,
      feelsLikeC: feels,
      minTempC: minT,
      maxTempC: maxT,
      sunrise: extractHHMM(data.daily?.sunrise?.[0], '07:30'),
      sunset: extractHHMM(data.daily?.sunset?.[0], '17:45'),
      windSpeedKmh: windSpeed,
      windDirectionDeg: Math.round(windDeg),
      windCardinal: degreesToCardinal(windDeg),
      weatherCode: code,
      label: decoded.label,
      icon: decoded.icon,
      isHighWind,
      sprayWarning: isHighWind
        ? 'Pulvérisation déconseillée — vent fort'
        : 'Conditions calmes — vent favorable',
      updatedAt: new Date().toISOString(),
      fromCache: false,
    };

    saveCachedWeather(snapshot);
    return snapshot;
  } catch {
    return loadCachedWeather();
  } finally {
    clearTimeout(timer);
  }
}
