import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Mock localStorage en mémoire pour Node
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

async function loadTsModule(relPath) {
  const built = await esbuild.build({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  });
  return import(
    'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')
  );
}

const weatherMod = await loadTsModule('src/services/weatherService.ts');
const geoMod = await loadTsModule('src/services/geoRadarService.ts');
const aiMod = await loadTsModule('src/services/aiRouter.ts');

const results = [];
async function runTest(name, fn) {
  store.clear();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`FAIL  ${name}:`, err?.message || err);
  }
}

await runTest('1. Premier démarrage sans GPS ni cache -> aucune position connue, jamais Alger', () => {
  const last = weatherMod.loadLastKnownGpsPosition();
  assert.equal(last, null);

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
  assert.equal(appSrc.includes("?? 'Alger'"), false, 'App.tsx ne doit plus avoir de fallback Alger');
  assert.equal(appSrc.includes("source: 'unknown'"), true, 'App.tsx doit initialiser source: unknown');

  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/components/HomeScreen.tsx'), 'utf8');
  assert.equal(homeSrc.includes('Position inconnue'), true, 'HomeScreen doit afficher Position inconnue');
});

await runTest('2. Résolution locale GPS sur Benhar et Aïn Oussara sans Internet', () => {
  const benhar = geoMod.resolveCityFromCoordinates(35.486, 3.009);
  assert.equal(benhar.city, 'Benhar');
  assert.equal(benhar.wilaya, 'Djelfa');

  const ainOussara = geoMod.resolveCityFromCoordinates(35.452, 2.908);
  assert.equal(ainOussara.city, 'Aïn Oussara');
  assert.equal(ainOussara.wilaya, 'Djelfa');
});

await runTest('3. Coordonnées hors rayon connu ou invalides -> jamais de repli sur Alger', () => {
  const ocean = geoMod.resolveCityFromCoordinates(0, 0);
  assert.equal(ocean.city, null);
  assert.equal(ocean.wilaya, null);

  const abroad = geoMod.resolveCityFromCoordinates(48.8566, 2.3522);
  assert.equal(abroad.city, null);
  assert.equal(abroad.wilaya, null);

  const invalid = geoMod.resolveCityFromCoordinates(Number.NaN, 3.0);
  assert.equal(invalid.city, null);

  const geoSrc = fs.readFileSync(path.join(rootDir, 'src/services/geoRadarService.ts'), 'utf8');
  assert.equal(geoSrc.includes('LIEUX_ALGERIE[15]'), false, 'LIEUX_ALGERIE[15] (Alger) doit être supprimé');
});

await runTest('4. Persistance LastKnownGpsPosition avec précision et rétrocompatibilité ancien format', () => {
  const nowIso = '2026-12-06T08:00:00.000Z';
  weatherMod.saveLastKnownGpsPosition({
    city: 'Benhar',
    latitude: 35.3489,
    longitude: 2.9986,
    recordedAt: nowIso,
    accuracyMeters: 14.6,
  });
  const loaded = weatherMod.loadLastKnownGpsPosition();
  assert.ok(loaded);
  assert.equal(loaded.city, 'Benhar');
  assert.equal(loaded.accuracyMeters, 15);
  assert.equal(loaded.recordedAt, nowIso);

  // Ancien format sans accuracyMeters sur la clé v2 doit rester 100 % compatible
  localStorage.setItem(
    'assistant_memoire_last_gps_pos_v2',
    JSON.stringify({
      city: 'Djelfa',
      latitude: 34.6728,
      longitude: 3.263,
      recordedAt: nowIso,
    }),
  );
  const legacy = weatherMod.loadLastKnownGpsPosition();
  assert.ok(legacy);
  assert.equal(legacy.city, 'Djelfa');
  assert.equal(legacy.accuracyMeters, null);

  // Ancienne clé v1 contenant un faux Alger d'avant v2 doit être purgée
  store.clear();
  localStorage.setItem(
    'assistant_memoire_last_gps_pos_v1',
    JSON.stringify({
      city: 'Alger',
      latitude: 36.7538,
      longitude: 3.0588,
      recordedAt: nowIso,
    }),
  );
  assert.equal(weatherMod.loadLastKnownGpsPosition(), null);
  assert.equal(localStorage.getItem('assistant_memoire_last_gps_pos_v1'), null);

  const editModal = fs.readFileSync(path.join(rootDir, 'src/components/TaskEditModal.tsx'), 'utf8');
  assert.equal(editModal.includes("useState('Alger')"), false, 'TaskEditModal ne doit plus avoir de défaut Alger');
});

await runTest('5. Formatage compact de ancienneté de position (formatLocationAge)', () => {
  const base = Date.parse('2026-12-06T10:00:00.000Z');
  assert.equal(weatherMod.formatLocationAge(null, base), '');
  assert.equal(weatherMod.formatLocationAge('2026-12-06T09:59:40.000Z', base), "à l'instant");
  assert.equal(weatherMod.formatLocationAge('2026-12-06T09:45:00.000Z', base), 'il y a 15 min');
  assert.equal(weatherMod.formatLocationAge('2026-12-06T07:00:00.000Z', base), 'il y a 3 h');
  assert.equal(weatherMod.formatLocationAge('2026-12-04T10:00:00.000Z', base), 'il y a 2 j');
});

await runTest('6. Analyseur local (aiRouter) sans localisation ne force pas Alger', () => {
  const extracted = aiMod.analyzeLocally('Vérifier pompe demain à 8h', '');
  assert.equal(extracted.lieu_wilaya, '');
  assert.notEqual(extracted.lieu_wilaya, 'Alger');

  const withCity = aiMod.analyzeLocally('Acheter engrais à Benhar demain', '');
  assert.equal(withCity.lieu_wilaya, 'Djelfa');
  assert.equal(withCity.lieu_personnalise, 'Benhar');
});

await runTest('7. Déclaration GNSS et distinction des 4 sources de localisation dans l’UI', () => {
  const manifest = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.equal(manifest.includes('ACCESS_FINE_LOCATION'), true);
  assert.equal(manifest.includes('android.hardware.location.gps'), true);

  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/components/HomeScreen.tsx'), 'utf8');
  assert.equal(homeSrc.includes("'GPS'"), true);
  assert.equal(homeSrc.includes("'Dernière pos.'"), true);
  assert.equal(homeSrc.includes("'Manuel'"), true);
  assert.equal(homeSrc.includes("'Inconnue'"), true);
  assert.equal(homeSrc.includes('formatLocationAge'), true);
});

await runTest('8. Plugin GNSS natif LocationManager.GPS_PROVIDER autonome, borné et enregistré', () => {
  const gnssJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/assistant/memoire/NativeGnssPlugin.java'),
    'utf8',
  );
  assert.equal(gnssJava.includes('LocationManager.GPS_PROVIDER'), true);
  assert.equal(gnssJava.includes('removeUpdates'), true);
  assert.equal(gnssJava.includes('handleOnPause'), true);
  assert.equal(gnssJava.includes('cancelAcquisition'), true);
  assert.equal(gnssJava.includes('com.google.android.gms'), false, 'Aucune dépendance Google Play Services');

  const mainActivity = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/assistant/memoire/MainActivity.java'),
    'utf8',
  );
  assert.equal(mainActivity.includes('registerPlugin(NativeGnssPlugin.class)'), true);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nRésumé localisation : ${results.length - failed.length}/${results.length} réussis`);
if (failed.length > 0) {
  process.exit(1);
}
