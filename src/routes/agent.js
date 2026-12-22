import { Router } from 'express';
import { requireAuth } from '../authz/middleware.js';
import { canReadPage } from '../authz/permissions.js';
import { announcementPage, latestAnnouncements } from '../models/announcements.js';
import { findPageBySlug, listPages } from '../models/pages.js';
import { listRanks } from '../models/ranks.js';
import { listActiveUsersByRank } from '../models/users.js';

const SLUG = /^[a-z0-9-]{1,90}$/;
const AGENT_NEWS_COUNT = 4;

export function agentRoutes() {
  const router = Router();
  router.get('/agent', requireAuth, (req, res) => {
    const news = latestAnnouncements(req.app.locals.db, 'all', AGENT_NEWS_COUNT);
    res.page('agent/home', { title: 'Espace agent', wide: true, news });
  });
  // Le rôle staff et l'email ne quittent jamais la requête : seules les colonnes d'affichage sont copiées.
  router.get('/agent/hierarchie', requireAuth, (req, res) => {
    const { db } = req.app.locals;
    const agents = listActiveUsersByRank(db).map((u) => ({ rank_id: u.rank_id, first_name: u.first_name,
      last_name: u.last_name, badge: u.badge, photo_upload_id: u.photo_upload_id }));
    const ranks = listRanks(db).reverse().map((r) => ({ name: r.name, agents: agents.filter((a) => a.rank_id === r.id) }));
    res.page('agent/hierarchy', { title: 'Hiérarchie', ranks });
  });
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
