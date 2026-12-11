import { Router } from 'express';
import { announcementPage, findAnnouncement } from '../models/announcements.js';

const ID = /^[1-9][0-9]{0,9}$/;

export function publicRoutes() {
  const router = Router();
  router.get('/', (req, res) => {
    const pager = announcementPage(req.app.locals.db, 'public', req.query.page);
    res.page('public/home', { title: 'Accueil', pager, basePath: '/' });
  });
  router.get('/annonces/:id', (req, res) => {
    const found = ID.test(req.params.id) ? findAnnouncement(req.app.locals.db, Number(req.params.id)) : undefined;
    if (!found || (found.visibility !== 'public' && !req.user)) {
      return res.page('errors/404', { title: 'Page introuvable' }, 404);
    }
    return res.page('public/announcement', { title: found.title, announcement: found });
  });
  return router;
}
