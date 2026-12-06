import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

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

const datesMod = await loadTs('src/utils/dates.ts');

const results = [];
async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`FAIL  ${name}:`, err?.message || err);
  }
}

await runTest('1. Plugin natif Android SpeechRecognizer complet, enregistré et déclaré Android 11+', () => {
  const java = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/assistant/memoire/NativeSpeechPlugin.java'),
    'utf8',
  );
  assert.equal(java.includes('SpeechRecognizer.isRecognitionAvailable'), true);
  assert.equal(java.includes('RecognizerIntent.ACTION_RECOGNIZE_SPEECH'), true);
  assert.equal(java.includes('onResults'), true);
  assert.equal(java.includes('ERROR_NO_MATCH'), true);
  assert.equal(java.includes('ERROR_AUDIO'), true);
  assert.equal(java.includes('recognizer.destroy()'), true);

  const mainActivity = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/assistant/memoire/MainActivity.java'),
    'utf8',
  );
  assert.equal(mainActivity.includes('registerPlugin(NativeSpeechPlugin.class)'), true);

  const manifest = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.equal(manifest.includes('android.speech.RecognitionService'), true);
});

await runTest('2. voiceService évite les conflits micro sur Android et préserve PWA sur PC', () => {
  const voiceSrc = fs.readFileSync(path.join(rootDir, 'src/services/voiceService.ts'), 'utf8');
  assert.equal(voiceSrc.includes('NativeSpeech.startListening'), true);
  assert.equal(voiceSrc.includes('NativeSpeech.stopListening'), true);
  assert.equal(voiceSrc.includes('getSpeechRecognitionCtor'), true);
  assert.equal(voiceSrc.includes('EMPTY_TRANSCRIPT'), true);
});

await runTest('3. CreateModal : date modifiable, raccourcis, zéro 08:30 par défaut et format 24h', () => {
  const modal = fs.readFileSync(path.join(rootDir, 'src/components/CreateModal.tsx'), 'utf8');
  assert.equal(modal.includes("Aujourd'hui"), true);
  assert.equal(modal.includes('Demain'), true);
  assert.equal(modal.includes('Dans 7 jours'), true);
  assert.equal(modal.includes('08:30 par défaut'), false, 'Le libellé 08:30 par défaut doit être supprimé');
  assert.equal(modal.includes('TimeInput24h'), true);
  assert.equal(modal.includes('onStopVoiceAndSave(selectedDate)'), true);
  assert.equal(modal.includes('targetDateIso: selectedDate'), true);
});

await runTest('4. Format 24h strict (formatTime24h) et états temporels individuels (done/overdue/upcoming/untimed)', () => {
  assert.equal(datesMod.formatTime24h('7h5'), '07:05');
  assert.equal(datesMod.formatTime24h('13:00'), '13:00');
  assert.equal(datesMod.formatTime24h('00:30'), '00:30');
  assert.equal(datesMod.formatTime24h(''), '');
  assert.equal(datesMod.formatTime24h(undefined), '');

  const todayIso = '2026-12-06';
  const now1000 = new Date(2026, 11, 6, 10, 0, 0);
  const base = {
    jour_semaine: 'Dim',
    date: todayIso,
    lieu_wilaya: 'Djelfa',
    lieu_personnalise: 'Benhar',
    activite: 'Tache',
    montant_dzd: null,
  };

  assert.equal(
    datesMod.getTaskTemporalStatus({ ...base, id: '1', titre: 'A', heure: '08:25', statut: 'a_faire' }, todayIso, now1000),
    'overdue',
  );
  assert.equal(
    datesMod.getTaskTemporalStatus({ ...base, id: '2', titre: 'B', heure: '13:00', statut: 'a_faire' }, todayIso, now1000),
    'upcoming',
  );
  assert.equal(
    datesMod.getTaskTemporalStatus({ ...base, id: '3', titre: 'C', heure: undefined, statut: 'a_faire' }, todayIso, now1000),
    'untimed',
  );
  assert.equal(
    datesMod.getTaskTemporalStatus({ ...base, id: '4', titre: 'D', heure: '08:25', statut: 'fait' }, todayIso, now1000),
    'done',
  );
});

await runTest('5. HomeScreen actualise les états temporels sans boucle énergivore (visibilitychange)', () => {
  const home = fs.readFileSync(path.join(rootDir, 'src/components/HomeScreen.tsx'), 'utf8');
  assert.equal(home.includes('visibilitychange'), true);
  assert.equal(home.includes('getTaskTemporalStatus'), true);
  assert.equal(home.includes('formatTime24h'), true);
  assert.equal(home.includes('Sans horaire'), true);
  assert.equal(home.includes('À venir'), true);
  assert.equal(home.includes('Accomplie'), true);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nRésumé voix & agenda : ${results.length - failed.length}/${results.length} réussis`);
if (failed.length > 0) {
  process.exit(1);
}
