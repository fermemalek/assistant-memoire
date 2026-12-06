import assert from 'node:assert/strict';
import fs from 'node:fs';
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

const built = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/services/notificationService.ts')],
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
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`FAIL  ${name}:`, err?.message || err);
  }
}

await runTest('1. Tâches sans horaire ne reçoivent pas 08:30 individuel mais 1 seul rappel matinal groupé optionnel', () => {
  const todayIso = '2026-12-06';
  const nowMs = new Date(2026, 11, 6, 7, 0, 0).getTime();
  const tasks = [
    { id: 't1', titre: 'Tâche A sans heure', jour_semaine: 'Dim', date: todayIso, lieu_wilaya: 'Djelfa', lieu_personnalise: '', activite: 'Tache', statut: 'a_faire', montant_dzd: null },
    { id: 't2', titre: 'Tâche B sans heure', jour_semaine: 'Dim', date: todayIso, lieu_wilaya: 'Djelfa', lieu_personnalise: '', activite: 'Achat', statut: 'a_faire', montant_dzd: null },
    { id: 't3', titre: 'RDV 13h', jour_semaine: 'Dim', date: todayIso, heure: '13:00', lieu_wilaya: 'Djelfa', lieu_personnalise: '', activite: 'Rendez-vous', statut: 'a_faire', montant_dzd: null },
  ];

  const withDigest = mod.buildAlarmCandidates(tasks, todayIso, nowMs, { enabled: true, time: '08:30' });
  assert.equal(withDigest.length, 2);
  assert.equal(withDigest[0].isDigest, true);
  assert.equal(withDigest[1].taskId, 't3');

  const withoutDigest = mod.buildAlarmCandidates(tasks, todayIso, nowMs, { enabled: false, time: '08:30' });
  assert.equal(withoutDigest.length, 1);
  assert.equal(withoutDigest[0].taskId, 't3');
});

await runTest('2. Réconciliation des alarmes manquées journalise sans marquer la tâche accomplie', () => {
  const todayIso = '2026-12-06';
  const now0900 = new Date(2026, 11, 6, 9, 0, 0);
  const task = {
    id: 't-missed',
    titre: 'Contrôle vanne',
    jour_semaine: 'Dim',
    date: todayIso,
    heure: '08:25',
    lieu_wilaya: 'Djelfa',
    lieu_personnalise: 'Benhar',
    activite: 'Tache',
    statut: 'a_faire',
    montant_dzd: null,
  };

  const missed = mod.reconcileMissedAlarms([task], now0900);
  assert.equal(missed.length, 1);
  assert.equal(task.statut, 'a_faire', 'Une alarme manquée ne doit jamais marquer la tâche accomplie');

  const log = mod.loadAlarmEventLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].status, 'missed');
  assert.equal(log[0].taskId, 't-missed');
});

await runTest('3. Canal privé versionné v2, migration v1 et préservation des alarmes natives', () => {
  assert.equal(mod.ALARM_CHANNEL_ID, 'assistant-memoire-alarms-v2');

  const receiverJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/assistant/memoire/AlarmClockReceiver.java'),
    'utf8',
  );
  assert.equal(receiverJava.includes('assistant-memoire-alarms-v2'), true);
  assert.equal(receiverJava.includes('VISIBILITY_PRIVATE'), true);
  assert.equal(receiverJava.includes('setPublicVersion'), true);

  const pluginJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/assistant/memoire/AlarmClockPlugin.java'),
    'utf8',
  );
  assert.equal(pluginJava.includes('RESULT_EXACT'), true);
  assert.equal(pluginJava.includes('RESULT_APPROXIMATE'), true);
  assert.equal(pluginJava.includes('cancelRemovedAlarms'), true);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nRésumé alarmes : ${results.length - failed.length}/${results.length} réussis`);
if (failed.length > 0) {
  process.exit(1);
}
