import { Router } from 'express';
import { z } from 'zod';
import { setFlash } from '../../auth/flash.js';
import { destroyUserSessions } from '../../auth/sessions.js';
import { disableTotp } from '../../auth/totp.js';
import { toEmail, toLoginId } from '../../auth/login-id.js';
import { generateTempPassword, hashPassword } from '../../auth/passwords.js';
import { requirePermission } from '../../authz/middleware.js';
import { canAssignRank, canManageAccount, canSetStaffRole } from '../../authz/permissions.js';
import { logAudit } from '../../models/audit.js';
import { findRank, listRanks } from '../../models/ranks.js';
import { createUpload } from '../../models/uploads.js';
import { createUser, findUserByBadge, findUserByEmail, findUserById, listUsers, loadSessionUser, updateUser } from '../../models/users.js';
import { discardFile, readImage, removeUploadQuietly } from './uploads.js';

const ID = /^[1-9][0-9]{0,9}$/;
const NOT_FOUND = { title: 'Page introuvable' };
const RANK_ERROR = 'Le grade est invalide ou supérieur à votre autorité.';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// `abort` : au-delà de 254 caractères l'expression régulière n'est pas évaluée (coût quadratique sur une longue chaîne).
const FormSchema = z.object({
  email: z.string('L\'identifiant est invalide.').trim().min(1, 'L\'identifiant est obligatoire.')
    .max(254, { message: 'L\'identifiant ne doit pas dépasser 254 caractères.', abort: true })
    .regex(EMAIL_RE, 'L\'identifiant est invalide.'),
  first_name: z.string('Le prénom est invalide.').trim().min(1, 'Le prénom est obligatoire.')
    .max(40, 'Le prénom ne doit pas dépasser 40 caractères.'),
  last_name: z.string('Le nom est invalide.').trim().min(1, 'Le nom est obligatoire.')
    .max(40, 'Le nom ne doit pas dépasser 40 caractères.'),
  badge: z.string('Le matricule est invalide.').trim().regex(/^[A-Za-z0-9-]{1,10}$/,
    'Le matricule doit contenir 1 à 10 lettres, chiffres ou tirets.'),
  rank_id: z.string('Le grade est invalide.').regex(ID, RANK_ERROR).transform(Number),
});

const isFounder = (user) => user.staff_role === 'founder';
const assignableRanks = (db, user) => listRanks(db).filter((r) => canAssignRank(user, r));
const str = (v) => (typeof v === 'string' ? v : '');

function renderForm(req, res, { values, errors = {}, target = null, action }, status = 200) {
  res.page('command/users/form', { title: target ? 'Modifier le compte' : 'Nouveau compte', values, errors, target, action,
    ranks: assignableRanks(req.app.locals.db, req.user), showStaffRole: isFounder(req.user) }, status);
}

// Rôle staff demandé : undefined = champ absent ; null = aucun ; 'admin' ; 'invalid' = valeur inconnue.
function requestedRole(body) {
  const raw = body.staff_role;
  if (raw === undefined) return undefined;
  if (raw === '') return null;
  return raw === 'admin' ? 'admin' : 'invalid';
}

// Valide le formulaire (un message par champ) ; le grade doit aussi rester dans l'autorité de l'acteur.
function readForm(req) {
  const body = req.body ?? {};
  const values = { email: str(body.email), first_name: str(body.first_name), last_name: str(body.last_name),
    badge: str(body.badge), rank_id: str(body.rank_id), staff_role: str(body.staff_role) };
  const parsed = FormSchema.safeParse({ ...values, email: toEmail(values.email) });
  const errors = {};
  if (!parsed.success) for (const issue of parsed.error.issues) errors[issue.path[0]] ??= issue.message;
  if (requestedRole(body) === 'invalid') errors.staff_role = 'Le rôle staff est invalide.';
  return Object.keys(errors).length ? { errors, values } : { data: parsed.data, values };
}

// Charge la cible ; hors autorité, soi-même, Founder ou inconnue : même 404.
function loadManageable(req, res, next) {
  const found = ID.test(req.params.id) ? loadSessionUser(req.app.locals.db, Number(req.params.id)) : undefined;
  if (!found || !canManageAccount(req.user, found)) return res.page('errors/404', NOT_FOUND, 404);
  req.managedUser = found;
  return next();
}

// Un non-Founder qui envoie un rôle staff non vide est refusé sans aucun effet.
function forbidStaffRole(req, res, next) {
  const raw = req.body?.staff_role;
  if (raw !== undefined && raw !== '' && !isFounder(req.user)) return res.page('errors/403', { title: 'Accès refusé' }, 403);
  return next();
}

// Grade assignable (si checkRank) et unicité email/matricule ; appelé avant les traitements coûteux puis
// dans la transaction (synchrone : aucune course possible avec la contrainte UNIQUE).
function accountErrors(db, actor, data, { selfId = null, checkRank = true } = {}) {
  const errors = {};
  if (checkRank) {
    const rank = findRank(db, data.rank_id);
    if (!rank || !canAssignRank(actor, rank)) errors.rank_id = RANK_ERROR;
  }
  const byEmail = findUserByEmail(db, data.email);
  if (byEmail && byEmail.id !== selfId) errors.email = 'Cet identifiant est déjà utilisé.';
  const byBadge = findUserByBadge(db, data.badge);
  if (byBadge && byBadge.id !== selfId) errors.badge = 'Ce matricule est déjà utilisé.';
  return errors;
}

const tempPasswordPage = (res, { account, password }) => {
  res.set('Cache-Control', 'no-store');
  res.page('command/users/temp-password', { title: 'Mot de passe temporaire', account, password });
};

export function userRoutes() {
  const router = Router();
  router.use('/comptes', requirePermission('users.manage'));

  router.get('/comptes', (req, res) => {
    const users = listUsers(req.app.locals.db).filter((u) => canManageAccount(req.user, u));
    res.page('command/users/list', { title: 'Comptes', users });
  });

  router.get('/comptes/nouveau', (req, res) => renderForm(req, res, {
    values: { email: '', first_name: '', last_name: '', badge: '', rank_id: '', staff_role: '' },
    action: '/commandement/comptes/nouveau' }));

  router.post('/comptes/nouveau', forbidStaffRole, async (req, res) => {
    const { db, config } = req.app.locals;
    const action = '/commandement/comptes/nouveau';
    const { data, values, errors } = readForm(req);
    if (!data) return renderForm(req, res, { values, errors, action }, 400);
    const role = requestedRole(req.body) ?? null;
    if (role && !canSetStaffRole(req.user, { id: null, staff_role: null }, role)) {
      return res.page('errors/403', { title: 'Accès refusé' }, 403);
    }
    const early = accountErrors(db, req.user, data);
    if (Object.keys(early).length) return renderForm(req, res, { values, errors: early, action }, 400);
    const password = generateTempPassword();
    const passwordHash = await hashPassword(password);
    const image = await readImage(req);
    if (image.error) return renderForm(req, res, { values, errors: { image: image.error }, action }, 400);
    let outcome;
    try {
      outcome = db.transaction(() => {
        const dup = accountErrors(db, req.user, data);
        if (Object.keys(dup).length) return { errors: dup };
        const id = createUser(db, { ...data, staff_role: role, password_hash: passwordHash, must_change_password: true });
        if (image.filename) {
          updateUser(db, id, { photo_upload_id: createUpload(db, { filename: image.filename, visibility: 'agents',
            uploadedBy: req.user.id }) });
        }
        logAudit(db, { actorId: req.user.id, action: 'user.create', target: `user:${id}`,
          details: `${data.first_name} ${data.last_name} (${data.badge})`, ip: req.ip });
        return { id };
      })();
    } catch (err) {
      if (image.filename) await discardFile(config.uploadsDir, image.filename);
      throw err;
    }
    if (outcome.errors) {
      if (image.filename) await discardFile(config.uploadsDir, image.filename);
      return renderForm(req, res, { values, errors: outcome.errors, action }, 400);
    }
    return tempPasswordPage(res, { account: data, password });
  });

  router.get('/comptes/:id/modifier', loadManageable, (req, res) => {
    const t = { ...req.managedUser, photo_upload_id: findUserById(req.app.locals.db, req.managedUser.id).photo_upload_id };
    renderForm(req, res, { target: t, action: `/commandement/comptes/${t.id}/modifier`,
      values: { email: toLoginId(t.email), first_name: t.first_name, last_name: t.last_name, badge: t.badge,
        rank_id: String(t.rank_id), staff_role: t.staff_role ?? '' } });
  });

  router.post('/comptes/:id/modifier', loadManageable, forbidStaffRole, async (req, res) => {
    const { db, config } = req.app.locals;
    const current = req.managedUser;
    const action = `/commandement/comptes/${current.id}/modifier`;
    const { data, values, errors } = readForm(req);
    if (!data) return renderForm(req, res, { values, errors, target: current, action }, 400);
    const early = accountErrors(db, req.user, data, { selfId: current.id, checkRank: data.rank_id !== current.rank_id });
    if (Object.keys(early).length) return renderForm(req, res, { values, errors: early, target: current, action }, 400);
    const image = await readImage(req);
    if (image.error) return renderForm(req, res, { values, errors: { image: image.error }, target: current, action }, 400);
    const role = requestedRole(req.body);
    let outcome;
    try {
      // Relecture dans la transaction : le compte a pu changer (grade, rôle, suppression) pendant le traitement de l'image.
      outcome = db.transaction(() => {
        const fresh = loadSessionUser(db, current.id);
        if (!fresh || !canManageAccount(req.user, fresh)) return { gone: true };
        const rankChanged = data.rank_id !== fresh.rank_id;
        const roleChanged = role !== undefined && role !== fresh.staff_role;
        if (roleChanged && !canSetStaffRole(req.user, fresh, role)) return { forbidden: true };
        const dup = accountErrors(db, req.user, data, { selfId: fresh.id, checkRank: rankChanged });
        if (Object.keys(dup).length) return { errors: dup };
        const emailChanged = data.email !== fresh.email;
        const fields = { email: data.email, first_name: data.first_name, last_name: data.last_name, badge: data.badge, rank_id: data.rank_id };
        if (roleChanged) fields.staff_role = role;
        const oldPhotoId = image.filename ? findUserById(db, fresh.id).photo_upload_id : null;
        if (image.filename) {
          fields.photo_upload_id = createUpload(db, { filename: image.filename, visibility: 'agents', uploadedBy: req.user.id });
        }
        updateUser(db, fresh.id, fields);
        if (rankChanged || roleChanged || emailChanged) destroyUserSessions(db, fresh.id);
        const changes = [rankChanged && 'grade', roleChanged && 'rôle',
          emailChanged && `email ${fresh.email} → ${data.email}`].filter(Boolean).join(', ');
        logAudit(db, { actorId: req.user.id, action: 'user.update', target: `user:${fresh.id}`,
          details: changes ? `${data.badge} : ${changes}` : data.badge, ip: req.ip });
        return { oldPhotoId };
      })();
    } catch (err) {
      if (image.filename) await discardFile(config.uploadsDir, image.filename);
      throw err;
    }
    if (outcome.gone || outcome.forbidden || outcome.errors) {
      if (image.filename) await discardFile(config.uploadsDir, image.filename);
      if (outcome.gone) return res.page('errors/404', NOT_FOUND, 404);
      if (outcome.forbidden) return res.page('errors/403', { title: 'Accès refusé' }, 403);
      return renderForm(req, res, { values, errors: outcome.errors, target: current, action }, 400);
    }
    if (outcome.oldPhotoId) removeUploadQuietly(db, config.uploadsDir, outcome.oldPhotoId);
    setFlash(req, 'success', 'Compte modifié.');
    return res.redirect('/commandement/comptes');
  });

  // Actions sur un compte gérable : `prepare` (async, hors transaction) puis `run` dans la transaction, qui coupe
  // toujours les sessions de la cible ; l'audit ne contient jamais de secret.
  const accountAction = (path, auditAction, apply, respond) => router.post(`/comptes/:id/${path}`, loadManageable, async (req, res) => {
    const { db } = req.app.locals;
    const secret = await apply.prepare?.();
    const done = db.transaction(() => {
      const fresh = loadSessionUser(db, req.managedUser.id);
      if (!fresh || !canManageAccount(req.user, fresh)) return false;
      apply.run(db, fresh.id, secret);
      destroyUserSessions(db, fresh.id);
      logAudit(db, { actorId: req.user.id, action: auditAction, target: `user:${fresh.id}`, ip: req.ip });
      return true;
    })();
    if (!done) return res.page('errors/404', NOT_FOUND, 404);
    return respond(req, res, req.managedUser, secret);
  });
  const toList = (message) => (req, res) => {
    setFlash(req, 'success', message);
    res.redirect('/commandement/comptes');
  };

  accountAction('desactiver', 'user.deactivate', { run: (db, id) => updateUser(db, id, { active: 0 }) }, toList('Compte désactivé.'));

  accountAction('reactiver', 'user.reactivate', { run: (db, id) => updateUser(db, id, { active: 1 }) }, toList('Compte réactivé.'));

  accountAction('reinitialiser-mot-de-passe', 'user.reset_password', {
    prepare: async () => {
      const password = generateTempPassword();
      return { password, hash: await hashPassword(password) };
    },
    run: (db, id, secret) => updateUser(db, id, { password_hash: secret.hash, must_change_password: 1, failed_logins: 0,
      locked_until: null }),
  }, (req, res, account, secret) => tempPasswordPage(res, { account, password: secret.password }));

  accountAction('reinitialiser-2fa', 'user.reset_2fa', {
    run: disableTotp,
  }, toList('Double authentification réinitialisée.'));

  return router;
}
