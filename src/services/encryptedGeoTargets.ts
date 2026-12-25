// Experimental, explicit local transfer only. No startup, cloud, share-sheet, or backup hook.
// File protection is password-based AES-GCM; it is not a signature or proof of GPS origin.
import { exportLocalGeoTargets, previewLocalGeoTargets, importLocalGeoTargets,
  type GeoImportPreview } from './geoTargetPortability';

const FORMAT = 'assistant-memoire-encrypted-local-geo-targets';
const KDF = 'PBKDF2-HMAC-SHA256';
const ALGORITHM = 'AES-GCM-256';
const ITERATIONS = 600_000; // Fixed v1 parameters - no untrusted work factor accepted.
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 2 * 1024 * 1024; // Matches the C4 bounded inner envelope.
const MAX_CIPHER_BYTES = MAX_PLAINTEXT_BYTES + TAG_BYTES;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_CIPHER_BYTES / 3);
const MAX_FILE_CHARS = MAX_BASE64_LENGTH + 1024;

interface Header {
  format: typeof FORMAT;
  version: 1;
  algorithm: typeof ALGORITHM;
  kdf: typeof KDF;
  iterations: typeof ITERATIONS;
  salt: string;
  iv: string;
}
interface EncryptedEnvelope extends Header { ciphertext: string }
export interface EncryptedGeoImportPreview extends GeoImportPreview {
  encryptedFileDigest: string;
}

const encoder = new TextEncoder();
function buffer(bytes: Uint8Array): BufferSource { return bytes as unknown as BufferSource; }

function validatePassword(password: string) {
  if (typeof password !== 'string' || password.length > 256 || [...password].length < 12
    || password.trim().length === 0 || encoder.encode(password).byteLength > 256) {
    throw new Error('Mot de passe requis : 12 caractères minimum et 256 octets maximum.');
  }
}
function requireCrypto() {
  if (!globalThis.crypto?.subtle || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('Chiffrement local indisponible. Aucun export en clair ne sera proposé.');
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  // Avoid argument limits on larger files.
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
function fromBase64(value: unknown, maxLength: number, expectedBytes?: number): Uint8Array {
  if (typeof value !== 'string' || !value.length || value.length > maxLength || value.length % 4
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Encodage du fichier GPS non valide.');
  let bytes: Uint8Array;
  try {
    const binary = atob(value);
    bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch { throw new Error('Encodage du fichier GPS non valide.'); }
  if (toBase64(bytes) !== value || (expectedBytes !== undefined && bytes.length !== expectedBytes)) {
    throw new Error('Encodage du fichier GPS non valide.');
  }
  return bytes;
}

function header(salt: string, iv: string): Header {
  return { format: FORMAT, version: 1, algorithm: ALGORITHM, kdf: KDF,
    iterations: ITERATIONS, salt, iv };
}
function associatedData(value: Header): Uint8Array {
  // Same deterministic order under both export and import. Authenticates format and keys.
  return encoder.encode(JSON.stringify(header(value.salt, value.iv)));
}
async function keyFor(password: string, salt: Uint8Array, usage: 'encrypt' | 'decrypt') {
  const bytes = encoder.encode(password);
  try {
    const rawKey = await crypto.subtle.importKey('raw', buffer(bytes), 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: buffer(salt), iterations: ITERATIONS },
      rawKey, { name: 'AES-GCM', length: 256 }, false, [usage],
    );
  } finally { bytes.fill(0); }
}

function parseEnvelope(text: string) {
  if (typeof text !== 'string' || !text.length || text.length > MAX_FILE_CHARS
    || encoder.encode(text).byteLength > MAX_FILE_CHARS) throw new Error('Fichier GPS trop volumineux ou invalide.');
  let input: unknown;
  try { input = JSON.parse(text); } catch { throw new Error('Fichier GPS chiffré illisible.'); }
  const fields = ['format','version','algorithm','kdf','iterations','salt','iv','ciphertext'];
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).length !== fields.length
    || !fields.every(k => Object.prototype.hasOwnProperty.call(input, k))) {
    throw new Error('Format GPS chiffré inconnu.');
  }
  const envelope = input as EncryptedEnvelope;
  if (envelope.format !== FORMAT || envelope.version !== 1 || envelope.algorithm !== ALGORITHM
    || envelope.kdf !== KDF || envelope.iterations !== ITERATIONS) throw new Error('Paramètres GPS chiffrés non reconnus.');
  const salt = fromBase64(envelope.salt, 24, SALT_BYTES);
  const iv = fromBase64(envelope.iv, 16, IV_BYTES);
  const ciphertext = fromBase64(envelope.ciphertext, MAX_BASE64_LENGTH);
  if (ciphertext.length <= TAG_BYTES || ciphertext.length > MAX_CIPHER_BYTES) {
    throw new Error('Taille du contenu chiffré non valide.');
  }
  return { envelope, salt, iv, ciphertext };
}

async function encryptedDigest(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer(encoder.encode(text)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
}
async function decryptEnvelope(text: string, password: string): Promise<string> {
  validatePassword(password);
  requireCrypto();
  // Reject untrusted sizes and work factors BEFORE allocating cipher bytes or deriving keys.
  const { envelope, salt, iv, ciphertext } = parseEnvelope(text);
  let plain: Uint8Array | undefined;
  try {
    const key = await keyFor(password, salt, 'decrypt');
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buffer(iv),
      additionalData: buffer(associatedData(envelope)), tagLength: 128 }, key, buffer(ciphertext));
    plain = new Uint8Array(clear);
    if (plain.length > MAX_PLAINTEXT_BYTES) throw new Error('Taille invalide');
    return new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch {
    // Do not disclose passwords, decrypted text, or provider exception details.
    throw new Error('Mot de passe incorrect ou fichier GPS altéré.');
  } finally { plain?.fill(0); }
}

export async function exportEncryptedGeoTargets(
  ids: readonly string[], password: string, repeatPassword: string, acknowledged: boolean,
): Promise<string> {
  if (acknowledged !== true) throw new Error('Confirmez la création du fichier GPS local chiffré.');
  validatePassword(password);
  if (password !== repeatPassword) throw new Error('Les deux mots de passe ne correspondent pas.');
  requireCrypto();
  // Reuse C4's strictly validated selected payload IN MEMORY. It is never returned
  // to the caller in plaintext, nor saved by this path.
  const payload = encoder.encode(await exportLocalGeoTargets(ids, true));
  try {
    if (!payload.length || payload.length > MAX_PLAINTEXT_BYTES) throw new Error('Taille du contenu GPS non valide.');
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const value = header(toBase64(salt), toBase64(iv));
    const key = await keyFor(password, salt, 'encrypt');
    const ciphertext = await crypto.subtle.encrypt({ name:'AES-GCM', iv: buffer(iv),
      additionalData: buffer(associatedData(value)), tagLength: 128 }, key, buffer(payload));
    return JSON.stringify({ ...value, ciphertext: toBase64(new Uint8Array(ciphertext)) });
  } finally { payload.fill(0); }
}

export async function previewEncryptedGeoTargets(
  text: string, password: string, acknowledged: boolean,
): Promise<EncryptedGeoImportPreview> {
  if (acknowledged !== true) throw new Error('Confirmez l’ouverture locale de ce fichier GPS.');
  const inner = await decryptEnvelope(text, password);
  const preview = await previewLocalGeoTargets(inner);
  return { ...preview, encryptedFileDigest: await encryptedDigest(text) };
}

export async function importEncryptedGeoTargets(
  text: string, password: string, preview: EncryptedGeoImportPreview, acknowledged: boolean,
): Promise<{ added: number; unchanged: number }> {
  if (acknowledged !== true) throw new Error('Confirmez l’import GPS local sans remplacement.');
  // Re-authenticate on commit; no password or decrypted preview retained in service state.
  const inner = await decryptEnvelope(text, password);
  if (!preview || await encryptedDigest(text) !== preview.encryptedFileDigest) {
    throw new Error('Fichier GPS chiffré différent de celui contrôlé.');
  }
  return importLocalGeoTargets(inner, preview, true);
}
