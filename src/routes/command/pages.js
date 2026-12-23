import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../authz/middleware.js';
import { setFlash } from '../../auth/flash.js';
import { authorityOf } from '../../authz/permissions.js';
import { logAudit } from '../../models/audit.js';
import { createPage, deletePage, findPage, listPages, updatePage } from '../../models/pages.js';
import { listRanks } from '../../models/ranks.js';

const ID = /^[1-9][0-9]{0,9}$/;
const BODY_MAX = 50_000;
const NOT_FOUND = { title: 'Page introuvable' };
const RANK_ERROR = 'Le grade minimum est invalide ou supérieur à votre autorité.';

const FormSchema = z.object({
  title: z.string('Le titre est invalide.').trim().min(1, 'Le titre est obligatoire.')
    .max(150, 'Le titre ne doit pas dépasser 150 caractères.'),
  body_md: z.string('Le contenu est invalide.').trim().min(1, 'Le contenu est obligatoire.')
    .max(BODY_MAX, 'Le contenu ne doit pas dépasser 50 000 caractères.'),
  min_rank_id: z.string().regex(/^([1-9][0-9]{0,9})?$/, RANK_ERROR).transform((v) => (v === '' ? null : Number(v))),
  sort_order: z.string().trim().regex(/^([0-9]{1,3})?$/, 'L\'ordre doit être un entier entre 0 et 999.')
    .transform((v) => (v === '' ? 0 : Number(v))),
});

// Un document est géré par un acteur si son grade minimum ne dépasse pas l'autorité de l'acteur.
const canManage = (user, page) => page.min_rank_position == null || page.min_rank_position <= authorityOf(user);
const rankChoices = (db, user) => listRanks(db).filter((r) => r.position <= authorityOf(user));

function renderForm(req, res, { values, errors = {}, page = null, action }, status = 200) {
  res.page('command/pages/form', { title: page ? 'Modifier le document' : 'Nouveau document', values, errors, page,
    action, ranks: rankChoices(req.app.locals.db, req.user), bodyMax: BODY_MAX }, status);
}

// Valide le formulaire (un message par champ) puis vérifie que le grade minimum reste dans l'autorité de l'acteur.
function readForm(req) {
  const body = req.body ?? {};
  const str = (k, d = '') => (typeof body[k] === 'string' ? body[k] : d);
  const values = { title: str('title'), body_md: str('body_md'), min_rank_id: str('min_rank_id'),
    sort_order: str('sort_order') };
  const parsed = FormSchema.safeParse(values);
  const errors = {};
  if (!parsed.success) for (const issue of parsed.error.issues) errors[issue.path[0]] ??= issue.message;
  const rankId = values.min_rank_id === '' ? null : Number(values.min_rank_id);
  if (!errors.min_rank_id && rankId !== null && !rankChoices(req.app.locals.db, req.user).some((r) => r.id === rankId)) {
    errors.min_rank_id = RANK_ERROR;
  }
  return Object.keys(errors).length ? { errors, values } : { data: parsed.data, values };
}

// Charge le document ; hors autorité ou inconnu : même 404.
function loadManageable(req, res, next) {
  const found = ID.test(req.params.id) ? findPage(req.app.locals.db, Number(req.params.id)) : undefined;
  if (!found || !canManage(req.user, found)) return res.page('errors/404', NOT_FOUND, 404);
  req.managedPage = found;
  return next();
}

export function pageRoutes() {
  const router = Router();
  router.use('/documents', requirePermission('pages.manage'));

  router.get('/documents', (req, res) => {
    const pages = listPages(req.app.locals.db).filter((p) => canManage(req.user, p));
    res.page('command/pages/list', { title: 'Documents', pages });
  });

  router.get('/documents/nouveau', (req, res) => renderForm(req, res, {
    values: { title: '', body_md: '', min_rank_id: '', sort_order: '0' }, action: '/commandement/documents/nouveau' }));

  router.post('/documents/nouveau', (req, res) => {
    const { db } = req.app.locals;
    const action = '/commandement/documents/nouveau';
    const { data, values, errors } = readForm(req);
    if (!data) return renderForm(req, res, { values, errors, action }, 400);
    db.transaction(() => {
      const id = createPage(db, { ...data, updatedBy: req.user.id });
      logAudit(db, { actorId: req.user.id, action: 'page.create', target: `page:${id}`, details: data.title, ip: req.ip });
    })();
    setFlash(req, 'success', 'Document créé.');
    return res.redirect('/commandement/documents');
  });

  router.get('/documents/:id/modifier', loadManageable, (req, res) => {
    const p = req.managedPage;
    renderForm(req, res, { page: p, action: `/commandement/documents/${p.id}/modifier`,
      values: { title: p.title, body_md: p.body_md, min_rank_id: p.min_rank_id == null ? '' : String(p.min_rank_id),
        sort_order: String(p.sort_order) } });
  });

  router.post('/documents/:id/modifier', loadManageable, (req, res) => {
    const { db } = req.app.locals;
    const current = req.managedPage;
    const action = `/commandement/documents/${current.id}/modifier`;
    const { data, values, errors } = readForm(req);
    if (!data) return renderForm(req, res, { values, errors, page: current, action }, 400);
    // Relecture dans la transaction : le document a pu être supprimé ou relevé au-dessus de l'autorité entre-temps.
    const done = db.transaction(() => {
      const fresh = findPage(db, current.id);
      if (!fresh || !canManage(req.user, fresh) || !updatePage(db, current.id, { ...data, updatedBy: req.user.id })) return false;
      logAudit(db, { actorId: req.user.id, action: 'page.update', target: `page:${current.id}`, details: data.title,
        ip: req.ip });
      return true;
    })();
    if (done) setFlash(req, 'success', 'Document modifié.');
    return done ? res.redirect('/commandement/documents') : res.page('errors/404', NOT_FOUND, 404);
  });

  router.post('/documents/:id/supprimer', loadManageable, (req, res) => {
    const { db } = req.app.locals;
    const current = req.managedPage;
    const done = db.transaction(() => {
      const fresh = findPage(db, current.id);
      if (!fresh || !canManage(req.user, fresh) || !deletePage(db, current.id)) return false;
      logAudit(db, { actorId: req.user.id, action: 'page.delete', target: `page:${current.id}`, details: current.title,
        ip: req.ip });
      return true;
    })();
    if (done) setFlash(req, 'success', 'Document supprimé.');
    return done ? res.redirect('/commandement/documents') : res.page('errors/404', NOT_FOUND, 404);
  });

  return router;
}
