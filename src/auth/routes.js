import { Router } from 'express';
import { verifyPassword, verifyDummy } from './passwords.js';
import { isLocked, registerFailure, registerSuccess } from './lockout.js';
import { startSession, destroySession } from './sessions.js';
import { findUserByEmail, loadSessionUser } from '../models/users.js';
import { hasPermission } from '../authz/permissions.js';
import { logAudit } from '../models/audit.js';

const GENERIC_ERROR = 'Identifiants invalides.';
const MAX_EMAIL = 254;
const MAX_PASSWORD = 128;

const isValidInput = (email, password) => typeof email === 'string' && email.length > 0 && email.length <= MAX_EMAIL
  && typeof password === 'string' && password.length > 0 && password.length <= MAX_PASSWORD;

// Renvoie l'utilisateur si les identifiants sont corrects ; tous les échecs coûtent une vérification Argon2.
async function checkCredentials(db, email, password) {
  if (!isValidInput(email, password)) {
    await verifyDummy('');
    return null;
  }
  const user = findUserByEmail(db, email);
  if (!user) {
    await verifyDummy(password);
    return null;
  }
  if (!user.active || isLocked(user, Date.now())) {
    await verifyDummy(password);
    return null;
  }
  if (await verifyPassword(user.password_hash, password)) return user;
  registerFailure(db, user);
  logAudit(db, { actorId: user.id, action: 'auth.login_failed' });
  return null;
}

export function authRoutes({ loginLimiter, pageLimiter }) {
  const router = Router();

  router.get('/connexion', pageLimiter, (req, res) => {
    if (req.user) return res.redirect('/agent');
    if (!req.session) startSession(req, res, { state: 'anon' });
    return res.page('auth/login', { title: 'Connexion' });
  });

  router.post('/connexion', loginLimiter, async (req, res, next) => {
    try {
      const { db } = req.app.locals;
      const email = req.body?.email;
      const user = await checkCredentials(db, email, req.body?.password);
      if (!user) {
        return res.page('auth/login', { title: 'Connexion', error: GENERIC_ERROR,
          email: typeof email === 'string' ? email.slice(0, MAX_EMAIL) : '' }, 401);
      }
      registerSuccess(db, user);
      const sessionUser = loadSessionUser(db, user.id);
      const needs2fa = sessionUser.totp_enabled || hasPermission(sessionUser, 'admin.access');
      startSession(req, res, { userId: user.id, state: needs2fa ? 'pending_2fa' : 'authenticated' });
      logAudit(db, { actorId: user.id, action: 'auth.login', ip: req.ip });
      return res.redirect(needs2fa ? '/connexion/2fa' : '/agent');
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
