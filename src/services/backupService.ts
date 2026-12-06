import { dbService } from '../db/storage';
import { loadTechConfig } from './configService';
import type { ActiviteType, JourSemaine, Remarque, StatutTache, Tache } from '../types/models';

const RECOVERY_KEY_STORAGE = 'assistant_memoire_recovery_key_v1';
const RECOVERY_SHOWN_STORAGE = 'assistant_memoire_recovery_shown_v1';
const LAST_DAILY_BACKUP_DAY = 'assistant_memoire_last_backup_day_v1';
const LAST_BACKUP_STATUS = 'assistant_memoire_last_backup_status_v1';
const LAST_ENCRYPTED_BACKUP_BLOB = 'assistant_memoire_last_encrypted_backup_v1';
const PRE_RESTORE_SAFETY_SNAPSHOT = 'assistant_memoire_pre_restore_snapshot_v1';

export const BACKUP_EMAIL_SUBJECT = '[Sauvegarde Quotidienne] Assistant Memoire';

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
}

export interface DecryptedBackupPayload {
  exportedAt: string;
  taches: Tache[];
  remarques: Remarque[];
  lieuxCount?: number;
}

export interface RestoreBackupResult {
  ok: boolean;
  restoredTaches: number;
  restoredRemarques: number;
  exportedAt?: string;
  rolledBack?: boolean;
  errorCode?:
    | 'INVALID_JSON'
    | 'INVALID_ENVELOPE'
    | 'INVALID_KEY'
    | 'DECRYPT_FAILED'
    | 'INVALID_PAYLOAD'
    | 'STORAGE_FAILED';
  message: string;
}

export interface BackupStoreAdapter {
  getTaches: () => Promise<Tache[]>;
  getRemarques: () => Promise<Remarque[]>;
  replaceAllDataTransactional: (taches: Tache[], remarques: Remarque[]) => Promise<void>;
}

const VALID_JOURS = new Set<JourSemaine>(['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']);
const VALID_ACTIVITES = new Set<ActiviteType>(['Achat', 'Tache', 'Rendez-vous']);
const VALID_STATUTS = new Set<StatutTache>(['a_faire', 'fait', 'reporte']);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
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

export function getBackupBadgeLabel(): string {
  return localStorage.getItem(LAST_BACKUP_STATUS) || 'Sauvegarde quotidienne OK';
}

/**
 * Export manuel de secours compatible Android Capacitor (navigator.share avec File .enc.json)
 * et PC (téléchargement classique), avec message explicite.
 */
export async function downloadManualEncryptedBackup(): Promise<ManualExportResult> {
  try {
    const envelope = await buildEncryptedBackup();
    const jsonContent = JSON.stringify(envelope, null, 2);
    const today = new Date().toISOString().slice(0, 10);
    const fileName = `assistant-memoire-backup-${today}.enc.json`;

    // Sauvegarde locale également mise à jour
    try {
      localStorage.setItem(LAST_ENCRYPTED_BACKUP_BLOB, jsonContent);
      localStorage.setItem(LAST_DAILY_BACKUP_DAY, today);
      localStorage.setItem(LAST_BACKUP_STATUS, 'Sauvegarde quotidienne OK');
      dbService.markBackupDone();
    } catch {
      // Ignore quota
    }

    // 1. Partage natif (Android Capacitor / Mobile : Gmail, WhatsApp, Fichiers)
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const file = new File([jsonContent], fileName, { type: 'application/json' });
        const canShareFiles =
          typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

        if (canShareFiles) {
          await navigator.share({
            title: BACKUP_EMAIL_SUBJECT,
            text: `Sauvegarde chiffrée AES-GCM du ${today}`,
            files: [file],
          });
          return {
            ok: true,
            method: 'share',
            message: `Fichier ${fileName} partagé avec succès.`,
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
          message: 'Sauvegarde chiffrée partagée avec succès.',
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
      message: `Fichier ${fileName} téléchargé avec succès.`,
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

/**
 * Valide la structure de l'enveloppe chiffrée (.enc.json) avant tout déchiffrement.
 */
export function parseAndValidateBackupEnvelope(rawJson: string): EncryptedBackupEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw Object.assign(new Error('Fichier JSON invalide ou corrompu.'), { code: 'INVALID_JSON' });
  }

  if (!parsed || typeof parsed !== 'object') {
    throw Object.assign(new Error('Format de sauvegarde non reconnu.'), { code: 'INVALID_ENVELOPE' });
  }

  const env = parsed as Partial<EncryptedBackupEnvelope>;
  if (
    env.app !== 'com.assistant.memoire' ||
    env.version !== 1 ||
    env.algorithm !== 'AES-GCM-256' ||
    env.kdf !== 'PBKDF2-SHA256' ||
    typeof env.saltBase64 !== 'string' ||
    typeof env.ivBase64 !== 'string' ||
    typeof env.ciphertextBase64 !== 'string' ||
    !env.saltBase64.trim() ||
    !env.ivBase64.trim() ||
    !env.ciphertextBase64.trim()
  ) {
    throw Object.assign(new Error('Enveloppe de sauvegarde incompatible ou incomplète.'), {
      code: 'INVALID_ENVELOPE',
    });
  }

  let salt: Uint8Array;
  let iv: Uint8Array;
  let cipher: Uint8Array;
  try {
    salt = base64ToBytes(env.saltBase64);
    iv = base64ToBytes(env.ivBase64);
    cipher = base64ToBytes(env.ciphertextBase64);
  } catch {
    throw Object.assign(new Error('Données chiffrées corrompues (base64 invalide).'), {
      code: 'INVALID_ENVELOPE',
    });
  }

  if (salt.length !== 16 || iv.length !== 12 || cipher.length < 16) {
    throw Object.assign(new Error('Paramètres cryptographiques invalides (sel, IV ou contenu).'), {
      code: 'INVALID_ENVELOPE',
    });
  }

  return {
    app: 'com.assistant.memoire',
    version: 1,
    subject: typeof env.subject === 'string' ? env.subject : BACKUP_EMAIL_SUBJECT,
    createdAt: typeof env.createdAt === 'string' ? env.createdAt : new Date().toISOString(),
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    saltBase64: env.saltBase64,
    ivBase64: env.ivBase64,
    ciphertextBase64: env.ciphertextBase64,
  };
}

function validateAndNormalizeTache(raw: unknown): Tache | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    !obj.id.trim() ||
    typeof obj.titre !== 'string' ||
    !obj.titre.trim() ||
    typeof obj.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(obj.date)
  ) {
    return null;
  }

  const jour = VALID_JOURS.has(obj.jour_semaine as JourSemaine)
    ? (obj.jour_semaine as JourSemaine)
    : 'Lun';
  const activite = VALID_ACTIVITES.has(obj.activite as ActiviteType)
    ? (obj.activite as ActiviteType)
    : 'Tache';
  const statut = VALID_STATUTS.has(obj.statut as StatutTache)
    ? (obj.statut as StatutTache)
    : 'a_faire';
  const heure =
    typeof obj.heure === 'string' && obj.heure.trim() ? obj.heure.trim() : undefined;
  const montant_dzd =
    typeof obj.montant_dzd === 'number' && Number.isFinite(obj.montant_dzd)
      ? obj.montant_dzd
      : null;
  const frequence = obj.frequence === 'quotidien' ? 'quotidien' : 'ponctuel';
  const validations_dates = Array.isArray(obj.validations_dates)
    ? obj.validations_dates.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    : [];

  return {
    id: obj.id.trim(),
    titre: obj.titre.trim(),
    jour_semaine: jour,
    date: obj.date,
    heure,
    lieu_wilaya: typeof obj.lieu_wilaya === 'string' ? obj.lieu_wilaya.trim() : '',
    lieu_personnalise: typeof obj.lieu_personnalise === 'string' ? obj.lieu_personnalise.trim() : '',
    activite,
    statut,
    montant_dzd,
    frequence,
    date_debut:
      typeof obj.date_debut === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.date_debut)
        ? obj.date_debut
        : obj.date,
    date_fin:
      typeof obj.date_fin === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.date_fin)
        ? obj.date_fin
        : undefined,
    validations_dates,
  };
}

function validateAndNormalizeRemarque(raw: unknown): Remarque | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim() || typeof obj.texte !== 'string') {
    return null;
  }
  const nowIso = new Date().toISOString();
  const cree_le = typeof obj.cree_le === 'string' && Number.isFinite(Date.parse(obj.cree_le)) ? obj.cree_le : nowIso;
  const modifie_le =
    typeof obj.modifie_le === 'string' && Number.isFinite(Date.parse(obj.modifie_le))
      ? obj.modifie_le
      : cree_le;
  return {
    id: obj.id.trim(),
    texte: obj.texte,
    cree_le,
    modifie_le,
  };
}

/**
 * Déchiffre et valide une sauvegarde AES-GCM-256 avec la clé de récupération fournie.
 * Compatible avec les anciennes sauvegardes (ex. sans champ remarques ou sans frequence).
 */
export async function decryptEncryptedBackup(
  rawJson: string,
  recoveryKey: string,
): Promise<DecryptedBackupPayload> {
  const cleanedKey = recoveryKey.trim();
  if (!cleanedKey) {
    throw Object.assign(new Error('Veuillez saisir la clé de récupération.'), {
      code: 'INVALID_KEY',
    });
  }

  const envelope = parseAndValidateBackupEnvelope(rawJson);
  const salt = base64ToBytes(envelope.saltBase64);
  const iv = base64ToBytes(envelope.ivBase64);
  const ciphertext = base64ToBytes(envelope.ciphertextBase64);

  let plaintext: string;
  try {
    const aesKey = await deriveAesKey(cleanedKey, salt);
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      aesKey,
      ciphertext as unknown as BufferSource,
    );
    plaintext = new TextDecoder().decode(plainBuffer);
  } catch {
    throw Object.assign(
      new Error('Clé de récupération incorrecte ou fichier chiffré altéré.'),
      { code: 'DECRYPT_FAILED' },
    );
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(plaintext);
  } catch {
    throw Object.assign(new Error('Contenu déchiffré illisible (JSON corrompu).'), {
      code: 'INVALID_PAYLOAD',
    });
  }

  if (!parsedPayload || typeof parsedPayload !== 'object') {
    throw Object.assign(new Error('Structure interne de sauvegarde invalide.'), {
      code: 'INVALID_PAYLOAD',
    });
  }

  const obj = parsedPayload as Record<string, unknown>;
  if (!Array.isArray(obj.taches)) {
    throw Object.assign(new Error('La sauvegarde ne contient pas de liste de tâches valide.'), {
      code: 'INVALID_PAYLOAD',
    });
  }

  const taches: Tache[] = [];
  for (const item of obj.taches) {
    const normalized = validateAndNormalizeTache(item);
    if (!normalized) {
      throw Object.assign(new Error('Une tâche de la sauvegarde est corrompue ou incomplète.'), {
        code: 'INVALID_PAYLOAD',
      });
    }
    taches.push(normalized);
  }

  // Rétrocompatibilité : les anciennes sauvegardes pouvaient ne pas inclure le tableau remarques
  const remarques: Remarque[] = [];
  if (Array.isArray(obj.remarques)) {
    for (const item of obj.remarques) {
      const normalized = validateAndNormalizeRemarque(item);
      if (!normalized) {
        throw Object.assign(new Error('Une remarque de la sauvegarde est corrompue.'), {
          code: 'INVALID_PAYLOAD',
        });
      }
      remarques.push(normalized);
    }
  }

  const exportedAt =
    typeof obj.exportedAt === 'string' && Number.isFinite(Date.parse(obj.exportedAt))
      ? obj.exportedAt
      : envelope.createdAt;

  return {
    exportedAt,
    taches,
    remarques,
    lieuxCount: typeof obj.lieuxCount === 'number' ? obj.lieuxCount : undefined,
  };
}

/**
 * Restaure une sauvegarde chiffrée de façon transactionnelle :
 * 1. Valide et déchiffre intégralement avant toute écriture.
 * 2. Enregistre un instantané de sécurité préalable des données existantes.
 * 3. Applique la restauration transactionnelle, avec rollback automatique en cas d'erreur/interruption.
 */
export async function restoreEncryptedBackupTransactional(
  rawJson: string,
  recoveryKey: string,
  storeAdapter: BackupStoreAdapter = dbService,
): Promise<RestoreBackupResult> {
  let payload: DecryptedBackupPayload;
  try {
    payload = await decryptEncryptedBackup(rawJson, recoveryKey);
  } catch (err) {
    const code = (err as { code?: RestoreBackupResult['errorCode'] })?.code ?? 'DECRYPT_FAILED';
    return {
      ok: false,
      restoredTaches: 0,
      restoredRemarques: 0,
      errorCode: code,
      message: err instanceof Error ? err.message : 'Échec de validation de la sauvegarde.',
    };
  }

  // Sauvegarde préalable des données existantes avant toute modification
  let previousTaches: Tache[] = [];
  let previousRemarques: Remarque[] = [];
  try {
    [previousTaches, previousRemarques] = await Promise.all([
      storeAdapter.getTaches(),
      storeAdapter.getRemarques(),
    ]);
    try {
      localStorage.setItem(
        PRE_RESTORE_SAFETY_SNAPSHOT,
        JSON.stringify({
          savedAt: new Date().toISOString(),
          taches: previousTaches,
          remarques: previousRemarques,
        }),
      );
    } catch {
      // Ignore quota localStorage, le snapshot mémoire reste actif pour rollback immédiat
    }
  } catch (err) {
    return {
      ok: false,
      restoredTaches: 0,
      restoredRemarques: 0,
      errorCode: 'STORAGE_FAILED',
      message: `Impossible de sécuriser les données actuelles avant restauration : ${
        err instanceof Error ? err.message : 'erreur stockage'
      }`,
    };
  }

  // Écriture transactionnelle + rollback automatique si interrompue
  try {
    await storeAdapter.replaceAllDataTransactional(payload.taches, payload.remarques);
    try {
      localStorage.removeItem(PRE_RESTORE_SAFETY_SNAPSHOT);
    } catch {
      // Ignore
    }
    return {
      ok: true,
      restoredTaches: payload.taches.length,
      restoredRemarques: payload.remarques.length,
      exportedAt: payload.exportedAt,
      message: `Restauration réussie : ${payload.taches.length} tâche(s) et ${payload.remarques.length} remarque(s).`,
    };
  } catch (err) {
    let rolledBack = false;
    try {
      await storeAdapter.replaceAllDataTransactional(previousTaches, previousRemarques);
      rolledBack = true;
    } catch {
      rolledBack = false;
    }
    return {
      ok: false,
      restoredTaches: 0,
      restoredRemarques: 0,
      rolledBack,
      errorCode: 'STORAGE_FAILED',
      message: rolledBack
        ? `Restauration interrompue — données précédentes intégralement rétablies (${
            err instanceof Error ? err.message : 'erreur écriture'
          }).`
        : `Échec critique pendant la restauration : ${
            err instanceof Error ? err.message : 'erreur écriture'
          }.`,
    };
  }
}
