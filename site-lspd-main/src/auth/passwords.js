import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import argon2 from 'argon2';

const OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const MIN_LENGTH = 12;
const MAX_LENGTH = 128;
const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

export function parsePasswordList(text) {
  return new Set(text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
}

const COMMON = parsePasswordList(readFileSync(new URL('./common-passwords.txt', import.meta.url), 'utf8'));

const isUsable = (plain) => typeof plain === 'string' && plain.length <= MAX_LENGTH;

export async function hashPassword(plain) {
  if (!isUsable(plain)) throw new Error(`Mot de passe invalide (maximum ${MAX_LENGTH} caractères).`);
  return argon2.hash(plain, OPTIONS);
}

// Calculé dès le chargement : le premier email inconnu coûte autant qu'une vraie vérification.
const dummyHash = hashPassword('mot-de-passe-factice-lspd');
dummyHash.catch(() => {}); // évite un unhandledRejection au démarrage ; verifyDummy relève l'erreur

export async function verifyPassword(hash, plain) {
  if (!isUsable(plain)) return false;
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

// Même coût qu'une vraie vérification, pour ne pas révéler qu'un email est inconnu.
export async function verifyDummy(plain) {
  await verifyPassword(await dummyHash, plain);
  return false;
}

export function validateNewPassword(plain, { email = '' } = {}) {
  if (typeof plain !== 'string' || plain.length < MIN_LENGTH) return `Le mot de passe doit contenir au moins ${MIN_LENGTH} caractères.`;
  if (plain.length > MAX_LENGTH) return `Le mot de passe ne doit pas dépasser ${MAX_LENGTH} caractères.`;
  const lower = plain.toLowerCase();
  if (COMMON.has(lower)) return 'Ce mot de passe est trop courant.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 3 && lower.includes(local)) return "Le mot de passe ne doit pas contenir l'identifiant de votre email.";
  return null;
}

export function generateTempPassword() {
  let out = '';
  for (let i = 0; i < 16; i++) out += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  return out;
}
