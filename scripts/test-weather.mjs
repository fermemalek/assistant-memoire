import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Mock localStorage propre en mémoire pour Node
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  get length() {
    return store.size;
  },
  key: (i) => Array.from(store.keys())[i] ?? null,
};

// Compile weatherService.ts en mémoire via esbuild (0 dépendance supplémentaire)
const built = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/services/weatherService.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const mod = await import(
  'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')
);

const results = [];
async function runTest(name, fn) {
  store.clear();
  mod._resetInFlightWeatherRequestsForTest();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`FAIL  ${name}:`, err?.message || err);
  }
}

function makeOpenMeteoResponse(overrides = {}) {
  return {
    current: {
      time: '2026-12-06T08:00',
      temperature_2m: 12.4,
      apparent_temperature: 10.8,
      weather_code: 1,
      wind_speed_10m: 9,
      wind_direction_10m: 135,
      ...(overrides.current || {}),
    },
    daily: {
      temperature_2m_min: [4.2],
      temperature_2m_max: [16.8],
      sunrise: ['2026-12-06T07:38'],
      sunset: ['2026-12-06T17:35'],
      ...(overrides.daily || {}),
    },
  };
}

// 1. Premier démarrage sans Internet
await runTest('1. Premier démarrage sans Internet', async () => {
  globalThis.fetch = async () => {
    throw new Error('Network offline');
  };
  assert.equal(mod.loadCachedWeather({ city: 'Benhar', latitude: 35.4856, longitude: 3.0092 }), null);
  const res = await mod.fetchLiveWeather('Benhar', 35.4856, 3.0092, { force: true });
  assert.equal(res, null);
});

// 2. Cache valide pour Benhar + séparation observationTime / fetchedAt + neutralité vent faible
await runTest('2. Cache valide pour Benhar et horodatages distincts', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => makeOpenMeteoResponse(),
  });
  const live = await mod.fetchLiveWeather('Benhar', 35.4856, 3.0092, { force: true });
  assert.ok(live);
  assert.equal(live.city, 'Benhar');
  assert.equal(live.fromCache, false);
  assert.equal(live.observationTime, '2026-12-06T08:00');
  assert.ok(live.fetchedAt && live.fetchedAt !== live.observationTime);
  assert.equal(live.isHighWind, false);
  assert.ok(!/favorable|autoris/i.test(live.sprayWarning));

  const cached = mod.loadCachedWeather({ city: 'Benhar', latitude: 35.4856, longitude: 3.0092 });
  assert.ok(cached);
  assert.equal(cached.fromCache, true);
  assert.equal(cached.city, 'Benhar');
  assert.equal(cached.temperatureC, 12.4);
});

// 3. Changement Benhar -> Oran hors ligne
await runTest('3. Changement Benhar -> Oran hors ligne (rejet cache incompatible)', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => makeOpenMeteoResponse(),
  });
  await mod.fetchLiveWeather('Benhar', 35.4856, 3.0092, { force: true });

  // Passage hors ligne puis changement vers Oran
  globalThis.fetch = async () => {
    throw new Error('Network offline');
  };
  const oranCoords = mod.getCoordinatesForCity('Oran');
  assert.ok(oranCoords);
  assert.equal(
    mod.loadCachedWeather({ city: 'Oran', latitude: oranCoords.lat, longitude: oranCoords.lon }),
    null,
  );
  const oranRes = await mod.fetchLiveWeather('Oran', oranCoords.lat, oranCoords.lon, { force: true });
  assert.equal(oranRes, null);
});

// 4. Commune inconnue sans coordonnées (aucun repli sur Alger)
await runTest('4. Commune inconnue sans coordonnées (pas de repli Alger)', async () => {
  assert.equal(mod.getCoordinatesForCity('Commune Inconnue XYZ'), null);
  const withGps = mod.getCoordinatesForCity('Commune Inconnue XYZ', {
    city: 'Commune Inconnue XYZ',
    latitude: 35.1234,
    longitude: 3.4567,
    recordedAt: new Date().toISOString(),
  });
  assert.deepEqual(withGps, { lat: 35.1234, lon: 3.4567 });
});

// 5. Réponse API incomplète
await runTest('5. Réponse API incomplète rejetée', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      current: { time: '2026-12-06T08:00', temperature_2m: 14 }, // champs manquants
      daily: {},
    }),
  });
  const res = await mod.fetchLiveWeather('Djelfa', 34.6728, 3.263, { force: true });
  assert.equal(res, null);
});

// 6. Valeurs numériques invalides (NaN, Infinity, vent négatif)
await runTest('6. Valeurs numériques invalides rejetées', async () => {
  for (const bad of [
    { current: { temperature_2m: Number.NaN } },
    { current: { wind_speed_10m: -3 } },
    { current: { apparent_temperature: Number.POSITIVE_INFINITY } },
    { daily: { temperature_2m_max: ['18.0'] } },
  ]) {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => makeOpenMeteoResponse(bad),
    });
    const res = await mod.fetchLiveWeather('Djelfa', 34.6728, 3.263, { force: true });
    assert.equal(res, null);
  }
});

// 7. Cache JSON corrompu
await runTest('7. Cache JSON corrompu ou structure invalide nettoyé', async () => {
  localStorage.setItem('assistant_memoire_weather_cache_v3', '{corrupted json');
  assert.equal(mod.loadCachedWeather(), null);
  assert.equal(localStorage.getItem('assistant_memoire_weather_cache_v3'), null);

  localStorage.setItem(
    'assistant_memoire_weather_cache_v3',
    JSON.stringify({ city: 'Benhar', latitude: 35.48, longitude: 3.0, temperatureC: 'bad', updatedAt: 'invalid-date' }),
  );
  assert.equal(mod.loadCachedWeather(), null);
  assert.equal(localStorage.getItem('assistant_memoire_weather_cache_v3'), null);
});

// 8. Cache ancien (> 2 h configurable)
await runTest('8. Détection de cache ancien (seuil configurable 2 h)', async () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  const freshSnap = {
    observationTime: '2026-12-06T10:05:00.000Z',
    fetchedAt: '2026-12-06T10:10:00.000Z',
    updatedAt: '2026-12-06T10:10:00.000Z',
  };
  const oldSnap = {
    observationTime: '2026-12-06T09:50:00.000Z',
    fetchedAt: '2026-12-06T09:55:00.000Z',
    updatedAt: '2026-12-06T09:55:00.000Z',
  };
  assert.equal(mod.isWeatherStale(freshSnap, mod.DEFAULT_WEATHER_STALE_MS, now), false);
  assert.equal(mod.isWeatherStale(oldSnap, mod.DEFAULT_WEATHER_STALE_MS, now), true);
  // Seuil personnalisé 1 h : freshSnap (1h55) devient ancien
  assert.equal(mod.isWeatherStale(freshSnap, 60 * 60 * 1000, now), true);
});

// 9. Requêtes concurrentes terminées dans le désordre + mutualisation des requêtes identiques
await runTest('9. Mutualisation requêtes identiques & ordre concurrent (Benhar lent vs Oran rapide)', async () => {
  let fetchCount = 0;
  globalThis.fetch = async (url) => {
    fetchCount += 1;
    const isBenhar = String(url).includes('35.4856');
    await new Promise((r) => setTimeout(r, isBenhar ? 80 : 15));
    return {
      ok: true,
      json: async () =>
        makeOpenMeteoResponse({
          current: { temperature_2m: isBenhar ? 8.0 : 19.5 },
        }),
    };
  };

  // Mutualisation : 2 appels identiques simultanés => 1 seul fetch réseau
  const [a, b] = await Promise.all([
    mod.fetchLiveWeather('Benhar', 35.4856, 3.0092, { force: true }),
    mod.fetchLiveWeather('Benhar', 35.4856, 3.0092, { force: true }),
  ]);
  assert.equal(fetchCount, 1);
  assert.equal(a.temperatureC, 8.0);
  assert.equal(b.temperatureC, 8.0);

  // Concurrence dans le désordre (Benhar lancé avant, finit après Oran)
  let seq = 0;
  let uiWeather = null;
  const dispatch = async (city, lat, lon) => {
    const reqId = ++seq;
    const snap = await mod.fetchLiveWeather(city, lat, lon, { force: true });
    if (seq === reqId) uiWeather = snap;
  };
  const pSlowBenhar = dispatch('Benhar', 35.4856, 3.0092);
  const pFastOran = dispatch('Oran', 35.6969, -0.6331);
  await Promise.all([pSlowBenhar, pFastOran]);
  assert.equal(uiWeather.city, 'Oran');
  assert.equal(uiWeather.temperatureC, 19.5);
});

// 10. Affichage mobile 360 px & neutralité agricole
await runTest('10. Format compact 360 px et garde-fous UI HomeScreen', async () => {
  const compact = mod.formatCompactWeatherTime('2026-12-06T08:05');
  assert.equal(compact, '06/12 08:05');
  assert.ok(compact.length <= 11);

  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/components/HomeScreen.tsx'), 'utf8');
  assert.ok(homeSrc.includes('{weather.city}'), 'Commune explicite manquante');
  assert.ok(homeSrc.includes('formatCompactWeatherTime(weather.observationTime)'), 'Heure API manquante');
  assert.ok(homeSrc.includes('Données anciennes (> 2 h)'), 'Mention données anciennes manquante');
  assert.ok(homeSrc.includes('Météo indisponible'), 'État indisponible manquant');
  assert.ok(!/vent favorable|pulvérisation autorisée/i.test(homeSrc), 'Autorisation pulvérisation interdite');
});

const failed = results.filter((r) => !r.ok);
console.log(`\nRésumé : ${results.length - failed.length}/${results.length} tests réussis.`);
if (failed.length > 0) {
  process.exit(1);
}
