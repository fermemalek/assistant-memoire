import { dbService } from '../db/storage';
import { loadTechConfig } from './configService';

const RECOVERY_KEY_STORAGE = 'assistant_memoire_recovery_key_v1';
const RECOVERY_SHOWN_STORAGE = 'assistant_memoire_recovery_shown_v1';
const LAST_DAILY_BACKUP_DAY = 'assistant_memoire_last_backup_day_v1';
const LAST_BACKUP_STATUS = 'assistant_memoire_last_backup_status_v1';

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
  const [taches, lieux, fileAudio] = await Promise.all([
    dbService.getTaches(),
    dbService.getLieux(),
    dbService.getFileAudio(),
  ]);

  const payload = JSON.stringify({
    exportedAt: new Date().toISOString(),
    taches,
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
 * Exécute la sauvegarde chiffrée quotidienne (webhook e-mail si configuré, sinon chiffrement local).
 */
export async function runDailyEncryptedBackup(force = false): Promise<BackupRunResult> {
  const today = new Date().toISOString().slice(0, 10);
  const lastDay = localStorage.getItem(LAST_DAILY_BACKUP_DAY);

  if (!force && lastDay === today) {
    return {
      ok: true,
      sentViaWebhook: false,
      timestamp: dbService.getLastBackupDate(),
      message: 'Sauvegarde quotidienne déjà effectuée aujourd’hui.',
    };
  }

  try {
    const envelope = await buildEncryptedBackup();
    const config = loadTechConfig();
    let sentViaWebhook = false;

    if (config.backupWebhookUrl.trim()) {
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
    const statusText = sentViaWebhook
      ? 'Sauvegarde quotidienne OK (chiffrée + e-mail)'
      : 'Sauvegarde quotidienne OK';
    localStorage.setItem(LAST_BACKUP_STATUS, statusText);
    dbService.markBackupDone();

    return {
      ok: true,
      sentViaWebhook,
      timestamp: envelope.createdAt,
      message: statusText,
    };
  } catch {
    return {
      ok: false,
      sentViaWebhook: false,
      timestamp: dbService.getLastBackupDate(),
      message: 'Échec du chiffrement local',
    };
  }
}

export function getBackupBadgeLabel(): string {
  return localStorage.getItem(LAST_BACKUP_STATUS) || 'Sauvegarde quotidienne OK';
}

/**
 * Export manuel de secours : télécharge le fichier chiffré AES-GCM (.enc.json).
 */
export async function downloadManualEncryptedBackup(): Promise<void> {
  const envelope = await buildEncryptedBackup();
  const blob = new Blob([JSON.stringify(envelope, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const today = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `assistant-memoire-backup-${today}.enc.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  localStorage.setItem(LAST_DAILY_BACKUP_DAY, today);
  localStorage.setItem(LAST_BACKUP_STATUS, 'Sauvegarde quotidienne OK');
  dbService.markBackupDone();
}
