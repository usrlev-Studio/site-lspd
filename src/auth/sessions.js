import { createHash, randomBytes } from 'node:crypto';
import { loadSessionUser } from '../models/users.js';
import { newCsrfToken } from './csrf.js';

const ANON_TTL_MS = 3_600_000;
const PENDING_2FA_TTL_MS = 600_000;
const IDLE_TTL_MS = 2 * 3_600_000;
const ABSOLUTE_TTL_MS = 12 * 3_600_000;
const TOUCH_INTERVAL_MS = 60_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const cookieSpec = (config) => ({ name: config.cookieSecure ? '__Host-lspd_sid' : 'lspd_sid',
  options: { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' } });

function readToken(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i !== -1 && part.slice(0, i).trim() === name) {
      const value = part.slice(i + 1).trim();
      return TOKEN_RE.test(value) ? value : undefined;
    }
  }
  return undefined;
}

const isExpired = (row, now) => {
  if (row.state === 'authenticated') return now - row.last_seen_at > IDLE_TTL_MS || now - row.created_at > ABSOLUTE_TTL_MS;
  return now - row.created_at > (row.state === 'pending_2fa' ? PENDING_2FA_TTL_MS : ANON_TTL_MS);
};

export function sessionMiddleware({ db, config }) {
  const spec = cookieSpec(config);
  const find = db.prepare('SELECT * FROM sessions WHERE id_hash = ?');
  const remove = db.prepare('DELETE FROM sessions WHERE id_hash = ?');
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?');

  return (req, res, next) => {
    res.locals.user = undefined;
    res.locals.csrfToken = undefined;
    const token = readToken(req, spec.name);
    const row = token && find.get(sha256(token));
    if (!row) return next();
    const now = Date.now();
    if (isExpired(row, now)) {
      remove.run(row.id_hash);
      return next();
    }
    if (row.state !== 'anon') {
      const user = loadSessionUser(db, row.user_id);
      if (!user?.active) {
        remove.run(row.id_hash);
        return next();
      }
      if (row.state === 'authenticated') {
        req.user = user;
        res.locals.user = user;
        res.set('Cache-Control', 'no-store');
        if (now - row.last_seen_at > TOUCH_INTERVAL_MS) touch.run(now, row.id_hash);
      }
    }
    req.session = { idHash: row.id_hash, state: row.state, csrfToken: row.csrf_token, userId: row.user_id,
      pendingTotpEnc: row.pending_totp_enc, flash: row.flash };
    res.locals.csrfToken = row.csrf_token;
    return next();
  };
}

// Supprime l'éventuelle session courante et en crée une nouvelle (nouvel identifiant, nouveau jeton CSRF).
export function startSession(req, res, { userId = null, state }) {
  const { db, config } = req.app.locals;
  const spec = cookieSpec(config);
  if (req.session) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(req.session.idHash);
  const token = randomBytes(32).toString('base64url');
  const csrfToken = newCsrfToken();
  const now = Date.now();
  const idHash = sha256(token);
  db.prepare('INSERT INTO sessions (id_hash, user_id, state, csrf_token, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(idHash, userId, state, csrfToken, now, now);
  res.cookie(spec.name, token, spec.options);
  req.session = { idHash, state, csrfToken, userId };
  res.locals.csrfToken = csrfToken;
}

export function destroySession(req, res) {
  const { db, config } = req.app.locals;
  const spec = cookieSpec(config);
  if (req.session) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(req.session.idHash);
  res.clearCookie(spec.name, spec.options);
  req.session = undefined;
  req.user = undefined;
  res.locals.user = undefined;
  res.locals.csrfToken = undefined;
}

// Secret TOTP en attente de confirmation (déjà chiffré) ; null pour l'effacer.
export function setPendingTotp(req, encrypted) {
  req.app.locals.db.prepare('UPDATE sessions SET pending_totp_enc = ? WHERE id_hash = ?').run(encrypted, req.session.idHash);
  req.session.pendingTotpEnc = encrypted;
}

export function destroyUserSessions(db, userId, { exceptIdHash = '' } = {}) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?').run(userId, exceptIdHash);
}

export function purgeExpiredSessions(db) {
  const now = Date.now();
  db.prepare(`DELETE FROM sessions WHERE
    (state = 'authenticated' AND (last_seen_at < ? OR created_at < ?)) OR (state = 'anon' AND created_at < ?) OR (state = 'pending_2fa' AND created_at < ?)`)
    .run(now - IDLE_TTL_MS, now - ABSOLUTE_TTL_MS, now - ANON_TTL_MS, now - PENDING_2FA_TTL_MS);
}
