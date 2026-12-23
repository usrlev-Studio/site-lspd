import { Router } from 'express';
import { verifyPassword, verifyDummy } from './passwords.js';
import { reserveAttempt, confirmSuccess, releaseAttempt } from './lockout.js';
import { startSession, destroySession } from './sessions.js';
import { verifySecondFactor } from './totp.js';
import { findUserByEmail, findUserById, loadSessionUser } from '../models/users.js';
import { setFlash } from './flash.js';
import { toEmail } from './login-id.js';
import { logAudit } from '../models/audit.js';
import { suggest2fa } from '../authz/middleware.js';
import { markWelcome } from './welcome.js';

const GENERIC_ERROR = 'Identifiants invalides.';
const GENERIC_2FA_ERROR = 'Code invalide.';
const MAX_EMAIL = 254;
const MAX_PASSWORD = 128;

const isValidInput = (email, password) => typeof email === 'string' && email.length > 0 && email.length <= MAX_EMAIL
  && typeof password === 'string' && password.length > 0 && password.length <= MAX_PASSWORD;

// Renvoie l'utilisateur si les identifiants sont corrects ; tous les échecs coûtent une vérification Argon2.
async function checkCredentials(db, email, password, ip) {
  if (!isValidInput(email, password)) {
    await verifyDummy('');
    return null;
  }
  const user = findUserByEmail(db, email);
  const reserved = user?.active ? reserveAttempt(db, user) : null;
  if (reserved === null) {
    await verifyDummy(password);
    return null;
  }
  if (await verifyPassword(user.password_hash, password)) {
    // Avec 2FA, le compteur n'est remis à zéro qu'après le second facteur.
    const settled = user.totp_secret_enc ? releaseAttempt(db, user, reserved) : confirmSuccess(db, user, reserved);
    if (settled) return user;
  }
  logAudit(db, { actorId: user.id, action: 'auth.login_failed', ip });
  return null;
}

export function authRoutes({ loginLimiter, twoFactorLimiter, pageLimiter }) {
  const router = Router();

  router.get('/connexion', pageLimiter, (req, res) => {
    if (req.user) return res.redirect('/agent');
    if (!req.session) startSession(req, res, { state: 'anon' });
    if (req.query.session === 'expiree') setFlash(req, 'error', 'Session expirée, reconnectez-vous.');
    return res.page('auth/login', { title: 'Connexion', wide: true });
  });

  router.post('/connexion', loginLimiter, async (req, res, next) => {
    try {
      const { db } = req.app.locals;
      const typed = req.body?.email;
      const user = await checkCredentials(db, toEmail(typed), req.body?.password, req.ip);
      if (!user) {
        return res.page('auth/login', { title: 'Connexion', wide: true, error: GENERIC_ERROR,
          email: typeof typed === 'string' ? typed.slice(0, MAX_EMAIL) : '' }, 401);
      }
      const sessionUser = loadSessionUser(db, user.id);
      const needs2fa = sessionUser.totp_enabled;
      startSession(req, res, { userId: user.id, state: needs2fa ? 'pending_2fa' : 'authenticated' });
      logAudit(db, { actorId: user.id, action: 'auth.login', ip: req.ip });
      if (needs2fa) return res.redirect('/connexion/2fa');
      markWelcome(req, res);
      return res.redirect(suggest2fa(sessionUser) ? '/compte/2fa/activer' : '/agent');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/connexion/2fa', pageLimiter, (req, res) => {
    if (req.session?.state !== 'pending_2fa') return res.redirect('/connexion');
    return res.page('auth/2fa', { title: 'Double authentification' });
  });

  // Chaque essai passe par le verrou du compte (réservé avant vérification) en plus du limiteur par IP.
  router.post('/connexion/2fa', twoFactorLimiter, async (req, res, next) => {
    try {
      if (req.session?.state !== 'pending_2fa') return res.redirect('/connexion');
      const { db, config } = req.app.locals;
      const user = findUserById(db, req.session.userId);
      const reserved = user?.active && user.totp_secret_enc ? reserveAttempt(db, user) : null;
      const ok = reserved !== null && verifySecondFactor(db, user, req.body?.code, config.totpKey)
        && confirmSuccess(db, user, reserved);
      if (!ok) {
        logAudit(db, { actorId: user?.id ?? null, action: 'auth.2fa_failed', ip: req.ip });
        return res.page('auth/2fa', { title: 'Double authentification', error: GENERIC_2FA_ERROR }, 401);
      }
      startSession(req, res, { userId: user.id, state: 'authenticated' });
      logAudit(db, { actorId: user.id, action: 'auth.2fa', ip: req.ip });
      markWelcome(req, res);
      return res.redirect('/agent');
    } catch (err) {
      return next(err);
    }
  });

  router.post('/deconnexion', (req, res) => {
    destroySession(req, res);
    res.redirect('/');
  });

  return router;
}
