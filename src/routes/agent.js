import { Router } from 'express';
import { requireAuth } from '../authz/middleware.js';
import { canReadPage } from '../authz/permissions.js';
import { announcementPage } from '../models/announcements.js';
import { findPageBySlug, listPages } from '../models/pages.js';

const SLUG = /^[a-z0-9-]{1,90}$/;

export function agentRoutes() {
  const router = Router();
  router.get('/agent', requireAuth, (req, res) => res.page('agent/home', { title: 'Espace agent' }));
  router.get('/agent/annonces', requireAuth, (req, res) => {
    const pager = announcementPage(req.app.locals.db, 'all', req.query.page);
    res.page('agent/announcements', { title: 'Annonces', pager, basePath: '/agent/annonces' });
  });
  router.get('/agent/documents', requireAuth, (req, res) => {
    const pages = listPages(req.app.locals.db).filter((p) => canReadPage(req.user, p.min_rank_position));
    res.page('agent/documents', { title: 'Documents', pages });
  });
  // Document inconnu ou illisible : même 404.
  router.get('/agent/documents/:slug', requireAuth, (req, res) => {
    const doc = SLUG.test(req.params.slug) ? findPageBySlug(req.app.locals.db, req.params.slug) : undefined;
    if (!doc || !canReadPage(req.user, doc.min_rank_position)) {
      return res.page('errors/404', { title: 'Page introuvable' }, 404);
    }
    return res.page('agent/document', { title: doc.title, doc });
  });
  return router;
}
