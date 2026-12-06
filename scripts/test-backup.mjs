import assert from 'node:assert/strict';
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

const built = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/services/backupService.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const mod = await import(
  'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')
);

async function createEncryptedEnvelopeForPayload(payloadObj, key) {
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(key), 'PBKDF2', false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, enc.encode(JSON.stringify(payloadObj)));

  return JSON.stringify({
    app: 'com.assistant.memoire',
    version: 1,
    subject: mod.BACKUP_EMAIL_SUBJECT,
    createdAt: '2026-12-06T08:00:00.000Z',
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    saltBase64: Buffer.from(salt).toString('base64'),
    ivBase64: Buffer.from(iv).toString('base64'),
    ciphertextBase64: Buffer.from(cipher).toString('base64'),
  });
}

function makeMemoryAdapter(initialTaches = [], initialRemarques = [], failFirstWrite = false) {
  let taches = [...initialTaches];
  let remarques = [...initialRemarques];
  let writes = 0;
  return {
    getState: () => ({ taches, remarques }),
    adapter: {
      getTaches: async () => [...taches],
      getRemarques: async () => [...remarques],
      replaceAllDataTransactional: async (nextTaches, nextRemarques) => {
        writes += 1;
        if (failFirstWrite && writes === 1) {
          // Simule une écriture interrompue à mi-chemin
          taches = [];
          throw new Error('INTERRUPTED_WRITE_SIMULATION');
        }
        taches = [...nextTaches];
        remarques = [...nextRemarques];
      },
    },
  };
}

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

const SAMPLE_KEY = 'AM-TEST-2026-SAFE-9999';

await runTest('1. Restauration transactionnelle réussie avec tâches et remarques', async () => {
  const backupJson = await createEncryptedEnvelopeForPayload(
    {
      exportedAt: '2026-12-06T08:15:00.000Z',
      taches: [
        {
          id: 't-1',
          titre: 'Contrôle irrigation',
          jour_semaine: 'Dim',
          date: '2026-12-06',
          heure: '09:00',
          lieu_wilaya: 'Djelfa',
          lieu_personnalise: 'Benhar',
          activite: 'Tache',
          statut: 'a_faire',
          montant_dzd: null,
        },
      ],
      remarques: [
        {
          id: 'r-1',
          texte: 'Vanne Nord réparée',
          cree_le: '2026-12-05T10:00:00.000Z',
          modifie_le: '2026-12-05T10:00:00.000Z',
        },
      ],
    },
    SAMPLE_KEY,
  );

  const mem = makeMemoryAdapter([], []);
  const res = await mod.restoreEncryptedBackupTransactional(backupJson, SAMPLE_KEY, mem.adapter);
  assert.equal(res.ok, true);
  assert.equal(res.restoredTaches, 1);
  assert.equal(res.restoredRemarques, 1);
  assert.equal(mem.getState().taches[0].titre, 'Contrôle irrigation');
  assert.equal(mem.getState().remarques[0].texte, 'Vanne Nord réparée');
});

await runTest('2. Mauvaise clé de récupération rejetée sans toucher aux données existantes', async () => {
  const backupJson = await createEncryptedEnvelopeForPayload(
    { exportedAt: '2026-12-06T08:15:00.000Z', taches: [], remarques: [] },
    SAMPLE_KEY,
  );
  const existing = [{ id: 'keep-1', titre: 'Donnée existante', jour_semaine: 'Dim', date: '2026-12-06', lieu_wilaya: 'Djelfa', lieu_personnalise: '', activite: 'Tache', statut: 'a_faire', montant_dzd: null }];
  const mem = makeMemoryAdapter(existing, []);

  const res = await mod.restoreEncryptedBackupTransactional(backupJson, 'AM-WRONG-KEY', mem.adapter);
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'DECRYPT_FAILED');
  assert.equal(mem.getState().taches.length, 1);
  assert.equal(mem.getState().taches[0].id, 'keep-1');
});

await runTest('3. Fichier JSON corrompu ou enveloppe altérée rejetés proprement', async () => {
  const mem = makeMemoryAdapter([], []);
  const r1 = await mod.restoreEncryptedBackupTransactional('{broken-json', SAMPLE_KEY, mem.adapter);
  assert.equal(r1.ok, false);
  assert.equal(r1.errorCode, 'INVALID_JSON');

  const validJson = await createEncryptedEnvelopeForPayload(
    { exportedAt: '2026-12-06T08:15:00.000Z', taches: [] },
    SAMPLE_KEY,
  );
  const parsed = JSON.parse(validJson);
  parsed.ciphertextBase64 = parsed.ciphertextBase64.slice(0, -4) + 'AAAA';
  const r2 = await mod.restoreEncryptedBackupTransactional(JSON.stringify(parsed), SAMPLE_KEY, mem.adapter);
  assert.equal(r2.ok, false);
  assert.equal(r2.errorCode, 'DECRYPT_FAILED');
});

await runTest('4. Restauration interrompue -> rollback automatique des données précédentes', async () => {
  const backupJson = await createEncryptedEnvelopeForPayload(
    {
      exportedAt: '2026-12-06T08:15:00.000Z',
      taches: [
        {
          id: 'new-1',
          titre: 'Nouvelle tâche',
          jour_semaine: 'Dim',
          date: '2026-12-06',
          lieu_wilaya: 'Djelfa',
          lieu_personnalise: '',
          activite: 'Tache',
          statut: 'a_faire',
          montant_dzd: null,
        },
      ],
      remarques: [],
    },
    SAMPLE_KEY,
  );

  const initialTaches = [
    {
      id: 'orig-1',
      titre: 'Tâche critique existante',
      jour_semaine: 'Dim',
      date: '2026-12-06',
      lieu_wilaya: 'Djelfa',
      lieu_personnalise: 'Benhar',
      activite: 'Tache',
      statut: 'a_faire',
      montant_dzd: null,
    },
  ];
  const mem = makeMemoryAdapter(initialTaches, [], true);

  const res = await mod.restoreEncryptedBackupTransactional(backupJson, SAMPLE_KEY, mem.adapter);
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'STORAGE_FAILED');
  assert.equal(res.rolledBack, true);
  assert.equal(mem.getState().taches.length, 1);
  assert.equal(mem.getState().taches[0].id, 'orig-1');
});

await runTest('5. Rétrocompatibilité ancienne sauvegarde V1.0 sans remarques ni frequence', async () => {
  const legacyBackup = await createEncryptedEnvelopeForPayload(
    {
      exportedAt: '2026-11-01T07:00:00.000Z',
      taches: [
        {
          id: 'legacy-1',
          titre: 'Ancienne tâche sans frequence',
          jour_semaine: 'Lun',
          date: '2026-11-02',
          lieu_wilaya: 'Djelfa',
          lieu_personnalise: 'Aïn Oussara',
          activite: 'Achat',
          statut: 'a_faire',
          montant_dzd: 2500,
        },
      ],
    },
    SAMPLE_KEY,
  );

  const mem = makeMemoryAdapter([], []);
  const res = await mod.restoreEncryptedBackupTransactional(legacyBackup, SAMPLE_KEY, mem.adapter);
  assert.equal(res.ok, true);
  assert.equal(res.restoredTaches, 1);
  assert.equal(res.restoredRemarques, 0);
  assert.equal(mem.getState().taches[0].frequence, 'ponctuel');
  assert.equal(mem.getState().taches[0].heure, undefined);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nRésumé sauvegarde/restauration : ${results.length - failed.length}/${results.length} réussis`);
if (failed.length > 0) {
  process.exit(1);
}
