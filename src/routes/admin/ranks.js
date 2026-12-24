import { Router } from 'express';
import { z } from 'zod';
import { setFlash } from '../../auth/flash.js';
import { PERMISSION_INFO, PERMISSIONS } from '../../authz/permissions.js';
import { logAudit } from '../../models/audit.js';
import { createRank, deleteRank, findRank, listRanks, moveRank, neighborRank, rankNameTaken, updateRank } from '../../models/ranks.js';

const ID = /^[1-9][0-9]{0,9}$/;
const NOT_FOUND = { title: 'Page introuvable' };
const NAME_TAKEN = 'Ce nom de grade est déjà utilisé.';
const POSITION_ERROR = 'La position est invalide.';
const LAST_RANK = 'Impossible de supprimer le dernier grade.';
const PERMISSION_ERROR = 'Une permission est inconnue.';

const NameSchema = z.string('Le nom est invalide.').trim().min(1, 'Le nom est obligatoire.')
  .max(40, 'Le nom ne doit pas dépasser 40 caractères.');

const notFound = (res) => res.page('errors/404', NOT_FOUND, 404);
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
  res.page('admin/ranks/form', { title: target ? 'Modifier le grade' : 'Nouveau grade', values, errors, target, action,
    permissions: PERMISSIONS, permissionInfo: PERMISSION_INFO, maxPosition: listRanks(req.app.locals.db).length + 1 }, status);
}

// Charge le grade ; identifiant inconnu ou invalide : 404.
const loadRank = (req, res, next) => {
  const found = ID.test(req.params.id) ? findRank(req.app.locals.db, Number(req.params.id)) : undefined;
  if (!found) return notFound(res);
  req.rank = found;
  return next();
};

// Réservé au staff (garde de /admin) : tous les grades sont gérables et toutes les permissions attribuables.
export function rankRoutes() {
  const router = Router();

  router.get('/grades', (req, res) => {
    const all = listRanks(req.app.locals.db);
    const ranks = all.map((r, i) => ({ ...r, canMoveUp: i < all.length - 1, canMoveDown: i > 0 })).reverse();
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

  router.get('/grades/:id/modifier', loadRank, (req, res) => renderForm(req, res, {
    values: { name: req.rank.name, position: '', permissions: req.rank.permissions },
    target: req.rank, action: `/admin/grades/${req.rank.id}/modifier` }));

  router.post('/grades/:id/modifier', loadRank, (req, res) => {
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
      if (!fresh) return { gone: true };
      const next = inOrder(perms);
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
    if (outcome.gone) return notFound(res);
    if (outcome.errors) return renderForm(req, res, { values, errors: outcome.errors, target: req.rank, action }, 400);
    setFlash(req, 'success', outcome.unchanged ? 'Aucune modification.' : 'Grade modifié.');
    return res.redirect('/admin/grades');
  });

  for (const [path, direction] of [['monter', 'up'], ['descendre', 'down']]) {
    router.post(`/grades/:id/${path}`, loadRank, (req, res) => {
      const { db } = req.app.locals;
      const status = db.transaction(() => {
        const fresh = findRank(db, req.rank.id);
        if (!fresh) return 404;
        const other = neighborRank(db, fresh, direction);
        if (!other || !moveRank(db, fresh.id, direction)) return -1;
        auditRank(req, 'rank.move', fresh.id, `${fresh.name} ↔ ${other.name}`);
        return 0;
      })();
      if (status > 0) return notFound(res);
      if (status < 0) setFlash(req, 'error', 'Déplacement impossible.');
      else setFlash(req, 'success', 'Grade déplacé.');
      return res.redirect('/admin/grades');
    });
  }

  const destinations = (req) => listRanks(req.app.locals.db).filter((r) => r.id !== req.rank.id);

  const isLast = (req) => listRanks(req.app.locals.db).length < 2;

  router.get('/grades/:id/supprimer', loadRank, (req, res) => {
    const last = isLast(req);
    res.page('admin/ranks/delete', { title: 'Supprimer le grade', rank: req.rank, destinations: destinations(req),
      error: last ? LAST_RANK : null, last });
  });

  router.post('/grades/:id/supprimer', loadRank, (req, res) => {
    const { db } = req.app.locals;
    const raw = req.body?.target_rank_id;
    const refuse = (error) => res.page('admin/ranks/delete', { title: 'Supprimer le grade', rank: req.rank,
      destinations: destinations(req), error, last: isLast(req) }, 400);
    if (isLast(req)) return refuse(LAST_RANK);
    if (typeof raw !== 'string' || !ID.test(raw)) return refuse('Choisissez le grade de destination des agents.');
    const outcome = db.transaction(() => {
      const fresh = findRank(db, req.rank.id);
      const target = findRank(db, Number(raw));
      if (!fresh) return { gone: true };
      if (!target || target.id === fresh.id) return { error: 'Le grade de destination est invalide.' };
      deleteRank(db, fresh.id, target.id);
      auditRank(req, 'rank.delete', fresh.id, `${fresh.name} → agents vers ${target.name}`);
      return {};
    })();
    if (outcome.gone) return notFound(res);
    if (outcome.error) return refuse(outcome.error);
    setFlash(req, 'success', 'Grade supprimé.');
    return res.redirect('/admin/grades');
  });

  return router;
}
