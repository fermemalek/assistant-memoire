import { isRecoveryPreview } from './profileRouter.TEST';
import { dbService } from '../db/storage';
import type { Remarque, Tache } from '../types/models';
import { loadTechConfig } from './configService';

/**
 * Synchronisation cloud OPTIONNELLE PC ↔ Mobile via l'API REST de Supabase (PostgREST).
 * Le stockage local (SQLite / IndexedDB) reste prioritaire : l'application fonctionne
 * intégralement hors-ligne et synchronise dès qu'un réseau est disponible.
 *
 * Table partagée attendue : public.assistant_items (voir supabase/schema.sql).
 */

export type SyncKind = 'tache' | 'remarque';

interface RemoteRow {
  id: string;
  kind: SyncKind;
  payload: Record<string, unknown> | null;
  deleted: boolean;
  device_id: string;
  updated_at: string;
}

interface SyncMeta {
  lastPullAt: string;
  items: Record<string, { hash: string; updatedAt: string; kind: SyncKind }>;
}

export interface SyncResult {
  ok: boolean;
  configured: boolean;
  pulled: number;
  pushed: number;
  message: string;
}

const META_KEY = 'assistant_memoire_supabase_sync_meta_v1';
const DEVICE_KEY = 'assistant_memoire_device_id_v1';
const LAST_SYNC_KEY = 'assistant_memoire_supabase_last_sync_v1';
const TABLE = 'assistant_items';
const REQUEST_TIMEOUT_MS = 10000;
const EPOCH = '1970-01-01T00:00:00.000Z';

let syncInFlight: Promise<SyncResult> | null = null;

function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'dev-unknown';
  }
}

function loadMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SyncMeta>;
      return { lastPullAt: parsed.lastPullAt || EPOCH, items: parsed.items || {} };
    }
  } catch {
    // Ignore
  }
  return { lastPullAt: EPOCH, items: {} };
}

function saveMeta(meta: SyncMeta): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore quota
  }
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashOf(value: unknown): string {
  const text = stableStringify(value);
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  }
  return `${text.length}:${h >>> 0}`;
}

function normalizeUrl(raw: string): string {
  let url = raw.trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url;
}

export function isSupabaseConfigured(): boolean {
  if(isRecoveryPreview())return false;
  const cfg = loadTechConfig();
  return Boolean(cfg.supabaseUrl.trim() && cfg.supabaseAnonKey.trim());
}

export function getLastSyncLabel(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

async function request(
  url: string,
  anonKey: string,
  init: RequestInit & { prefer?: string },
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      'Content-Type': 'application/json',
    };
    if (init.prefer) headers.Prefer = init.prefer;
    return await fetch(url, { ...init, headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function runSync(forceFull = false): Promise<SyncResult> {
  const cfg = loadTechConfig();
  const baseUrl = normalizeUrl(cfg.supabaseUrl);
  const anonKey = cfg.supabaseAnonKey.trim();

  if (!baseUrl || !anonKey) {
    return {
      ok: false,
      configured: false,
      pulled: 0,
      pushed: 0,
      message: 'Synchronisation cloud non configurée (URL et clé Anon requises).',
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      configured: true,
      pulled: 0,
      pushed: 0,
      message: 'Hors-ligne : la synchronisation reprendra automatiquement au retour du réseau.',
    };
  }

  const endpoint = `${baseUrl}/rest/v1/${TABLE}`;
  const deviceId = getDeviceId();
  const meta = loadMeta();

  try {
    // ---------- 1. Instantané local ----------
    const [localTaches, localRemarques] = await Promise.all([
      dbService.getTaches(),
      dbService.getRemarques(),
    ]);
    const localMap = new Map<string, { kind: SyncKind; data: Tache | Remarque }>();
    for (const t of localTaches) localMap.set(t.id, { kind: 'tache', data: t });
    for (const r of localRemarques) localMap.set(r.id, { kind: 'remarque', data: r });

    const locallyChanged = (id: string): boolean => {
      const local = localMap.get(id);
      const known = meta.items[id];
      if (!local) return false;
      return !known || known.hash !== hashOf(local.data);
    };

    // ---------- 2. Récupération (pull) complète des changements distants ----------
    // Table personnelle compacte : en mode forceFull (ou 1re synchro), on lit tout pour garantir 0 décalage PC <-> Mobile.
    const isFirstSync = meta.lastPullAt === EPOCH;
    const pullFull = forceFull || isFirstSync;
    const sinceIso = new Date(Math.max(0, Date.parse(meta.lastPullAt) - 600000)).toISOString();
    const pullUrl = pullFull
      ? `${endpoint}?select=id,kind,payload,deleted,device_id,updated_at&order=updated_at.asc&limit=1000`
      : `${endpoint}?select=id,kind,payload,deleted,device_id,updated_at&updated_at=gt.${encodeURIComponent(sinceIso)}&order=updated_at.asc&limit=1000`;
    const pullRes = await request(pullUrl, anonKey, { method: 'GET' });
    if (!pullRes.ok) {
      const detail = await pullRes.text().catch(() => '');
      return {
        ok: false,
        configured: true,
        pulled: 0,
        pushed: 0,
        message:
          pullRes.status === 404
            ? 'Table assistant_items introuvable : exécutez le script SQL (voir ci-dessous).'
            : `Lecture cloud refusée (${pullRes.status}). ${detail.slice(0, 120)}`,
      };
    }
    const remoteRows = (await pullRes.json()) as RemoteRow[];

    let pulled = 0;
    let newestRemote = meta.lastPullAt;
    const appliedIds: string[] = [];

    for (const row of remoteRows) {
      if (row.updated_at > newestRemote) newestRemote = row.updated_at;

      const known = meta.items[row.id];
      const wasDeletedLocally = Boolean(known && known.hash && !localMap.has(row.id));

      if (row.deleted) {
        // Une suppression cloud s'applique toujours (y compris sur les anciennes tâches de démo t-1..t-6)
        if (localMap.has(row.id)) {
          if (row.kind === 'tache') await dbService.deleteTaches([row.id]);
          else await dbService.deleteRemarques([row.id]);
          localMap.delete(row.id);
          pulled += 1;
        }
        delete meta.items[row.id];
        continue;
      }

      if (!row.payload) continue;

      // Si l'élément a été supprimé localement après le dernier pull, on laisse le push envoyer la suppression
      if (wasDeletedLocally && (!known || row.updated_at <= known.updatedAt)) {
        continue;
      }

      // Si l'élément existe déjà localement et a été modifié localement depuis la dernière synchro,
      // on ne l'écrase que si le cloud est plus récent
      if (localMap.has(row.id) && locallyChanged(row.id)) {
        if (!known || row.updated_at <= known.updatedAt) {
          continue;
        }
      }

      // Si l'élément est déjà identique localement, rien à écrire
      if (localMap.has(row.id) && hashOf(localMap.get(row.id)?.data) === hashOf(row.payload)) {
        meta.items[row.id] = {
          hash: hashOf(localMap.get(row.id)?.data),
          updatedAt: row.updated_at,
          kind: row.kind,
        };
        continue;
      }

      if (row.kind === 'tache') {
        await dbService.upsertTache(row.payload as unknown as Tache);
      } else {
        await dbService.upsertRemarque(row.payload as unknown as Remarque);
      }
      appliedIds.push(row.id);
      meta.items[row.id] = { hash: '', updatedAt: row.updated_at, kind: row.kind };
      pulled += 1;
    }

    // Recalcule l'empreinte des éléments appliqués depuis la version réellement stockée localement
    if (appliedIds.length > 0) {
      const [freshTaches, freshRemarques] = await Promise.all([
        dbService.getTaches(),
        dbService.getRemarques(),
      ]);
      localMap.clear();
      for (const t of freshTaches) localMap.set(t.id, { kind: 'tache', data: t });
      for (const r of freshRemarques) localMap.set(r.id, { kind: 'remarque', data: r });
      for (const id of appliedIds) {
        const local = localMap.get(id);
        if (local && meta.items[id]) meta.items[id].hash = hashOf(local.data);
      }
    }

    // ---------- 3. Envoi (push) des changements locaux ----------
    const nowIso = new Date().toISOString();
    const outgoing: RemoteRow[] = [];

    for (const [id, local] of localMap) {
      if (!locallyChanged(id)) continue;
      outgoing.push({
        id,
        kind: local.kind,
        payload: local.data as unknown as Record<string, unknown>,
        deleted: false,
        device_id: deviceId,
        updated_at: nowIso,
      });
    }
    // Suppressions locales -> tombes (tombstones) distantes
    for (const id of Object.keys(meta.items)) {
      if (localMap.has(id) || !meta.items[id].hash) continue;
      outgoing.push({
        id,
        kind: meta.items[id].kind ?? 'tache',
        payload: null,
        deleted: true,
        device_id: deviceId,
        updated_at: nowIso,
      });
    }

    let pushed = 0;
    if (outgoing.length > 0) {
      const pushRes = await request(`${endpoint}?on_conflict=id`, anonKey, {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify(outgoing),
      });
      if (!pushRes.ok) {
        const detail = await pushRes.text().catch(() => '');
        saveMeta({ ...meta, lastPullAt: newestRemote });
        return {
          ok: false,
          configured: true,
          pulled,
          pushed: 0,
          message: `Envoi cloud refusé (${pushRes.status}). ${detail.slice(0, 120)}`,
        };
      }
      pushed = outgoing.length;
      for (const row of outgoing) {
        if (row.deleted) {
          delete meta.items[row.id];
        } else {
          meta.items[row.id] = {
            hash: hashOf(localMap.get(row.id)?.data),
            updatedAt: nowIso,
            kind: row.kind,
          };
        }
      }
      if (nowIso > newestRemote) newestRemote = nowIso;
    }

    saveMeta({ ...meta, lastPullAt: newestRemote });
    const stamp = new Date().toISOString();
    try {
      localStorage.setItem(LAST_SYNC_KEY, stamp);
    } catch {
      // Ignore
    }

    return {
      ok: true,
      configured: true,
      pulled,
      pushed,
      message:
        pulled === 0 && pushed === 0
          ? 'Cloud à jour : aucune différence.'
          : `Synchronisation réussie : ${pushed} envoyé(s), ${pulled} reçu(s).`,
    };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      configured: true,
      pulled: 0,
      pushed: 0,
      message: aborted
        ? 'Délai dépassé : réseau trop lent, nouvelle tentative automatique plus tard.'
        : `Synchronisation impossible : ${err instanceof Error ? err.message : 'erreur réseau'}`,
    };
  }
}

/** Synchronise (une seule exécution à la fois). forceFull=true lit toute la table pour réaligner PC et Mobile. */
export function syncWithSupabase(forceFull = false): Promise<SyncResult> {
  if(isRecoveryPreview())return Promise.resolve({ok:false,configured:false,pulled:0,pushed:0,message:'Synchronisation bloquée en récupération lecture seule'});
  if (!syncInFlight) {
    syncInFlight = runSync(forceFull).finally(() => {
      syncInFlight = null;
    });
  }
  return syncInFlight;
}
