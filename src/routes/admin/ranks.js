import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../authz/middleware.js';
import { setFlash } from '../../auth/flash.js';
import { authorityOf, canGrantPermissions, canManageRank, PERMISSION_INFO, PERMISSIONS, permissionsOf } from '../../authz/permissions.js';
import { logAudit } from '../../models/audit.js';
import { createRank, deleteRank, findRank, listRanks, moveRank, neighborRank, rankNameTaken, updateRank } from '../../models/ranks.js';

const ID = /^[1-9][0-9]{0,9}$/;
const NOT_FOUND = { title: 'Page introuvable' };
const FORBIDDEN = { title: 'Accès refusé' };
const NAME_TAKEN = 'Ce nom de grade est déjà utilisé.';
const POSITION_ERROR = 'La position est invalide.';
const LAST_RANK = 'Impossible de supprimer le dernier grade.';
const PERMISSION_ERROR = 'Une permission est inconnue.';

const NameSchema = z.string('Le nom est invalide.').trim().min(1, 'Le nom est obligatoire.')
  .max(40, 'Le nom ne doit pas dépasser 40 caractères.');

const deny = (res, status = 403) => res.page(status === 404 ? 'errors/404' : 'errors/403', status === 404 ? NOT_FOUND : FORBIDDEN, status);
const auditRank = (req, action, id, details) =>
  logAudit(req.app.locals.db, { actorId: req.user.id, action, target: `rank:${id}`, details, ip: req.ip });

// Cases à cocher : absente, une valeur ou une liste ; renvoie null si le format est invalide.
function readPermissions(body) {
  const raw = body.permissions ?? [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.every((p) => typeof p === 'string') ? [...new Set(list)] : null;
}

const inOrder = (perms) => PERMISSIONS.filter((p) => perms.includes(p));

function renderForm(req, res, { values, errors = {}, target = null, action }, status = 200) {
  const held = permissionsOf(req.user);
  const readOnly = target ? target.permissions.filter((p) => PERMISSIONS.includes(p) && !held.has(p)) : [];
  res.page('admin/ranks/form', { title: target ? 'Modifier le grade' : 'Nouveau grade', values, errors, target, action,
    grantable: PERMISSIONS.filter((p) => held.has(p)), readOnly, permissionInfo: PERMISSION_INFO,
    maxPosition: listRanks(req.app.locals.db).length + 1 }, status);
}

// Charge un grade gérable ; inconnu et hors autorité donnent le même 404 (`strict` : 403 pour un grade existant).
const loadRank = ({ strict = false } = {}) => (req, res, next) => {
  const found = ID.test(req.params.id) ? findRank(req.app.locals.db, Number(req.params.id)) : undefined;
  if (!found) return deny(res, 404);
  if (!canManageRank(req.user, found)) return deny(res, strict ? 403 : 404);
  req.rank = found;
  return next();
};

export function rankRoutes() {
  const router = Router();
  router.use('/grades', requirePermission('ranks.manage'));

  router.get('/grades', (req, res) => {
    const all = listRanks(req.app.locals.db);
    const ranks = all.map((r, i) => ({ ...r, manageable: canManageRank(req.user, r),
      canMoveUp: i < all.length - 1 && canManageRank(req.user, all[i + 1]),
      canMoveDown: i > 0 && canManageRank(req.user, all[i - 1]) })).reverse();
    res.page('admin/ranks/list', { title: 'Grades', ranks, permissionInfo: PERMISSION_INFO });
  });

  router.get('/grades/nouveau', (req, res) => renderForm(req, res, {
    values: { name: '', position: '', permissions: [] }, action: '/admin/grades/nouveau' }));

  router.post('/grades/nouveau', (req, res) => {
    const { db } = req.app.locals;
    const action = '/admin/grades/nouveau';
    const body = req.body ?? {};
    const perms = readPermissions(body);
    const values = { name: typeof body.name === 'string' ? body.name : '', position: typeof body.position === 'string' ? body.position : '',
      permissions: perms ?? [] };
    const errors = {};
    const name = NameSchema.safeParse(body.name);
    if (!name.success) errors.name = name.error.issues[0].message;
    if (!ID.test(values.position)) errors.position = POSITION_ERROR;
    if (!perms || !perms.every((p) => PERMISSIONS.includes(p))) errors.permissions = PERMISSION_ERROR;
    if (Object.keys(errors).length) return renderForm(req, res, { values, errors, action }, 400);
    const position = Number(values.position);
    if (position >= authorityOf(req.user) || !canGrantPermissions(req.user, perms)) return deny(res);
    const outcome = db.transaction(() => {
      if (position > listRanks(db).length + 1) return { errors: { position: POSITION_ERROR } };
      if (rankNameTaken(db, name.data)) return { errors: { name: NAME_TAKEN } };
      const id = createRank(db, { name: name.data, position, permissions: inOrder(perms) });
      auditRank(req, 'rank.create', id, `${name.data} (position ${position})`);
      return {};
    })();
    if (outcome.errors) return renderForm(req, res, { values, errors: outcome.errors, action }, 400);
    setFlash(req, 'success', 'Grade créé.');
    return res.redirect('/admin/grades');
  });

  router.get('/grades/:id/modifier', loadRank(), (req, res) => renderForm(req, res, {
    values: { name: req.rank.name, position: '', permissions: req.rank.permissions },
    target: req.rank, action: `/admin/grades/${req.rank.id}/modifier` }));

  router.post('/grades/:id/modifier', loadRank(), (req, res) => {
    const { db } = req.app.locals;
    const action = `/admin/grades/${req.rank.id}/modifier`;
    const body = req.body ?? {};
    const perms = readPermissions(body);
    const values = { name: typeof body.name === 'string' ? body.name : '', position: '', permissions: perms ?? [] };
    const errors = {};
    const name = NameSchema.safeParse(body.name);
    if (!name.success) errors.name = name.error.issues[0].message;
    if (!perms || !perms.every((p) => PERMISSIONS.includes(p))) errors.permissions = PERMISSION_ERROR;
    if (Object.keys(errors).length) return renderForm(req, res, { values, errors, target: req.rank, action }, 400);
    const outcome = db.transaction(() => {
      const fresh = findRank(db, req.rank.id);
      if (!fresh || !canManageRank(req.user, fresh)) return { status: 404 };
      // Seules les permissions détenues par l'acteur sont modifiables ; les autres restent telles quelles.
      const held = permissionsOf(req.user);
      if (!canGrantPermissions(req.user, perms.filter((p) => !fresh.permissions.includes(p)))) return { status: 403 };
      const next = inOrder([...fresh.permissions.filter((p) => !held.has(p)), ...perms.filter((p) => held.has(p))]);
      if (rankNameTaken(db, name.data, fresh.id)) return { errors: { name: NAME_TAKEN } };
      const added = next.filter((p) => !fresh.permissions.includes(p));
      const removed = fresh.permissions.filter((p) => !next.includes(p));
      const changes = [fresh.name !== name.data && `nom ${fresh.name} → ${name.data}`, added.length && `+${added.join(', +')}`,
        removed.length && `-${removed.join(', -')}`].filter(Boolean).join(' ; ');
      if (!changes) return { unchanged: true };
      updateRank(db, fresh.id, { name: name.data, permissions: next });
      auditRank(req, 'rank.update', fresh.id, `${name.data} : ${changes}`);
      return {};
    })();
    if (outcome.status) return deny(res, outcome.status);
    if (outcome.errors) return renderForm(req, res, { values, errors: outcome.errors, target: req.rank, action }, 400);
    setFlash(req, 'success', outcome.unchanged ? 'Aucune modification.' : 'Grade modifié.');
    return res.redirect('/admin/grades');
  });

  for (const [path, direction] of [['monter', 'up'], ['descendre', 'down']]) {
    router.post(`/grades/:id/${path}`, loadRank({ strict: true }), (req, res) => {
      const { db } = req.app.locals;
      const status = db.transaction(() => {
        const fresh = findRank(db, req.rank.id);
        if (!fresh) return 404;
        const other = neighborRank(db, fresh, direction);
        if (!canManageRank(req.user, fresh) || (other && !canManageRank(req.user, other))) return 403;
        if (!other || !moveRank(db, fresh.id, direction)) return -1;
        auditRank(req, 'rank.move', fresh.id, `${fresh.name} ↔ ${other.name}`);
        return 0;
      })();
      if (status > 0) return deny(res, status);
      if (status < 0) setFlash(req, 'error', 'Déplacement impossible.');
      else setFlash(req, 'success', 'Grade déplacé.');
      return res.redirect('/admin/grades');
    });
  }

  const destinations = (req) => listRanks(req.app.locals.db).filter((r) => r.id !== req.rank.id && canManageRank(req.user, r));

  const isLast = (req) => listRanks(req.app.locals.db).length < 2;

  router.get('/grades/:id/supprimer', loadRank({ strict: true }), (req, res) => {
    const last = isLast(req);
    res.page('admin/ranks/delete', { title: 'Supprimer le grade', rank: req.rank, destinations: destinations(req),
      error: last ? LAST_RANK : null, last });
  });

  router.post('/grades/:id/supprimer', loadRank({ strict: true }), (req, res) => {
    const { db } = req.app.locals;
    const raw = req.body?.target_rank_id;
    const refuse = (error) => res.page('admin/ranks/delete', { title: 'Supprimer le grade', rank: req.rank,
      destinations: destinations(req), error, last: isLast(req) }, 400);
    if (isLast(req)) return refuse(LAST_RANK);
    if (typeof raw !== 'string' || !ID.test(raw)) return refuse('Choisissez le grade de destination des agents.');
    const outcome = db.transaction(() => {
      const fresh = findRank(db, req.rank.id);
      const target = findRank(db, Number(raw));
      if (!fresh) return { status: 404 };
      if (!target || target.id === fresh.id) return { error: 'Le grade de destination est invalide.' };
      if (!canManageRank(req.user, fresh) || !canManageRank(req.user, target)) return { status: 403 };
      deleteRank(db, fresh.id, target.id);
      auditRank(req, 'rank.delete', fresh.id, `${fresh.name} → agents vers ${target.name}`);
      return {};
    })();
    if (outcome.status) return deny(res, outcome.status);
    if (outcome.error) return refuse(outcome.error);
    setFlash(req, 'success', 'Grade supprimé.');
    return res.redirect('/admin/grades');
  });

  return router;
}
