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

const WEATHER_CACHE_KEY = 'assistant_memoire_weather_cache_v3';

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
  const fallback = () => {
    const cached = loadCachedWeather();
    if (!cached || cached.city !== city ||
        Math.abs(cached.latitude - latitude) > 0.01 ||
        Math.abs(cached.longitude - longitude) > 0.01) return null;
    return { ...cached, sprayWarning: 'Données en cache — vérifier sur place' };
  };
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
      return fallback();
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

    if (!data.current || ![
      data.current.weather_code, data.current.wind_direction_10m,
      data.current.wind_speed_10m, data.current.temperature_2m,
      data.current.apparent_temperature, data.daily?.temperature_2m_min?.[0],
      data.daily?.temperature_2m_max?.[0],
    ].every(v => typeof v === 'number' && Number.isFinite(v))) {
      return fallback();
    }

    const code = Number(data.current.weather_code !);
    const windDeg = Number(data.current.wind_direction_10m ?? 0);
    const windSpeed = Math.round(Number(data.current.wind_speed_10m ?? 0));
    const temp = Math.round(Number(data.current.temperature_2m !) * 10) / 10;
    const feels = Math.round(Number(data.current.apparent_temperature !) * 10) / 10;
    const minT = Math.round(Number(data.daily?.temperature_2m_min?.[0] !) * 10) / 10;
    const maxT = Math.round(Number(data.daily?.temperature_2m_max?.[0] !) * 10) / 10;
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
      sunrise: extractHHMM(data.daily?.sunrise?.[0]),
      sunset: extractHHMM(data.daily?.sunset?.[0]),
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
      updatedAt: new Date().toISOString(),
      fromCache: false,
    };

    saveCachedWeather(snapshot);
    return snapshot;
  } catch {
    return fallback();
  } finally {
    clearTimeout(timer);
  }
}
