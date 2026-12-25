// Candidate local only: no calls from app startup, general backup or cloud synchronization.
// A trusted operator must opt in to exporting/importing these sensitive precise locations.
import { dbService } from '../db/storage';
import type { Tache } from '../types/models';
import { geoTargetStorageKey, getTaskGeoTarget, validConfirmation, sameGeoDestination,
  type ConfirmedGeoTarget } from './taskGeoTarget';

const FORMAT = 'assistant-memoire-local-geo-targets';
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5000;
type DestinationTask = Pick<Tache, 'id' | 'lieu_personnalise' | 'lieu_wilaya'>;
interface Row { taskId: string; target: ConfirmedGeoTarget }
interface Payload { format: typeof FORMAT; version: 1; count: number; rows: Row[] }
interface Envelope { format: typeof FORMAT; version: 1; sha256: string; payload: string }

function strictObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}

function validateRow(row: unknown): row is Row {
  if (!strictObject(row, ['taskId', 'target']) || typeof row.taskId !== 'string'
    || !row.taskId.trim() || row.taskId.length > 256) return false;
  const target = row.target;
  return strictObject(target, ['name', 'wilaya', 'latitude', 'longitude', 'accuracyMeters',
    'capturedAt', 'confirmedAt', 'source', 'version']) && validConfirmation(target)
    && target.name.length <= 500 && target.wilaya.length <= 500;
}

function canonicalRow(taskId: string, target: ConfirmedGeoTarget): Row {
  return { taskId, target: {
    name: target.name, wilaya: target.wilaya, latitude: target.latitude, longitude: target.longitude,
    accuracyMeters: target.accuracyMeters, capturedAt: target.capturedAt, confirmedAt: target.confirmedAt,
    source: target.source, version: target.version,
  } };
}

function taskIndex(tasks: DestinationTask[]): Map<string, DestinationTask> {
  const index = new Map<string, DestinationTask>();
  for (const task of tasks) {
    if (typeof task.id !== 'string' || !task.id.trim() || index.has(task.id)) {
      throw new Error('Identifiants locaux absents ou en doublon : opération GPS refusée.');
    }
    index.set(task.id, task);
  }
  return index;
}

function enforceSize(text: string) {
  if (typeof text !== 'string' || text.length > MAX_FILE_BYTES
    || new TextEncoder().encode(text).byteLength > MAX_FILE_BYTES) {
    throw new Error('Fichier GPS trop volumineux ou invalide.');
  }
}

async function sha256(text: string) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function decodeFile(text: string): Promise<{ rows: Row[]; digest: string }> {
  enforceSize(text);
  let envelope: unknown;
  try { envelope = JSON.parse(text); } catch { throw new Error('Fichier GPS illisible.'); }
  if (!strictObject(envelope, ['format', 'version', 'sha256', 'payload'])
    || envelope.format !== FORMAT || envelope.version !== 1
    || typeof envelope.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(envelope.sha256)
    || typeof envelope.payload !== 'string') throw new Error('Format GPS non reconnu.');
  const payloadText = envelope.payload;
  const digest = await sha256(payloadText);
  if (digest !== envelope.sha256) throw new Error('Empreinte GPS incorrecte : fichier altéré.');
  let payload: unknown;
  try { payload = JSON.parse(payloadText); } catch { throw new Error('Contenu GPS illisible.'); }
  if (!strictObject(payload, ['format', 'version', 'count', 'rows']) || payload.format !== FORMAT
    || payload.version !== 1 || !Array.isArray(payload.rows)
    || !payload.rows.length || payload.rows.length > MAX_ROWS || payload.count !== payload.rows.length) {
    throw new Error('Inventaire GPS incomplet ou incohérent.');
  }
  const ids = new Set<string>();
  const rows = payload.rows.map((row: unknown) => {
    if (!validateRow(row) || ids.has(row.taskId)) throw new Error('Cible GPS non valide ou en doublon.');
    ids.add(row.taskId);
    return canonicalRow(row.taskId, row.target);
  });
  return { rows, digest };
}

// No implicit export: caller must request this distinct operation and retain file locally.
// SHA-256 checks accidental corruption, not authenticity; exported JSON is NOT encrypted.
export async function exportLocalGeoTargets(
  selectedTaskIds: readonly string[], acknowledgeSensitivePlaintext: boolean,
): Promise<string> {
  if (acknowledgeSensitivePlaintext !== true) throw new Error('Confirmez la création du fichier GPS sensible non chiffré.');
  const index = taskIndex(await dbService.getTaches());
  if (!Array.isArray(selectedTaskIds) || !selectedTaskIds.length || selectedTaskIds.length > MAX_ROWS
    || new Set(selectedTaskIds).size !== selectedTaskIds.length) {
    throw new Error('Sélection explicite de tâches GPS requise, sans doublon.');
  }
  const rows: Row[] = [];
  for (const id of selectedTaskIds) {
    const task = index.get(id);
    if (!task) throw new Error('Tâche sélectionnée absente : export GPS refusé.');
    const key = geoTargetStorageKey(task.id);
    if (localStorage.getItem(key) === null) throw new Error('Aucune cible GPS confirmée pour une tâche sélectionnée.');
    const target = getTaskGeoTarget(task);
    if (!target) throw new Error('Cible GPS locale corrompue ou incohérente : export refusé.');
    const row = canonicalRow(task.id, target);
    if (!validateRow(row)) throw new Error('Cible GPS hors format : export refusé.');
    rows.push(row);
  }
  if (rows.length > MAX_ROWS) throw new Error('Trop de cibles GPS dans le fichier.');
  rows.sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0);
  const payload: Payload = { format: FORMAT, version: 1, count: rows.length, rows };
  const payloadText = JSON.stringify(payload);
  const envelope: Envelope = { format: FORMAT, version: 1, sha256: await sha256(payloadText), payload: payloadText };
  const result = JSON.stringify(envelope);
  enforceSize(result);
  return result;
}

interface PlannedRow { key: string; row: Row }
function planImport(rows: Row[], tasks: DestinationTask[]) {
  const index = taskIndex(tasks);
  const additions: PlannedRow[] = [];
  let unchanged = 0;
  // Preflight ALL rows before writing anything. File doesn't create or edit tasks.
  for (const row of rows) {
    const task = index.get(row.taskId);
    if (!task || !sameGeoDestination(row.target, task)) {
      throw new Error('Tâche absente ou différente (identifiant, lieu, wilaya) : import GPS refusé.');
    }
    const key = geoTargetStorageKey(row.taskId);
    if (localStorage.getItem(key) === null) { additions.push({ key, row }); continue; }
    const existing = getTaskGeoTarget(task);
    if (!existing || JSON.stringify(canonicalRow(row.taskId, existing)) !== JSON.stringify(row)) {
      throw new Error('Conflit avec une cible GPS déjà présente : aucun écrasement autorisé.');
    }
    unchanged++;
  }
  return { additions, unchanged };
}

export interface GeoImportPreview {
  digest: string;
  total: number;
  toAdd: number;
  unchanged: number;
}

export async function previewLocalGeoTargets(text: string): Promise<GeoImportPreview> {
  const { rows, digest } = await decodeFile(text);
  const plan = planImport(rows, await dbService.getTaches());
  return { digest, total: rows.length, toAdd: plan.additions.length, unchanged: plan.unchanged };
}

// Preview is read-only; commit requires explicit acknowledgement of trusted origin and
// recomputes the hash and matching plan against current task records. No overwrite/delete.
export async function importLocalGeoTargets(
  text: string, confirmedPreview: GeoImportPreview, acknowledgeTrustedLocalFile: boolean,
): Promise<{ added: number; unchanged: number }> {
  if (acknowledgeTrustedLocalFile !== true) throw new Error('Confirmez la provenance fiable du fichier GPS local.');
  const { rows, digest } = await decodeFile(text);
  if (!confirmedPreview || digest !== confirmedPreview.digest) {
    throw new Error('Fichier GPS différent de celui contrôlé.');
  }
  const tasks = await dbService.getTaches();
  const plan = planImport(rows, tasks);
  if (confirmedPreview.total !== rows.length || confirmedPreview.toAdd !== plan.additions.length
    || confirmedPreview.unchanged !== plan.unchanged) {
    throw new Error('État GPS modifié depuis l’aperçu : vérifiez le nouveau plan.');
  }
  const written: { key: string; content: string }[] = [];
  // No await between preflight and writes. Existing rows are never modified. Roll back
  // additions if a storage write fails. LocalStorage isn't a durable transaction journal
  // across crashes or concurrent browser tabs: qualify separately before real use.
  try {
    for (const { key, row } of plan.additions) {
      if (localStorage.getItem(key) !== null) throw new Error('État GPS modifié pendant import.');
      const content = JSON.stringify(row);
      written.push({ key, content });
      localStorage.setItem(key, content);
      if (localStorage.getItem(key) !== content) throw new Error('Écriture GPS non vérifiable.');
    }
  } catch {
    let incomplete = false;
    for (const { key, content } of written.reverse()) {
      try {
        const current = localStorage.getItem(key);
        if (current !== null && current !== content) { incomplete = true; continue; }
        localStorage.removeItem(key);
        if (localStorage.getItem(key) !== null) incomplete = true;
      } catch { incomplete = true; }
    }
    if (incomplete) throw new Error('Import GPS interrompu; nettoyage incomplet : contrôler les points locaux avant tout nouvel essai.');
    throw new Error('Import GPS interrompu : ajouts annulés, aucune ancienne cible modifiée.');
  }
  return { added: plan.additions.length, unchanged: plan.unchanged };
}
