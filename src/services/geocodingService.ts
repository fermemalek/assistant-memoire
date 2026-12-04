import { LIEUX_ALGERIE } from '../data/wilayas';

export interface PlaceInfo {
  commune: string;
  wilaya: string;
}

const CACHE_KEY = 'assistant_memoire_geocode_cache_v1';
const PLACES_KEY = 'assistant_memoire_known_places_v1';
const MAX_CACHE_ENTRIES = 300;
const MIN_INTERVAL_MS = 1100; // Politique d'usage Nominatim : 1 requête / seconde maximum
const REQUEST_TIMEOUT_MS = 4500;

let lastRequestTs = 0;

function normalizeName(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cacheKeyFor(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`; // ~1 km de précision
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota
  }
}

/** Associe un nom d'État Nominatim (ex. « Wilaya de Djelfa ») à l'une des 58 wilayas officielles. */
function matchOfficialWilaya(rawState: string): string {
  const cleaned = normalizeName(
    rawState.replace(/^\s*(wilaya|province)\s+(de |d'|d )?/i, '').replace(/^ولاية\s*/, ''),
  );
  if (!cleaned) return rawState;
  const wilayas = LIEUX_ALGERIE.filter((l) => l.type === 'wilaya');
  const exact = wilayas.find((w) => normalizeName(w.nom) === cleaned);
  if (exact) return exact.nom;
  const partial = wilayas.find((w) => {
    const n = normalizeName(w.nom);
    return n.includes(cleaned) || cleaned.includes(n);
  });
  return partial ? partial.nom : rawState.trim();
}

/** Utilise le nom canonique du dictionnaire local quand la commune y figure déjà. */
function canonicalCommuneName(name: string): string {
  const n = normalizeName(name);
  const found = LIEUX_ALGERIE.find((l) => normalizeName(l.nom) === n);
  return found ? found.nom : name.trim();
}

function registerKnownPlace(place: PlaceInfo): void {
  const places = readJson<Record<string, PlaceInfo>>(PLACES_KEY, {});
  places[normalizeName(place.commune)] = place;
  writeJson(PLACES_KEY, places);
}

/** Retourne une commune découverte dynamiquement (hors dictionnaire local) ou null. */
export function getKnownPlace(name: string): PlaceInfo | null {
  const places = readJson<Record<string, PlaceInfo>>(PLACES_KEY, {});
  return places[normalizeName(name)] ?? null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  suburb?: string;
  hamlet?: string;
  county?: string;
  state?: string;
  province?: string;
}

/**
 * Géocodage inverse OpenStreetMap Nominatim (national, gratuit) avec cache local.
 * Retourne null hors-ligne ou en cas d'échec : l'appelant garde alors le dictionnaire local.
 */
export async function reverseGeocodeCity(lat: number, lon: number): Promise<PlaceInfo | null> {
  const key = cacheKeyFor(lat, lon);
  const cache = readJson<Record<string, PlaceInfo>>(CACHE_KEY, {});
  if (cache[key]) return cache[key];

  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;

  const wait = lastRequestTs + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestTs = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=12&addressdetails=1` +
      `&accept-language=fr&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;

    const data = (await res.json()) as { address?: NominatimAddress & { country_code?: string } };
    const addr = data.address;
    if (!addr) return null;
    if (addr.country_code && addr.country_code.toLowerCase() !== 'dz') return null;

    const rawCommune =
      addr.city ||
      addr.town ||
      addr.village ||
      addr.municipality ||
      addr.suburb ||
      addr.hamlet ||
      (addr.county ? addr.county.replace(/^\s*Daïra\s+/i, '') : '');
    const rawState = addr.state || addr.province || '';
    if (!rawCommune) return null;

    const place: PlaceInfo = {
      commune: canonicalCommuneName(rawCommune),
      wilaya: rawState ? matchOfficialWilaya(rawState) : '',
    };
    if (!place.wilaya) {
      const fromDict = LIEUX_ALGERIE.find((l) => normalizeName(l.nom) === normalizeName(place.commune));
      place.wilaya = fromDict ? (fromDict.wilaya_parent ?? fromDict.nom) : place.commune;
    }

    const keys = Object.keys(cache);
    if (keys.length >= MAX_CACHE_ENTRIES) {
      delete cache[keys[0]];
    }
    cache[key] = place;
    writeJson(CACHE_KEY, cache);
    registerKnownPlace(place);
    return place;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
