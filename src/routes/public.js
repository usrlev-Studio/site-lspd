import { Router } from 'express';
import { announcementPage, findAnnouncement, latestPublicAnnouncements } from '../models/announcements.js';

const ID = /^[1-9][0-9]{0,9}$/;
const HOME_NEWS_COUNT = 5;

export function publicRoutes() {
  const router = Router();
  router.get('/', (req, res) => {
    const news = latestPublicAnnouncements(req.app.locals.db, HOME_NEWS_COUNT);
    res.page('public/home', { title: 'Accueil', banner: true, news });
  });
  router.get('/actualites', (req, res) => {
    const pager = announcementPage(req.app.locals.db, 'public', req.query.page);
    res.page('public/news', { title: 'Actualités', pager, basePath: '/actualites' });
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
