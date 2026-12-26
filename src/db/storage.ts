import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import { CREATE_TABLES_SQL, DB_NAME } from './schema';
import { SNAPSHOT_SQL, RECOVERY_SIDECARS_SQL, nativeSnapshot, type Source, type Stage } from '../services/fmBackup/am-native-backup.mjs';
import { lockProfileRoute, isRecoveryPreview, assertProfileWritable, installReadOnlySidecars, profileStorage } from '../services/profileRouter.TEST';
import { canonical } from '../services/fmBackup/am-validation.mjs';
import { forgetTaskGeoTarget, invalidateChangedTaskGeoTarget } from '../services/taskGeoTarget';
import { LIEUX_ALGERIE } from '../data/wilayas';
import { buildSeedTaches } from '../data/seedTasks';
import { addDaysIso, getEndOfMonthIso, getJourSemaineFromIso, toIsoDate } from '../utils/dates';
import type {
  FileAudio,
  Lieu,
  Remarque,
  StatutTache,
  StorageEngine,
  Tache,
} from '../types/models';

const IDB_NAME = 'assistant_memoire_idb';
const IDB_VERSION = 2;
const LS_PREFIX = 'assistant_memoire_v1_';
const BACKUP_META_KEY = 'assistant_memoire_last_backup';
const SEEDED_FLAG_KEY = 'assistant_memoire_initial_seed_done_v1';

function hasAlreadySeededOnce(): boolean {
  try {
    return localStorage.getItem(SEEDED_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

function markSeededOnce(): void {
  try {
    localStorage.setItem(SEEDED_FLAG_KEY, 'true');
  } catch {
    // Ignore
  }
}

type StoreName = 'taches' | 'lieux' | 'file_audio' | 'remarques';

function deserializeTacheRow(row: Record<string, unknown>): Tache {
  let validations: string[] = [];
  if (Array.isArray(row.validations_dates)) {
    validations = row.validations_dates as string[];
  } else if (typeof row.validations_dates === 'string' && row.validations_dates.trim()) {
    try {
      const parsed = JSON.parse(row.validations_dates);
      if (Array.isArray(parsed)) validations = parsed as string[];
    } catch {
      validations = [];
    }
  }

  const isDaily = row.frequence === 'quotidien';
  const startDate = typeof row.date_debut === 'string' && row.date_debut ? row.date_debut : String(row.date);
  const endDate =
    typeof row.date_fin === 'string' && row.date_fin
      ? row.date_fin
      : isDaily
        ? getEndOfMonthIso(startDate)
        : undefined;

  return {
    id: String(row.id),
    titre: String(row.titre),
    jour_semaine: row.jour_semaine as Tache['jour_semaine'],
    date: String(row.date),
    heure: typeof row.heure === 'string' ? row.heure : undefined,
    lieu_wilaya: String(row.lieu_wilaya ?? 'Alger'),
    lieu_personnalise: String(row.lieu_personnalise ?? ''),
    activite: row.activite as Tache['activite'],
    statut: row.statut as Tache['statut'],
    montant_dzd:
      typeof row.montant_dzd === 'number' && Number.isFinite(row.montant_dzd)
        ? row.montant_dzd
        : null,
    frequence: isDaily ? 'quotidien' : 'ponctuel',
    date_debut: startDate,
    date_fin: endDate,
    validations_dates: validations,
  };
}

class OfflineDatabaseService {
  private engine: StorageEngine = 'indexeddb';
  private sqliteConnection: SQLiteConnection | null = null;
  private sqliteDb: SQLiteDBConnection | null = null;
  private idb: IDBDatabase | null = null;
  private initialized = false;
  private initInFlight: Promise<StorageEngine> | null = null;
  private nativeInitError: string | null = null;

  // Shared startup: network watcher, App and concurrent readers must never create
  // separate SQLiteConnection managers or close a connection that another startup uses.
  init(): Promise<StorageEngine> {
    if (this.initialized) return Promise.resolve(this.engine);
    if (this.initInFlight) return this.initInFlight;
    const flight = Promise.resolve().then(() => this.initializeOnce());
    this.initInFlight = flight;
    const clear = () => { if (this.initInFlight === flight) this.initInFlight = null; };
    void flight.then(clear, clear);
    return flight;
  }

  private async initializeOnce(): Promise<StorageEngine> {
    this.nativeInitError = null;
    lockProfileRoute();
    if(isRecoveryPreview()&&!Capacitor.isNativePlatform())throw Error('SQLite natif requis en récupération');
    if (Capacitor.isNativePlatform()) {
      try {
        await this.initSQLite();
        this.engine = 'sqlite';
        this.initialized = true;
        return this.engine;
      } catch (err) {
        this.nativeInitError = err instanceof Error ? err.message : String(err);
        if(isRecoveryPreview())throw Error('Profil de récupération refusé; aucun repli: '+this.nativeInitError);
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

  getNativeInitDiagnostic(): string | null { return this.nativeInitError; }

  getStorageEngine(): StorageEngine {
    return this.engine;
  }

  // TEST AM SQLite only; invoked through the sandbox-qualified native document bridge.
  nativeBackupSource(): Source {
    const conn = this.sqliteDb;
    if (!conn || this.engine !== 'sqlite' || !this.initialized) throw Error('SQLite natif requis.');
    return {engine:'sqlite',storage:profileStorage(),query:async(sql)=>{
      if (sql!==SNAPSHOT_SQL && !/^PRAGMA table_info\((taches|lieux|remarques|file_audio)\)$/.test(sql)) throw Error('Lecture non autorisée.');
      return conn.query(sql);
    }};
  }

  async createNativeRecoveryStage(name: string, retainForPreview=false): Promise<Stage> {
    assertProfileWritable();
    const manager=this.sqliteConnection;
    if (!manager || this.engine!=='sqlite' || !/^fm_am_recovery_[0-9a-f]{32}$/.test(name) || name===DB_NAME) throw Error('Destination non valide.');
    if ((await manager.isDatabase(name)).result || (await manager.isConnection(name,false)).result) throw Error('Destination préexistante.');
    let conn=await manager.createConnection(name,false,'no-encryption',1,false);
    try { await conn.open(); } catch(e) {
      try { await manager.closeConnection(name,false); } catch { /* not verified */ }
      throw e;
    }
    return {
      name,
      query:sql=>conn.query(sql),
      begin:()=>conn.beginTransaction(),
      initialize:()=>conn.execute(CREATE_TABLES_SQL+RECOVERY_SIDECARS_SQL,false),
      run:(sql,values)=>conn.run(sql,values,false),
      commit:()=>conn.commitTransaction(),
      rollback:()=>conn.rollbackTransaction(),
      reopen:async()=>{
        await manager.closeConnection(name,false);
        conn=await manager.createConnection(name,false,'no-encryption',1,false);
        await conn.open();
      },
      finish:async(ok)=>{
        if(ok&&retainForPreview){
          await manager.closeConnection(name,false);
          if(!(await manager.isDatabase(name)).result)throw Error('Copie de récupération non retrouvée.');
          return;
        }
        // TEST only: erase the independent database after readback, not the active DB.
        // Never report success until removal of this generated name is confirmed.
        try { await conn.delete(); } finally {
          if ((await manager.isConnection(name,false)).result) await manager.closeConnection(name,false);
        }
        if ((await manager.isDatabase(name)).result) throw Error('Nettoyage de la copie de récupération non confirmé.');
      }
    };
  }

  // -------------------- SQLITE (ANDROID / IOS) --------------------

  private async runSafeMigration(sql: string): Promise<void> {
    if (!this.sqliteDb) return;
    try {
      await this.sqliteDb.execute(sql);
    } catch {
      // Colonne déjà existante
    }
  }

  private async initSQLite(): Promise<void> {
    this.sqliteConnection = new SQLiteConnection(CapacitorSQLite);
    const selected=lockProfileRoute();
    if(selected.kind==='recovery'){
      // Strictly existing read-only connection. No seed, schema ALTER/CREATE or IDB fallback.
      if(!(await this.sqliteConnection.isDatabase(selected.name)).result)throw Error('Base staging absente');
      const ret=await this.sqliteConnection.checkConnectionsConsistency();
      const exists=(await this.sqliteConnection.isConnection(selected.name,true)).result;
      this.sqliteDb=ret.result&&exists?await this.sqliteConnection.retrieveConnection(selected.name,true):await this.sqliteConnection.createConnection(selected.name,false,'no-encryption',1,true);
      await this.sqliteDb.open();
      const side=await this.sqliteDb.query('SELECT key,value FROM fm_am_recovery_sidecars');
      installReadOnlySidecars(side.values);
      const data=await nativeSnapshot({engine:'sqlite',query:q=>this.sqliteDb!.query(q),storage:profileStorage()});
      const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(data)))),b=>b.toString(16).padStart(2,'0')).join('');
      if(sha!==selected.request.logicalSha256)throw Error('Empreinte staging différente');
      return;
    }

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

    // Migrations douces V1.0 -> V1.2
    await this.runSafeMigration("ALTER TABLE taches ADD COLUMN frequence TEXT NOT NULL DEFAULT 'ponctuel';");
    await this.runSafeMigration('ALTER TABLE taches ADD COLUMN date_debut TEXT;');
    await this.runSafeMigration('ALTER TABLE taches ADD COLUMN date_fin TEXT;');
    await this.runSafeMigration("ALTER TABLE taches ADD COLUMN validations_dates TEXT DEFAULT '[]';");
    await this.runSafeMigration('ALTER TABLE file_audio ADD COLUMN mime_type TEXT;');
    await this.runSafeMigration('ALTER TABLE file_audio ADD COLUMN transcription TEXT;');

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

    const tachesCountRes = await this.sqliteDb.query('SELECT COUNT(*) as total FROM taches;');
    const tachesCount = Number(tachesCountRes.values?.[0]?.total ?? 0);
    if (tachesCount === 0 && !hasAlreadySeededOnce()) {
      for (const t of buildSeedTaches()) {
        await this.sqliteDb.run(
          `INSERT OR IGNORE INTO taches
           (id, titre, jour_semaine, date, heure, lieu_wilaya, lieu_personnalise, activite, statut, montant_dzd, frequence, date_debut, validations_dates)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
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
            t.frequence ?? 'ponctuel',
            t.date_debut ?? t.date,
            JSON.stringify(t.validations_dates ?? []),
          ],
        );
      }
      markSeededOnce();
    } else if (tachesCount > 0) {
      markSeededOnce();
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
        if (!db.objectStoreNames.contains('remarques')) {
          db.createObjectStore('remarques', { keyPath: 'id' });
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
          if (existingTaches.length === 0 && !hasAlreadySeededOnce()) {
            await this.idbBulkPut('taches', buildSeedTaches());
            markSeededOnce();
          } else if (existingTaches.length > 0) {
            markSeededOnce();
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

  private idbDelete(storeName: StoreName, id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.idb) return reject(new Error('IndexedDB non initialisée'));
      const tx = this.idb.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(id);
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
      localStorage.setItem(`${LS_PREFIX}taches`, JSON.stringify(buildSeedTaches()));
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
      return (res.values ?? []).map((row) =>
        deserializeTacheRow(row as Record<string, unknown>),
      );
    }
    if (this.engine === 'indexeddb') {
      const items = await this.idbGetAll<Record<string, unknown>>('taches');
      return items.map(deserializeTacheRow);
    }
    return this.lsGetAll<Record<string, unknown>>('taches').map(deserializeTacheRow);
  }

  async addTache(tache: Tache): Promise<void> {
    assertProfileWritable();
    await this.init();
    const isDaily = tache.frequence === 'quotidien';
    const startDate = tache.date_debut ?? tache.date;
    const normalized: Tache = {
      ...tache,
      frequence: isDaily ? 'quotidien' : 'ponctuel',
      date_debut: startDate,
      date_fin: isDaily ? tache.date_fin || getEndOfMonthIso(startDate) : undefined,
      validations_dates: tache.validations_dates ?? [],
    };

    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run(
        `INSERT INTO taches
         (id, titre, jour_semaine, date, heure, lieu_wilaya, lieu_personnalise, activite, statut, montant_dzd, frequence, date_debut, date_fin, validations_dates)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          normalized.id,
          normalized.titre,
          normalized.jour_semaine,
          normalized.date,
          normalized.heure ?? null,
          normalized.lieu_wilaya,
          normalized.lieu_personnalise,
          normalized.activite,
          normalized.statut,
          normalized.montant_dzd ?? null,
          normalized.frequence ?? 'ponctuel',
          normalized.date_debut ?? normalized.date,
          normalized.date_fin ?? null,
          JSON.stringify(normalized.validations_dates ?? []),
        ],
      );
    } else if (this.engine === 'indexeddb') {
      await this.idbPut<Tache>('taches', normalized);
    } else {
      const all = this.lsGetAll<Tache>('taches');
      all.push(normalized);
      this.lsSetAll('taches', all);
    }
    this.markBackupDone();
  }

  async updateTache(tache: Tache): Promise<void> {
    assertProfileWritable();
    await this.init();
    const isDaily = tache.frequence === 'quotidien';
    const startDate = tache.date_debut ?? tache.date;
    const normalized: Tache = {
      ...tache,
      jour_semaine: getJourSemaineFromIso(tache.date),
      frequence: isDaily ? 'quotidien' : 'ponctuel',
      date_debut: startDate,
      date_fin: isDaily ? tache.date_fin || getEndOfMonthIso(startDate) : undefined,
      validations_dates: tache.validations_dates ?? [],
    };

    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run(
        `UPDATE taches
         SET titre = ?, jour_semaine = ?, date = ?, heure = ?, lieu_wilaya = ?, lieu_personnalise = ?,
             activite = ?, statut = ?, montant_dzd = ?, frequence = ?, date_debut = ?, date_fin = ?, validations_dates = ?
         WHERE id = ?;`,
        [
          normalized.titre,
          normalized.jour_semaine,
          normalized.date,
          normalized.heure ?? null,
          normalized.lieu_wilaya,
          normalized.lieu_personnalise,
          normalized.activite,
          normalized.statut,
          normalized.montant_dzd ?? null,
          normalized.frequence,
          normalized.date_debut,
          normalized.date_fin ?? null,
          JSON.stringify(normalized.validations_dates),
          normalized.id,
        ],
      );
    } else if (this.engine === 'indexeddb') {
      await this.idbPut<Tache>('taches', normalized);
    } else {
      const all = this.lsGetAll<Tache>('taches').map((t) =>
        t.id === normalized.id ? normalized : t,
      );
      this.lsSetAll('taches', all);
    }
    invalidateChangedTaskGeoTarget(normalized);
    this.markBackupDone();
  }

  async updateTacheStatut(id: string, statut: StatutTache): Promise<void> {
    assertProfileWritable();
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

  /**
   * Coche / décoche une tâche ou une routine quotidienne pour une date précise (sans effacer les jours suivants).
   */
  async toggleTacheDoneForDate(id: string, isoDate: string): Promise<Tache[]> {
    assertProfileWritable();
    const all = await this.getTaches();
    const target = all.find((t) => t.id === id);
    if (!target) return all;

    if (target.frequence === 'quotidien') {
      const currentDates = new Set(target.validations_dates ?? []);
      if (currentDates.has(isoDate)) {
        currentDates.delete(isoDate);
      } else {
        currentDates.add(isoDate);
      }
      const updatedTask: Tache = {
        ...target,
        validations_dates: Array.from(currentDates),
      };
      await this.updateTache(updatedTask);
      return all.map((t) => (t.id === id ? updatedTask : t));
    }

    const nextStatut: StatutTache = target.statut === 'fait' ? 'a_faire' : 'fait';
    await this.updateTacheStatut(id, nextStatut);
    return all.map((t) => (t.id === id ? { ...t, statut: nextStatut } : t));
  }

  async reporterTachesVersDemain(ids: string[]): Promise<Tache[]> {
    assertProfileWritable();
    await this.init();
    const tomorrow = addDaysIso(toIsoDate(new Date()), 1);
    const tomorrowJour = getJourSemaineFromIso(tomorrow);
    const all = await this.getTaches();
    const updated: Tache[] = [];

    for (const t of all) {
      if (ids.includes(t.id) && t.frequence !== 'quotidien') {
        const nextTask: Tache = {
          ...t,
          jour_semaine: tomorrowJour,
          date: tomorrow,
          statut: 'a_faire',
        };
        updated.push(nextTask);
        await this.updateTache(nextTask);
      } else {
        updated.push(t);
      }
    }

    return updated;
  }

  async deleteTaches(ids: string[]): Promise<Tache[]> {
    assertProfileWritable();
    await this.init();
    const idSet = new Set(ids);

    if (this.engine === 'sqlite' && this.sqliteDb) {
      for (const id of ids) {
        await this.sqliteDb.run('DELETE FROM taches WHERE id = ?;', [id]);
        forgetTaskGeoTarget(id);
      }
      this.markBackupDone();
      return this.getTaches();
    }

    if (this.engine === 'indexeddb' && this.idb) {
      for (const id of ids) {
        await this.idbDelete('taches', id);
        forgetTaskGeoTarget(id);
      }
      this.markBackupDone();
      return this.getTaches();
    }

    const remaining = this.lsGetAll<Tache>('taches').filter((t) => !idSet.has(t.id));
    this.lsSetAll('taches', remaining);
    for (const id of ids) forgetTaskGeoTarget(id);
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
    let list: FileAudio[];
    if (this.engine === 'sqlite' && this.sqliteDb) {
      const res = await this.sqliteDb.query(
        'SELECT * FROM file_audio ORDER BY cree_le DESC;',
      );
      list = (res.values ?? []) as FileAudio[];
    } else if (this.engine === 'indexeddb') {
      list = await this.idbGetAll<FileAudio>('file_audio');
    } else {
      list = this.lsGetAll<FileAudio>('file_audio');
    }
    return list.sort((a, b) => b.cree_le.localeCompare(a.cree_le));
  }

  async addFileAudio(entry: FileAudio): Promise<void> {
    assertProfileWritable();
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
    assertProfileWritable();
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

  async deleteFileAudio(id: string): Promise<FileAudio[]> {
    assertProfileWritable();
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run('DELETE FROM file_audio WHERE id = ?;', [id]);
      this.markBackupDone();
      return this.getFileAudio();
    }
    if (this.engine === 'indexeddb' && this.idb) {
      await this.idbDelete('file_audio', id);
      this.markBackupDone();
      return this.getFileAudio();
    }
    const remaining = this.lsGetAll<FileAudio>('file_audio').filter((a) => a.id !== id);
    this.lsSetAll('file_audio', remaining);
    this.markBackupDone();
    return remaining;
  }

  // -------------------- REMARQUES (notes libres) --------------------

  async getRemarques(): Promise<Remarque[]> {
    await this.init();
    let list: Remarque[];
    if (this.engine === 'sqlite' && this.sqliteDb) {
      const res = await this.sqliteDb.query('SELECT * FROM remarques ORDER BY cree_le DESC;');
      list = (res.values ?? []) as Remarque[];
    } else if (this.engine === 'indexeddb') {
      list = await this.idbGetAll<Remarque>('remarques');
    } else {
      list = this.lsGetAll<Remarque>('remarques');
    }
    return list.sort((a, b) => b.cree_le.localeCompare(a.cree_le));
  }

  async upsertRemarque(remarque: Remarque): Promise<void> {
    assertProfileWritable();
    await this.init();
    if (this.engine === 'sqlite' && this.sqliteDb) {
      await this.sqliteDb.run(
        'INSERT OR REPLACE INTO remarques (id, texte, cree_le, modifie_le) VALUES (?, ?, ?, ?);',
        [remarque.id, remarque.texte, remarque.cree_le, remarque.modifie_le],
      );
    } else if (this.engine === 'indexeddb') {
      await this.idbPut<Remarque>('remarques', remarque);
    } else {
      const all = this.lsGetAll<Remarque>('remarques').filter((r) => r.id !== remarque.id);
      all.push(remarque);
      this.lsSetAll('remarques', all);
    }
    this.markBackupDone();
  }

  async deleteRemarques(ids: string[]): Promise<Remarque[]> {
    assertProfileWritable();
    await this.init();
    const idSet = new Set(ids);
    if (this.engine === 'sqlite' && this.sqliteDb) {
      for (const id of ids) {
        await this.sqliteDb.run('DELETE FROM remarques WHERE id = ?;', [id]);
      }
    } else if (this.engine === 'indexeddb') {
      for (const id of ids) {
        await this.idbDelete('remarques', id);
      }
    } else {
      this.lsSetAll(
        'remarques',
        this.lsGetAll<Remarque>('remarques').filter((r) => !idSet.has(r.id)),
      );
    }
    this.markBackupDone();
    return this.getRemarques();
  }

  /** Insère ou met à jour une tâche (utilisé par la synchronisation cloud). */
  async upsertTache(tache: Tache): Promise<void> {
    assertProfileWritable();
    const all = await this.getTaches();
    if (all.some((t) => t.id === tache.id)) {
      await this.updateTache(tache);
    } else {
      await this.addTache(tache);
    }
  }

  markBackupDone(): void {
    if(isRecoveryPreview())return;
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
