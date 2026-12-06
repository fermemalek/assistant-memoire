import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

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

async function loadTs(relPath) {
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

const aiMod = await loadTs('src/services/aiRouter.ts');
const datesMod = await loadTs('src/utils/dates.ts');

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

await runTest('1. Tâche sans horaire conserve heure undefined (jamais 08:30 imposé)', () => {
  const res = aiMod.analyzeLocally('Acheter engrais à Benhar demain', 'Benhar');
  assert.equal(res.heure, undefined);
});

await runTest('2. Détection horaire français (13h, 13 heures, 08h25, 14:30, midi, minuit)', () => {
  assert.equal(aiMod.detectHeure('Rendez-vous huilerie à 13h'), '13:00');
  assert.equal(aiMod.detectHeure('Appeler fournisseur 13 heures'), '13:00');
  assert.equal(aiMod.detectHeure('Contrôle pompe 08h25'), '08:25');
  assert.equal(aiMod.detectHeure('Réunion 14:30'), '14:30');
  assert.equal(aiMod.detectHeure('Passer à midi'), '12:00');
  assert.equal(aiMod.detectHeure('Vérifier générateur à minuit'), '00:00');
});

await runTest('3. Détection horaire arabe & chiffres arabes orientaux & darja', () => {
  assert.equal(aiMod.detectHeure('موعد الساعة 13'), '13:00');
  assert.equal(aiMod.detectHeure('فكرني الساعة ١٣ و ٣٠'), '13:30');
  assert.equal(aiMod.detectHeure('على الـ 15 نعيطلو'), '15:00');
  assert.equal(aiMod.detectHeure('ghedwa 3la 7h30'), '07:30');
  assert.equal(aiMod.detectHeure('nchoufou m3a 16'), '16:00');
});

await runTest('4. Montants en DA ne sont pas confondus avec une heure', () => {
  assert.equal(aiMod.detectHeure('Acheter filtre à 4500 DA'), undefined);
  assert.equal(aiMod.detectHeure('Payer 18500 DA à Aïn Oussara'), undefined);
});

await runTest('5. À 08h29, un rappel de 08h25 passe en En retard et non en Prochain rappel', () => {
  const todayIso = '2026-12-06';
  const now0829 = new Date(2026, 11, 6, 8, 29, 0);
  const tasks = [
    {
      id: 't-late',
      titre: 'Rappel 08h25',
      jour_semaine: 'Dim',
      date: todayIso,
      heure: '08:25',
      lieu_wilaya: 'Djelfa',
      lieu_personnalise: 'Bouira Lahdab',
      activite: 'Rendez-vous',
      statut: 'a_faire',
      montant_dzd: null,
    },
    {
      id: 't-next',
      titre: 'Rappel 13h00',
      jour_semaine: 'Dim',
      date: todayIso,
      heure: '13:00',
      lieu_wilaya: 'Djelfa',
      lieu_personnalise: 'Benhar',
      activite: 'Tache',
      statut: 'a_faire',
      montant_dzd: null,
    },
  ];

  const { overdueTasks, nextTask } = datesMod.partitionTodayTasks(tasks, todayIso, now0829);
  assert.equal(overdueTasks.length, 1);
  assert.equal(overdueTasks[0].id, 't-late');
  assert.ok(nextTask);
  assert.equal(nextTask.id, 't-next');
});

const failed = results.filter((r) => !r.ok);
console.log(`\nRésumé horaires & retards : ${results.length - failed.length}/${results.length} réussis`);
if (failed.length > 0) {
  process.exit(1);
}
