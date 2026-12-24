import { Router } from 'express';
import { requireAuth, suggest2fa } from '../authz/middleware.js';
import { hashPassword, verifyPassword, verifyDummy, validateNewPassword } from '../auth/passwords.js';
import { reserveAttempt, confirmSuccess } from '../auth/lockout.js';
import { setFlash } from '../auth/flash.js';
import { destroyUserSessions, setPendingTotp } from '../auth/sessions.js';
import { describeSecret, decryptSecret, encryptSecret, enableTotp, disableTotp, generateBackupCodes,
  generateTotpSetup } from '../auth/totp.js';
import { findUserById, loadSessionUser, updateUser } from '../models/users.js';
import { logAudit } from '../models/audit.js';
import { agentHomeLocals } from './agent.js';

const MAX_PASSWORD = 128;
const WRONG_PASSWORD = 'Mot de passe actuel incorrect.';

// Vérifie le mot de passe du compte connecté, avec le même verrou par compte que la connexion.
async function checkOwnPassword(db, user, given) {
  if (typeof given !== 'string' || given.length === 0 || given.length > MAX_PASSWORD) {
    await verifyDummy('');
    return false;
  }
  const reserved = reserveAttempt(db, user);
  if (reserved === null) {
    await verifyDummy(given);
    return false;
  }
  return await verifyPassword(user.password_hash, given) && confirmSuccess(db, user, reserved);
}

export function accountRoutes() {
  const router = Router();
  router.use('/compte', requireAuth);

  // Les données du compte sont relues : la page reflète l'état après modification.
  const accountPage = (req, res, extras = {}, status = 200) => {
    res.locals.user = loadSessionUser(req.app.locals.db, req.user.id);
    return res.page('agent/account', { title: 'Mon compte', ...extras }, status);
  };

  const passwordPage = (res, error, status = 400) =>
    res.page('auth/change-password', { title: 'Changer le mot de passe', error }, status);

  router.get('/compte', (req, res) => accountPage(req, res));

  router.get('/compte/mot-de-passe', (req, res) => passwordPage(res, undefined, 200));

  router.post('/compte/mot-de-passe', async (req, res, next) => {
    try {
      const { db } = req.app.locals;
      const user = findUserById(db, req.user.id);
      const { old_password: oldPassword, new_password: next1, confirm_password: next2 } = req.body ?? {};
      if (!req.user.must_change_password && !await checkOwnPassword(db, user, oldPassword)) {
        return passwordPage(res, WRONG_PASSWORD, 401);
      }
      if (typeof next1 !== 'string' || next1 !== next2) return passwordPage(res, 'Les deux mots de passe ne correspondent pas.');
      const invalid = validateNewPassword(next1, { email: user.email });
      if (invalid) return passwordPage(res, invalid);
      if (await verifyPassword(user.password_hash, next1)) {
        return passwordPage(res, "Le nouveau mot de passe doit différer de l'ancien.");
      }
      updateUser(db, user.id, { password_hash: await hashPassword(next1), must_change_password: 0 });
      destroyUserSessions(db, user.id, { exceptIdHash: req.session.idHash });
      logAudit(db, { actorId: user.id, action: 'account.password_changed', ip: req.ip });
      setFlash(req, 'success', 'Mot de passe modifié. Vos autres sessions ont été fermées.');
      // Après un mot de passe temporaire, la 2FA est proposée comme à la connexion.
      return res.redirect(req.user.must_change_password && suggest2fa(req.user) ? '/compte/2fa/activer' : '/compte');
    } catch (err) {
      return next(err);
    }
  });

  // Le secret en attente (chiffré) vit dans la session jusqu'à la confirmation par mot de passe + code valide.
  // Illisible (TOTP_ENC_KEY changée, valeur altérée) : null, il est alors remplacé.
  const pendingSecret = (req) => {
    if (!req.session.pendingTotpEnc) return null;
    try {
      return decryptSecret(req.app.locals.config.totpKey, req.session.pendingTotpEnc);
    } catch {
      return null;
    }
  };

  // L'activation s'affiche en fenêtre par-dessus l'accueil de l'espace agent (rendu inerte derrière).
  const setupModal = (req, res, title, locals, status = 200) =>
    res.page('agent/home', { title, ...agentHomeLocals(req.app.locals.db), modal: 'auth/2fa-setup', ...locals }, status);
  const setupPage = (req, res, setup, error, status = 200) => setupModal(req, res, 'Activer la double authentification',
    { secret: setup.secret, qrDataUrl: setup.qrDataUrl, error }, status);

  router.get('/compte/2fa/activer', async (req, res, next) => {
    try {
      const { config } = req.app.locals;
      if (req.user.totp_enabled) return res.redirect('/compte');
      const pending = pendingSecret(req);
      if (pending) return setupPage(req, res, await describeSecret(req.user.email, pending));
      const setup = await generateTotpSetup(req.user.email);
      setPendingTotp(req, encryptSecret(config.totpKey, setup.secret));
      return setupPage(req, res, setup);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/compte/2fa/activer', async (req, res, next) => {
    try {
      const { db, config } = req.app.locals;
      const pendingEnc = req.session.pendingTotpEnc;
      const pending = pendingSecret(req);
      if (req.user.totp_enabled || !pending) {
        if (pendingEnc) setPendingTotp(req, null);
        return res.redirect('/compte/2fa/activer');
      }
      const retry = async (error, status) => setupPage(req, res, await describeSecret(req.user.email, pending), error, status);
      // Le mot de passe est exigé : une session volée ne suffit pas pour enrôler son propre TOTP.
      if (!await checkOwnPassword(db, findUserById(db, req.user.id), req.body?.password)) return await retry(WRONG_PASSWORD, 401);
      const codes = db.transaction(() => {
        if (!enableTotp(db, req.user.id, pendingEnc, req.body?.code, config.totpKey)) return null;
        setPendingTotp(req, null);
        return generateBackupCodes(db, req.user.id);
      })();
      if (!codes) return await retry('Code invalide. Réessayez avec le code actuel de votre application.', 400);
      // Une session ouverte ailleurs avant l'activation n'a pas passé le second facteur : elle est fermée.
      destroyUserSessions(db, req.user.id, { exceptIdHash: req.session.idHash });
      logAudit(db, { actorId: req.user.id, action: 'account.2fa_enabled', ip: req.ip });
      return setupModal(req, res, 'Double authentification activée', { codes });
    } catch (err) {
      return next(err);
    }
  });

  // « Continuer sans 2FA » : choix retenu, l'activation n'est plus proposée aux connexions suivantes.
  router.post('/compte/2fa/passer', (req, res) => {
    const { db } = req.app.locals;
    if (req.session.pendingTotpEnc) setPendingTotp(req, null);
    if (!req.user.totp_enabled && !req.user.totp_prompt_skipped) {
      updateUser(db, req.user.id, { totp_prompt_skipped: 1 });
      logAudit(db, { actorId: req.user.id, action: 'account.2fa_skipped', ip: req.ip });
    }
    return res.redirect('/agent');
  });

  router.post('/compte/2fa/desactiver', async (req, res, next) => {
    try {
      const { db } = req.app.locals;
      if (!req.user.totp_enabled) return res.redirect('/compte');
      if (!await checkOwnPassword(db, findUserById(db, req.user.id), req.body?.password)) {
        return accountPage(req, res, { error: WRONG_PASSWORD }, 401);
      }
      disableTotp(db, req.user.id);
      destroyUserSessions(db, req.user.id, { exceptIdHash: req.session.idHash });
      logAudit(db, { actorId: req.user.id, action: 'account.2fa_disabled', ip: req.ip });
      setFlash(req, 'success', 'Double authentification désactivée.');
      return res.redirect('/compte');
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
