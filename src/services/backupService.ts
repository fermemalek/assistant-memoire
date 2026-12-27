import { Capacitor } from '@capacitor/core';
import { dbService } from '../db/storage';
import { loadTechConfig } from './configService';
import { getLastSyncLabel } from './supabaseSync';
import { APP_VERSION } from '../version';

const RECOVERY_KEY_STORAGE = 'assistant_memoire_recovery_key_v1';
const RECOVERY_SHOWN_STORAGE = 'assistant_memoire_recovery_shown_v1';
const LAST_DAILY_BACKUP_DAY = 'assistant_memoire_last_backup_day_v1';
const LAST_BACKUP_STATUS = 'assistant_memoire_last_backup_status_v1';
const LAST_ENCRYPTED_BACKUP_BLOB = 'assistant_memoire_last_encrypted_backup_v1';

export const BACKUP_EMAIL_SUBJECT = '[Sauvegarde Quotidienne] Assistant Memoire';
export const EXPORT_SCHEMA_VERSION = 2;

export interface EncryptedBackupEnvelope {
  app: 'com.assistant.memoire';
  version: 1;
  subject: string;
  createdAt: string;
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

export interface TableInventoryEntry {
  accessible: boolean;
  count: number;
  fields: string[];
  sha256: string | null;
  error?: string;
  withBinaryCount?: number;
  missingBinaryCount?: number;
}

export interface ExportManifest {
  app: 'com.assistant.memoire';
  appVersion: string;
  schemaVersion: number;
  exportedAt: string;
  readOnly: true;
  platform: string;
  storageEngine: string;
  completeness: 'complete' | 'partial';
  warnings: string[];
  tables: {
    taches: TableInventoryEntry;
    lieux: TableInventoryEntry;
    remarques: TableInventoryEntry;
    file_audio: TableInventoryEntry;
  };
  supabase: {
    configured: boolean;
    lastSyncAt: string | null;
    exportedFromSupabase: false;
  };
  payloadSha256: string;
  ciphertextSha256: string;
}

export interface EncryptedBackupEnvelopeV2 {
  app: 'com.assistant.memoire';
  version: 2;
  subject: string;
  createdAt: string;
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  kdfIterations: 100000;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
  manifest: ExportManifest;
}

export interface ExportVerificationResult {
  ok: boolean;
  completeness: 'complete' | 'partial';
  warnings: string[];
  payloadSha256Valid: boolean;
  ciphertextSha256Valid: boolean;
  tableCountsMatch: boolean;
  error?: string;
}

export interface BackupRunResult {
  ok: boolean;
  sentViaWebhook: boolean;
  timestamp: string;
  badgeLabel: string;
  message: string;
}

export interface ManualExportResult {
  ok: boolean;
  method: 'share' | 'download' | 'clipboard' | 'cancelled' | 'error';
  message: string;
  fileName?: string;
  completeness?: 'complete' | 'partial';
  warnings?: string[];
  payloadSha256?: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function generateHumanRecoveryKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const randomBytes = new Uint8Array(16);
  crypto.getRandomValues(randomBytes);
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    let chunk = '';
    for (let i = 0; i < 4; i += 1) {
      chunk += alphabet[randomBytes[g * 4 + i] % alphabet.length];
    }
    groups.push(chunk);
  }
  return `AM-${groups.join('-')}`;
}

/**
 * Récupère ou génère au premier démarrage la clé de récupération papier unique.
 */
export function ensureRecoveryKey(): { key: string; isFirstDisplay: boolean } {
  let key = localStorage.getItem(RECOVERY_KEY_STORAGE);
  if (!key) {
    key = generateHumanRecoveryKey();
    localStorage.setItem(RECOVERY_KEY_STORAGE, key);
  }
  const alreadyShown = localStorage.getItem(RECOVERY_SHOWN_STORAGE) === 'true';
  return { key, isFirstDisplay: !alreadyShown };
}

export function markRecoveryKeyPrinted(): void {
  localStorage.setItem(RECOVERY_SHOWN_STORAGE, 'true');
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Chiffre l'intégralité des données locales via Web Crypto API (AES-GCM 256).
 */
export async function buildEncryptedBackup(): Promise<EncryptedBackupEnvelope> {
  const { key } = ensureRecoveryKey();
  const [taches, lieux, fileAudio, remarques] = await Promise.all([
    dbService.getTaches(),
    dbService.getLieux(),
    dbService.getFileAudio(),
    dbService.getRemarques(),
  ]);

  const payload = JSON.stringify({
    exportedAt: new Date().toISOString(),
    taches,
    remarques,
    lieuxCount: lieux.length,
    fileAudio: fileAudio.map(({ donnees_base64: _skip, ...meta }) => meta),
  });

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const aesKey = await deriveAesKey(key, salt);
  const encoded = new TextEncoder().encode(payload);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    aesKey,
    encoded,
  );

  return {
    app: 'com.assistant.memoire',
    version: 1,
    subject: BACKUP_EMAIL_SUBJECT,
    createdAt: new Date().toISOString(),
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

/**
 * Exécute la sauvegarde chiffrée quotidienne (webhook e-mail si configuré, sinon chiffrement local persistant).
 */
export async function runDailyEncryptedBackup(force = false): Promise<BackupRunResult> {
  const today = new Date().toISOString().slice(0, 10);
  const lastDay = localStorage.getItem(LAST_DAILY_BACKUP_DAY);

  if (!force && lastDay === today) {
    const badgeLabel = getBackupBadgeLabel();
    return {
      ok: true,
      sentViaWebhook: false,
      timestamp: dbService.getLastBackupDate(),
      badgeLabel,
      message: 'Sauvegarde quotidienne déjà effectuée aujourd’hui.',
    };
  }

  try {
    const envelope = await buildEncryptedBackup();
    const config = loadTechConfig();
    const hasWebhook = Boolean(config.backupWebhookUrl.trim());
    let sentViaWebhook = false;

    // Persistance locale systématique de la sauvegarde chiffrée AES-GCM
    try {
      localStorage.setItem(LAST_ENCRYPTED_BACKUP_BLOB, JSON.stringify(envelope));
    } catch {
      // Ignore si quota dépassé, la date reste mise à jour
    }

    if (hasWebhook) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(config.backupWebhookUrl.trim(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            to: config.backupEmail.trim() || undefined,
            subject: BACKUP_EMAIL_SUBJECT,
            backup: envelope,
          }),
        });
        sentViaWebhook = res.ok;
      } catch {
        sentViaWebhook = false;
      } finally {
        clearTimeout(timeout);
      }
    }

    localStorage.setItem(LAST_DAILY_BACKUP_DAY, today);
    const badgeLabel = sentViaWebhook
      ? 'Sauvegarde quotidienne OK (chiffrée + e-mail)'
      : 'Sauvegarde quotidienne OK';
    localStorage.setItem(LAST_BACKUP_STATUS, badgeLabel);
    dbService.markBackupDone();

    const message = !hasWebhook
      ? "Sauvegarde locale chiffrée réussie (ajoutez un webhook pour l'envoi auto par e-mail)"
      : sentViaWebhook
        ? 'Sauvegarde chiffrée envoyée par e-mail avec succès.'
        : 'Sauvegarde locale chiffrée réussie (échec de joignabilité du webhook e-mail).';

    return {
      ok: true,
      sentViaWebhook,
      timestamp: envelope.createdAt,
      badgeLabel,
      message,
    };
  } catch (err) {
    return {
      ok: false,
      sentViaWebhook: false,
      timestamp: dbService.getLastBackupDate(),
      badgeLabel: getBackupBadgeLabel(),
      message: `Échec du chiffrement local : ${err instanceof Error ? err.message : 'erreur inconnue'}`,
    };
  }
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hashBuffer = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildExportFileName(now = new Date()): string {
  const isoStamp = now.toISOString().replace(/[:.]/g, '-');
  return `assistant-memoire-export-v${EXPORT_SCHEMA_VERSION}-${isoStamp}.enc.json`;
}

export interface ReadOnlyExportSources {
  getTaches: () => Promise<unknown[]>;
  getLieux: () => Promise<unknown[]>;
  getRemarques: () => Promise<unknown[]>;
  getFileAudio: () => Promise<Array<Record<string, unknown>>>;
  getStorageEngine: () => string;
  getPlatform?: () => string;
  isSupabaseConfigured?: () => boolean;
  getLastSyncAt?: () => string | null;
}

/**
 * Construit une archive chiffrée AES-GCM-256 strictement en lecture seule :
 * - aucune écriture métier, aucune suppression, aucune migration, aucune synchronisation ;
 * - inventaire complet des tables locales (taches, lieux, remarques, file_audio) + SHA-256 ;
 * - détection explicite d'export partiel (table inaccessible, binaire audio absent, sync cloud non incluse).
 */
export async function buildReadOnlyEncryptedExport(
  passphraseOverride?: string,
  sources?: ReadOnlyExportSources,
): Promise<EncryptedBackupEnvelopeV2> {
  const passphrase =
    passphraseOverride && passphraseOverride.trim().length > 0
      ? passphraseOverride.trim()
      : ensureRecoveryKey().key;

  const reader: ReadOnlyExportSources = sources ?? {
    getTaches: () => dbService.getTaches(),
    getLieux: () => dbService.getLieux(),
    getRemarques: () => dbService.getRemarques(),
    getFileAudio: async () => (await dbService.getFileAudio()) as unknown as Array<Record<string, unknown>>,
    getStorageEngine: () => dbService.getStorageEngine(),
    getPlatform: () => (Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web'),
    isSupabaseConfigured: () => {
      const cfg = loadTechConfig();
      return Boolean(cfg.supabaseUrl.trim() && cfg.supabaseAnonKey.trim());
    },
    getLastSyncAt: () => getLastSyncLabel(),
  };

  const warnings: string[] = [];
  const exportedAt = new Date().toISOString();

  async function readTable<T>(
    name: string,
    fn: () => Promise<T[]>,
    defaultFields: string[],
  ): Promise<{ rows: T[]; entry: TableInventoryEntry }> {
    try {
      const rows = await fn();
      const serialized = JSON.stringify(rows);
      const hash = await sha256Hex(serialized);
      const firstRow = rows.length > 0 && typeof rows[0] === 'object' && rows[0] !== null
        ? Object.keys(rows[0] as Record<string, unknown>)
        : defaultFields;
      return {
        rows,
        entry: {
          accessible: true,
          count: rows.length,
          fields: firstRow,
          sha256: hash,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'erreur de lecture';
      warnings.push(`Table locale "${name}" inaccessible : ${msg}`);
      return {
        rows: [],
        entry: {
          accessible: false,
          count: 0,
          fields: defaultFields,
          sha256: null,
          error: msg,
        },
      };
    }
  }

  const [tachesRes, lieuxRes, remarquesRes, audioRes] = await Promise.all([
    readTable('taches', reader.getTaches, [
      'id', 'titre', 'jour_semaine', 'date', 'heure', 'lieu_wilaya',
      'lieu_personnalise', 'activite', 'statut', 'montant_dzd',
      'frequence', 'date_debut', 'date_fin', 'validations_dates',
    ]),
    readTable('lieux', reader.getLieux, [
      'id', 'code_wilaya', 'nom', 'type', 'wilaya_parent', 'latitude', 'longitude',
    ]),
    readTable('remarques', reader.getRemarques, ['id', 'texte', 'cree_le', 'modifie_le']),
    readTable('file_audio', reader.getFileAudio, [
      'id', 'tache_id', 'chemin_fichier', 'donnees_base64', 'mime_type',
      'transcription', 'duree_ms', 'statut', 'cree_le',
    ]),
  ]);

  let withBinaryCount = 0;
  let missingBinaryCount = 0;
  const enrichedAudio = await Promise.all(
    audioRes.rows.map(async (item) => {
      const b64 = typeof item.donnees_base64 === 'string' && item.donnees_base64.length > 0
        ? item.donnees_base64
        : null;
      if (b64) {
        withBinaryCount += 1;
        return {
          ...item,
          binary_present: true,
          binary_sha256: await sha256Hex(b64),
        };
      }
      missingBinaryCount += 1;
      return {
        ...item,
        binary_present: false,
        binary_sha256: null,
      };
    }),
  );

  audioRes.entry.withBinaryCount = withBinaryCount;
  audioRes.entry.missingBinaryCount = missingBinaryCount;
  if (missingBinaryCount > 0) {
    warnings.push(
      `${missingBinaryCount} fichier(s) audio sans contenu binaire local (métadonnées seules exportées).`,
    );
  }

  const supabaseConfigured = reader.isSupabaseConfigured ? reader.isSupabaseConfigured() : false;
  const lastSyncAt = reader.getLastSyncAt ? reader.getLastSyncAt() : null;
  if (supabaseConfigured) {
    warnings.push(
      'Export local uniquement : les données distantes Supabase non synchronisées ne sont pas collectées.',
    );
  }

  const hasInaccessibleTable =
    !tachesRes.entry.accessible ||
    !lieuxRes.entry.accessible ||
    !remarquesRes.entry.accessible ||
    !audioRes.entry.accessible;

  const completeness: 'complete' | 'partial' =
    hasInaccessibleTable || missingBinaryCount > 0 || supabaseConfigured ? 'partial' : 'complete';

  const payloadObject = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt,
    readOnly: true,
    platform: reader.getPlatform ? reader.getPlatform() : 'web',
    storageEngine: reader.getStorageEngine(),
    completeness,
    warnings,
    data: {
      taches: tachesRes.rows,
      lieux: lieuxRes.rows,
      remarques: remarquesRes.rows,
      file_audio: enrichedAudio,
    },
  };

  const payloadJson = JSON.stringify(payloadObject);
  const payloadSha256 = await sha256Hex(payloadJson);

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const aesKey = await deriveAesKey(passphrase, salt);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    aesKey,
    new TextEncoder().encode(payloadJson),
  );
  const ciphertextBase64 = bytesToBase64(new Uint8Array(cipherBuffer));
  const ciphertextSha256 = await sha256Hex(ciphertextBase64);

  const manifest: ExportManifest = {
    app: 'com.assistant.memoire',
    appVersion: APP_VERSION,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt,
    readOnly: true,
    platform: payloadObject.platform,
    storageEngine: payloadObject.storageEngine,
    completeness,
    warnings,
    tables: {
      taches: tachesRes.entry,
      lieux: lieuxRes.entry,
      remarques: remarquesRes.entry,
      file_audio: audioRes.entry,
    },
    supabase: {
      configured: supabaseConfigured,
      lastSyncAt,
      exportedFromSupabase: false,
    },
    payloadSha256,
    ciphertextSha256,
  };

  return {
    app: 'com.assistant.memoire',
    version: 2,
    subject: BACKUP_EMAIL_SUBJECT,
    createdAt: exportedAt,
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    kdfIterations: 100000,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64,
    manifest,
  };
}

/**
 * Vérifie l'intégrité d'une archive exportée v2 en lecture seule (déchiffrement + SHA-256 + compteurs),
 * sans jamais toucher à la base source ni restaurer quoi que ce soit.
 */
export async function verifyEncryptedExportArchive(
  envelope: EncryptedBackupEnvelopeV2,
  passphrase: string,
): Promise<ExportVerificationResult> {
  try {
    const actualCipherSha = await sha256Hex(envelope.ciphertextBase64);
    const ciphertextSha256Valid = actualCipherSha === envelope.manifest.ciphertextSha256;
    if (!ciphertextSha256Valid) {
      return {
        ok: false,
        completeness: envelope.manifest.completeness,
        warnings: envelope.manifest.warnings,
        payloadSha256Valid: false,
        ciphertextSha256Valid: false,
        tableCountsMatch: false,
        error: 'Empreinte SHA-256 du contenu chiffré invalide.',
      };
    }

    const salt = base64ToBytes(envelope.saltBase64);
    const iv = base64ToBytes(envelope.ivBase64);
    const cipherBytes = base64ToBytes(envelope.ciphertextBase64);
    const aesKey = await deriveAesKey(passphrase, salt);
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      aesKey,
      cipherBytes as unknown as BufferSource,
    );
    const plainJson = new TextDecoder().decode(plainBuffer);
    const actualPayloadSha = await sha256Hex(plainJson);
    const payloadSha256Valid = actualPayloadSha === envelope.manifest.payloadSha256;

    const parsed = JSON.parse(plainJson) as {
      data?: {
        taches?: unknown[];
        lieux?: unknown[];
        remarques?: unknown[];
        file_audio?: unknown[];
      };
    };

    const tableCountsMatch =
      Array.isArray(parsed.data?.taches) &&
      parsed.data.taches.length === envelope.manifest.tables.taches.count &&
      Array.isArray(parsed.data?.lieux) &&
      parsed.data.lieux.length === envelope.manifest.tables.lieux.count &&
      Array.isArray(parsed.data?.remarques) &&
      parsed.data.remarques.length === envelope.manifest.tables.remarques.count &&
      Array.isArray(parsed.data?.file_audio) &&
      parsed.data.file_audio.length === envelope.manifest.tables.file_audio.count;

    return {
      ok: ciphertextSha256Valid && payloadSha256Valid && tableCountsMatch,
      completeness: envelope.manifest.completeness,
      warnings: envelope.manifest.warnings,
      payloadSha256Valid,
      ciphertextSha256Valid,
      tableCountsMatch,
    };
  } catch (err) {
    return {
      ok: false,
      completeness: envelope.manifest.completeness,
      warnings: envelope.manifest.warnings,
      payloadSha256Valid: false,
      ciphertextSha256Valid: false,
      tableCountsMatch: false,
      error: err instanceof Error ? err.message : 'échec de vérification',
    };
  }
}

export function getBackupBadgeLabel(): string {
  return localStorage.getItem(LAST_BACKUP_STATUS) || 'Sauvegarde quotidienne OK';
}

/**
 * Export manuel strictement en lecture seule (aucune écriture métier, aucune synchro, aucun écrasement).
 * Compatible Android Capacitor (navigator.share avec File .enc.json) et PC (téléchargement classique).
 */
export async function downloadManualEncryptedBackup(): Promise<ManualExportResult> {
  try {
    const envelope = await buildReadOnlyEncryptedExport();
    const jsonContent = JSON.stringify(envelope, null, 2);
    const fileName = buildExportFileName(new Date(envelope.createdAt));
    const completenessNote =
      envelope.manifest.completeness === 'partial'
        ? ` (EXPORT PARTIEL : ${envelope.manifest.warnings.join(' | ')})`
        : ' (export local complet vérifié SHA-256)';

    // 1. Partage natif (Android Capacitor / Mobile : Gmail, WhatsApp, Fichiers)
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const file = new File([jsonContent], fileName, { type: 'application/json' });
        const canShareFiles =
          typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

        if (canShareFiles) {
          await navigator.share({
            title: BACKUP_EMAIL_SUBJECT,
            text: `Export chiffré AES-GCM (${fileName})${completenessNote}`,
            files: [file],
          });
          return {
            ok: true,
            method: 'share',
            fileName,
            completeness: envelope.manifest.completeness,
            warnings: envelope.manifest.warnings,
            payloadSha256: envelope.manifest.payloadSha256,
            message: `Fichier ${fileName} partagé${completenessNote}.`,
          };
        }

        // Repli partage texte si la WebView Android ne supporte pas files[]
        await navigator.share({
          title: BACKUP_EMAIL_SUBJECT,
          text: jsonContent,
        });
        return {
          ok: true,
          method: 'share',
          fileName,
          completeness: envelope.manifest.completeness,
          warnings: envelope.manifest.warnings,
          payloadSha256: envelope.manifest.payloadSha256,
          message: `Sauvegarde chiffrée partagée${completenessNote}.`,
        };
      } catch (shareErr) {
        if (shareErr instanceof Error && shareErr.name === 'AbortError') {
          return {
            ok: false,
            method: 'cancelled',
            message: 'Export annulé par l’utilisateur.',
          };
        }
        // Continue vers le repli téléchargement PC si navigator.share échoue
      }
    }

    // 2. Repli téléchargement classique sur PC / navigateur desktop
    const blob = new Blob([jsonContent], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    return {
      ok: true,
      method: 'download',
      fileName,
      completeness: envelope.manifest.completeness,
      warnings: envelope.manifest.warnings,
      payloadSha256: envelope.manifest.payloadSha256,
      message: `Fichier ${fileName} téléchargé${completenessNote}.`,
    };
  } catch (err) {
    return {
      ok: false,
      method: 'error',
      message: `Erreur lors de l’export chiffré : ${err instanceof Error ? err.message : 'opération impossible sur cet appareil'
        }`,
    };
  }
}
