import { Router } from 'express';
import { requireAuth } from '../authz/middleware.js';
import { announcementPage } from '../models/announcements.js';

export function agentRoutes() {
  const router = Router();
  router.get('/agent', requireAuth, (req, res) => res.page('agent/home', { title: 'Espace agent' }));
  router.get('/agent/annonces', requireAuth, (req, res) => {
    const pager = announcementPage(req.app.locals.db, 'all', req.query.page);
    res.page('agent/announcements', { title: 'Annonces', pager, basePath: '/agent/annonces' });
  });
  return router;
}
