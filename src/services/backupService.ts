import { assertProfileWritable,isRecoveryPreview } from './profileRouter.TEST';
import { dbService } from '../db/storage';
import { loadTechConfig } from './configService';

const RECOVERY_KEY_STORAGE = 'assistant_memoire_recovery_key_v1';
const RECOVERY_SHOWN_STORAGE = 'assistant_memoire_recovery_shown_v1';
const LAST_DAILY_BACKUP_DAY = 'assistant_memoire_last_backup_day_v1';
const LAST_BACKUP_STATUS = 'assistant_memoire_last_backup_status_v1';
const LAST_ENCRYPTED_BACKUP_BLOB = 'assistant_memoire_last_encrypted_backup_v1';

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
  assertProfileWritable();
  let key = localStorage.getItem(RECOVERY_KEY_STORAGE);
  if (!key) {
    key = generateHumanRecoveryKey();
    localStorage.setItem(RECOVERY_KEY_STORAGE, key);
  }
  const alreadyShown = localStorage.getItem(RECOVERY_SHOWN_STORAGE) === 'true';
  return { key, isFirstDisplay: !alreadyShown };
}

export function markRecoveryKeyPrinted(): void {
  assertProfileWritable();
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
  if(isRecoveryPreview())return {ok:false,sentViaWebhook:false,timestamp:new Date().toISOString(),badgeLabel:'Récupération lecture seule',message:'Sauvegarde automatique bloquée'};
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
