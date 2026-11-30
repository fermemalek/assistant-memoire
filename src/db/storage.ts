import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import { CREATE_TABLES_SQL, DB_NAME } from './schema';
import { LIEUX_ALGERIE } from '../data/wilayas';
import { SEED_TACHES } from '../data/seedTasks';
import {
  JOURS_SEMAINE,
  type FileAudio,
  type JourSemaine,
  type Lieu,
  type StatutTache,
  type StorageEngine,
  type Tache,
} from '../types/models';

const IDB_NAME = 'assistant_memoire_idb';
const IDB_VERSION = 1;
const LS_PREFIX = 'assistant_memoire_v1_';
const BACKUP_META_KEY = 'assistant_memoire_last_backup';

type StoreName = 'taches' | 'lieux' | 'file_audio';

function getNextJour(jour: JourSemaine): JourSemaine {
  const idx = JOURS_SEMAINE.indexOf(jour);
  return JOURS_SEMAINE[(idx + 1) % JOURS_SEMAINE.length];
}

function getTomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

class OfflineDatabaseService {
  private engine: StorageEngine = 'indexeddb';
  private sqliteConnection: SQLiteConnection | null = null;
  private sqliteDb: SQLiteDBConnection | null = null;
  private idb: IDBDatabase | null = null;
  private initialized = false;

  async init(): Promise<StorageEngine> {
    if (this.initialized) return this.engine;

    if (Capacitor.isNativePlatform()) {
      try {
        await this.initSQLite();
        this.engine = 'sqlite';
        this.initialized = true;
        return this.engine;
      } catch (err) {
        console.warn('[DB] SQLite natif indisponible, repli vers IndexedDB:', err);
      }
    }

    try {
      await this.initIndexedDB();
      this.engine = 'indexeddb';
    } catch (err) {
      console.warn('[DB] IndexedDB indisponible, repli vers localStorage:', err);
      this.initLocalStorage();
      this.engine = 'localstorage';
    }

    this.initialized = true;
    this.markBackupDone();
    return this.engine;
  }

  getStorageEngine(): StorageEngine {
    return this.engine;
  }

  // -------------------- SQLITE (ANDROID / IOS) --------------------

  private async initSQLite(): Promise<void> {
    this.sqliteConnection = new SQLiteConnection(CapacitorSQLite);
    const ret = await this.sqliteConnection.checkConnectionsConsistency();
    const isConn = (await this.sqliteConnection.isConnection(DB_NAME, false)).result;

    if (ret.result && isConn) {
      this.sqliteDb = await this.sqliteConnection.retrieveConnection(DB_NAME, false);
    } else {
      this.sqliteDb = await this.sqliteConnection.createConnection(
        DB_NAME,
        false,
        'no-encryption',
        1,
        false,
      );
    }

    await this.sqliteDb.open();
    await this.sqliteDb.execute(CREATE_TABLES_SQL);

    // Seed lieux (58 wilayas + localités clés) si vide
    const lieuxCountRes = await this.sqliteDb.query('SELECT COUNT(*) as total FROM lieux;');
    const lieuxCount = Number(lieuxCountRes.values?.[0]?.total ?? 0);
    if (lieuxCount === 0) {
      for (const lieu of LIEUX_ALGERIE) {
        await this.sqliteDb.run(
          `INSERT OR IGNORE INTO lieux (id, code_wilaya, nom, type, wilaya_parent, latitude, longitude)
           VALUES (?, ?, ?, ?, ?, ?, ?);`,
          [
            lieu.id,
            lieu.code_wilaya,
            lieu.nom,
            lieu.type,
            lieu.wilaya_parent ?? null,
            lieu.latitude,
            lieu.longitude,
          ],
        );
      }
    }

    // Seed taches initiales si vide
    const tachesCountRes = await this.sqliteDb.query('SELECT COUNT(*) as total FROM taches;');
    const tachesCount = Number(tachesCountRes.values?.[0]?.total ?? 0);
    if (tachesCount === 0) {
      for (const t of SEED_TACHES) {
        await this.sqliteDb.run(
          `INSERT OR IGNORE INTO taches
           (id, titre, jour_semaine, date, heure, lieu_wilaya, lieu_personnalise, activite, statut, montant_dzd)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            t.id,
            t.titre,
            t.jour_semaine,
            t.date,
            t.heure ?? null,
            t.lieu_wilaya,
            t.lieu_personnalise,
            t.activite,
            t.statut,
            t.montant_dzd ?? null,
          ],
        );
      }
    }
  }

  // -------------------- INDEXEDDB (PC / WEB) --------------------

  private initIndexedDB(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB non supporté'));
        return;
      }

      const request = indexedDB.open(IDB_NAME, IDB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('taches')) {
          db.createObjectStore('taches', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('lieux')) {
          db.createObjectStore('lieux', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('file_audio')) {
          db.createObjectStore('file_audio', { keyPath: 'id' });
        }
      };

      request.onsuccess = async () => {
        this.idb = request.result;
        try {
          const existingLieux = await this.idbGetAll<Lieu>('lieux');
          if (existingLieux.length === 0) {
            await this.idbBulkPut('lieux', LIEUX_ALGERIE);
          }
          const existingTaches = await this.idbGetAll<Tache>('taches');
          if (existingTaches.length === 0) {
            await this.idbBulkPut('taches', SEED_TACHES);
          }
          resolve();
        } catch (err) {
          reject(err);
        }
      };

      request.onerror = () => reject(request.error);
    });
  }

  private idbGetAll<T>(storeName: StoreName): Promise<T[]> {
    return new Promise((resolve, reject) => {
      if (!this.idb) return reject(new Error('IndexedDB non initialisée'));
      const tx = this.idb.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result as T[]);
      req.onerror = () => reject(req.error);
    });
  }

  private idbPut<T>(storeName: StoreName, item: T): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.idb) return reject(new Error('IndexedDB non initialisée'));
      const tx = this.idb.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private idbBulkPut<T>(storeName: StoreName, items: T[]): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.idb) return reject(new Error('IndexedDB non initialisée'));
      const tx = this.idb.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // -------------------- LOCALSTORAGE (SECOURS) --------------------

  private initLocalStorage(): void {
    if (!localStorage.getItem(`${LS_PREFIX}lieux`)) {
      localStorage.setItem(`${LS_PREFIX}lieux`, JSON.stringify(LIEUX_ALGERIE));
    }
    if (!localStorage.getItem(`${LS_PREFIX}taches`)) {
      localStorage.setItem(`${LS_PREFIX}taches`, JSON.stringify(SEED_TACHES));
    }
    if (!localStorage.getItem(`${LS_PREFIX}file_audio`)) {
      localStorage.setItem(`${LS_PREFIX}file_audio`, JSON.stringify([]));
    }
  }

  private lsGetAll<T>(storeName: StoreName): T[] {
    const raw = localStorage.getItem(`${LS_PREFIX}${storeName}`);
    if (!raw) return [];
    try {
      return JSON.parse(raw) as T[];
    } catch {
      return [];
    }
  }

  private lsSetAll<T>(storeName: StoreName, items: T[]): void {
    localStorage.setItem(`${LS_PREFIX}${storeName}`, JSON.stringify(items));
  }

  // -------------------- API PUBLIQUE CRUD --------------------

  async getTaches(): Promise<Tache[]> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      const res = await this.sqliteDb.query('SELECT * FROM taches;');
      return (res.values ?? []) as Tache[];
    }
    if (this.engine === 'indexeddb') {
      return this.idbGetAll<Tache>('taches');
    }
    return this.lsGetAll<Tache>('taches');
  }

  async addTache(tache: Tache): Promise<void> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run(
        `INSERT INTO taches
         (id, titre, jour_semaine, date, heure, lieu_wilaya, lieu_personnalise, activite, statut, montant_dzd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          tache.id,
          tache.titre,
          tache.jour_semaine,
          tache.date,
          tache.heure ?? null,
          tache.lieu_wilaya,
          tache.lieu_personnalise,
          tache.activite,
          tache.statut,
          tache.montant_dzd ?? null,
        ],
      );
    } else if (this.engine === 'indexeddb') {
      await this.idbPut<Tache>('taches', tache);
    } else {
      const all = this.lsGetAll<Tache>('taches');
      all.push(tache);
      this.lsSetAll('taches', all);
    }
    this.markBackupDone();
  }

  async updateTacheStatut(id: string, statut: StatutTache): Promise<void> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run('UPDATE taches SET statut = ? WHERE id = ?;', [statut, id]);
    } else if (this.engine === 'indexeddb') {
      const all = await this.idbGetAll<Tache>('taches');
      const found = all.find((t) => t.id === id);
      if (found) {
        await this.idbPut<Tache>('taches', { ...found, statut });
      }
    } else {
      const all = this.lsGetAll<Tache>('taches').map((t) =>
        t.id === id ? { ...t, statut } : t,
      );
      this.lsSetAll('taches', all);
    }
    this.markBackupDone();
  }

  async reporterTachesVersDemain(ids: string[]): Promise<Tache[]> {
    await this.init();
    const tomorrow = getTomorrowIso();
    const all = await this.getTaches();
    const updated: Tache[] = [];

    for (const t of all) {
      if (ids.includes(t.id)) {
        const nextTask: Tache = {
          ...t,
          jour_semaine: getNextJour(t.jour_semaine),
          date: tomorrow,
          statut: 'reporte',
        };
        updated.push(nextTask);

        if (this.engine === 'sqlite' && this.sqliteDb) {
          await this.sqliteDb.run(
            'UPDATE taches SET jour_semaine = ?, date = ?, statut = ? WHERE id = ?;',
            [nextTask.jour_semaine, nextTask.date, nextTask.statut, nextTask.id],
          );
        } else if (this.engine === 'indexeddb') {
          await this.idbPut<Tache>('taches', nextTask);
        }
      } else {
        updated.push(t);
      }
    }

    if (this.engine === 'localstorage') {
      this.lsSetAll('taches', updated);
    }

    this.markBackupDone();
    return updated;
  }

  async deleteTaches(ids: string[]): Promise<Tache[]> {
    await this.init();
    const idSet = new Set(ids);

    if (this.engine === 'sqlite' && this.sqliteDb) {
      for (const id of ids) {
        await this.sqliteDb.run('DELETE FROM taches WHERE id = ?;', [id]);
      }
      this.markBackupDone();
      return this.getTaches();
    }

    if (this.engine === 'indexeddb' && this.idb) {
      await new Promise<void>((resolve, reject) => {
        const tx = this.idb!.transaction('taches', 'readwrite');
        const store = tx.objectStore('taches');
        for (const id of ids) {
          store.delete(id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      this.markBackupDone();
      return this.idbGetAll<Tache>('taches');
    }

    const remaining = this.lsGetAll<Tache>('taches').filter((t) => !idSet.has(t.id));
    this.lsSetAll('taches', remaining);
    this.markBackupDone();
    return remaining;
  }

  async getLieux(): Promise<Lieu[]> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      const res = await this.sqliteDb.query(
        'SELECT * FROM lieux ORDER BY code_wilaya ASC, type DESC, nom ASC;',
      );
      return (res.values ?? []) as Lieu[];
    }
    const lieux =
      this.engine === 'indexeddb'
        ? await this.idbGetAll<Lieu>('lieux')
        : this.lsGetAll<Lieu>('lieux');

    return lieux.sort((a, b) => a.code_wilaya.localeCompare(b.code_wilaya));
  }

  async getFileAudio(): Promise<FileAudio[]> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      const res = await this.sqliteDb.query(
        'SELECT * FROM file_audio ORDER BY cree_le DESC;',
      );
      return (res.values ?? []) as FileAudio[];
    }
    if (this.engine === 'indexeddb') {
      return this.idbGetAll<FileAudio>('file_audio');
    }
    return this.lsGetAll<FileAudio>('file_audio');
  }

  async addFileAudio(entry: FileAudio): Promise<void> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run(
        `INSERT INTO file_audio (id, tache_id, chemin_fichier, donnees_base64, mime_type, transcription, duree_ms, statut, cree_le)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          entry.id,
          entry.tache_id ?? null,
          entry.chemin_fichier,
          entry.donnees_base64 ?? null,
          entry.mime_type ?? null,
          entry.transcription ?? null,
          entry.duree_ms,
          entry.statut,
          entry.cree_le,
        ],
      );
    } else if (this.engine === 'indexeddb') {
      await this.idbPut<FileAudio>('file_audio', entry);
    } else {
      const all = this.lsGetAll<FileAudio>('file_audio');
      all.unshift(entry);
      this.lsSetAll('file_audio', all);
    }
    this.markBackupDone();
  }

  async updateFileAudioStatut(
    id: string,
    statut: FileAudio['statut'],
    tacheId?: string | null,
  ): Promise<void> {
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run(
        'UPDATE file_audio SET statut = ?, tache_id = COALESCE(?, tache_id) WHERE id = ?;',
        [statut, tacheId ?? null, id],
      );
    } else if (this.engine === 'indexeddb') {
      const all = await this.idbGetAll<FileAudio>('file_audio');
      const found = all.find((a) => a.id === id);
      if (found) {
        await this.idbPut<FileAudio>('file_audio', {
          ...found,
          statut,
          tache_id: tacheId ?? found.tache_id ?? null,
        });
      }
    } else {
      const all = this.lsGetAll<FileAudio>('file_audio').map((a) =>
        a.id === id ? { ...a, statut, tache_id: tacheId ?? a.tache_id ?? null } : a,
      );
      this.lsSetAll('file_audio', all);
    }
    this.markBackupDone();
  }

  markBackupDone(): void {
    try {
      localStorage.setItem(BACKUP_META_KEY, new Date().toISOString());
    } catch {
      // Ignore storage quota errors
    }
  }

  getLastBackupDate(): string {
    try {
      return localStorage.getItem(BACKUP_META_KEY) ?? new Date().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
}

export const dbService = new OfflineDatabaseService();
