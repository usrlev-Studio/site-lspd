import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto';
import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';
import { findUserById } from '../models/users.js';

const ISSUER = 'LSPD';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const TOTP_RE = /^\d{6}$/;
const TOLERANCE_SECONDS = 30; // fenêtre ±1 pas
const BACKUP_COUNT = 10;
const BACKUP_LENGTH = 10;
const BACKUP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_CODE_LENGTH = 64;

// Chiffrement AES-256-GCM : format `iv.tag.data` en base64url ; toute altération lève une erreur.
export function encryptSecret(key, secret) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(key, payload) {
  const parts = typeof payload === 'string' ? payload.split('.') : [];
  if (parts.length !== 3) throw new Error('Secret chiffré invalide.');
  const [iv, tag, data] = parts.map((p) => Buffer.from(p, 'base64url'));
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Secret chiffré invalide.');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export async function describeSecret(email, secret) {
  const otpauthUrl = generateURI({ issuer: ISSUER, label: email, secret });
  return { secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl) };
}

export const generateTotpSetup = (email) => describeSecret(email, generateSecret());

// Renvoie le pas de temps du code s'il est valide et postérieur à afterStep, sinon null.
async function matchStep(secret, code, afterStep) {
  if (!TOTP_RE.test(code)) return null;
  const options = { secret, token: code, epochTolerance: TOLERANCE_SECONDS };
  if (afterStep !== null) options.afterTimeStep = afterStep;
  try {
    const result = await verify(options);
    return result.valid ? result.timeStep : null;
  } catch {
    return null;
  }
}

// Un pas déjà utilisé est refusé ; la mise à jour conditionnelle empêche aussi le rejeu en parallèle.
export async function verifyTotp(db, user, code, key) {
  const row = findUserById(db, user.id);
  if (!row?.totp_secret_enc || typeof code !== 'string') return false;
  let secret;
  try {
    secret = decryptSecret(key, row.totp_secret_enc);
  } catch {
    return false;
  }
  const step = await matchStep(secret, code, row.totp_last_step);
  if (step === null) return false;
  return db.prepare(`UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)`)
    .run(step, user.id, step).changes === 1;
}

// Active la 2FA si `code` est valide pour le secret en attente (chiffré) ; mémorise le pas déjà consommé.
export async function enableTotp(db, userId, pendingEnc, code, key) {
  if (typeof code !== 'string') return false;
  let secret;
  try {
    secret = decryptSecret(key, pendingEnc);
  } catch {
    return false;
  }
  const step = await matchStep(secret, code, null);
  if (step === null) return false;
  db.prepare('UPDATE users SET totp_secret_enc = ?, totp_last_step = ?, updated_at = ? WHERE id = ?')
    .run(pendingEnc, step, Date.now(), userId);
  return true;
}

export function disableTotp(db, userId) {
  db.transaction(() => {
    db.prepare('UPDATE users SET totp_secret_enc = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?')
      .run(Date.now(), userId);
    db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(userId);
  })();
}

const normalizeBackup = (code) => code.replace(/[\s-]/g, '').toUpperCase();
const hashBackup = (code) => createHash('sha256').update(normalizeBackup(code)).digest('hex');

// Remplace les anciens codes ; les codes en clair ne sont renvoyés qu'ici (affichage unique).
export function generateBackupCodes(db, userId) {
  const codes = Array.from({ length: BACKUP_COUNT }, () => {
    let raw = '';
    for (let i = 0; i < BACKUP_LENGTH; i++) raw += BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)];
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  db.transaction(() => {
    db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(userId);
    const insert = db.prepare('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)');
    for (const code of codes) insert.run(userId, hashBackup(code));
  })();
  return codes;
}

export function useBackupCode(db, userId, code) {
  if (typeof code !== 'string' || code.length > MAX_CODE_LENGTH) return false;
  return db.prepare('UPDATE backup_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
    .run(Date.now(), userId, hashBackup(code)).changes === 1;
}

// Second facteur de connexion : code TOTP à 6 chiffres, sinon code de secours.
export function verifySecondFactor(db, user, code, key) {
  if (typeof code !== 'string' || code.length > MAX_CODE_LENGTH) return Promise.resolve(false);
  const trimmed = code.replace(/\s/g, '');
  return TOTP_RE.test(trimmed) ? verifyTotp(db, user, trimmed, key) : Promise.resolve(useBackupCode(db, user.id, code));
}
