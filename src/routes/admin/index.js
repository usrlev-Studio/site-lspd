import { Router } from 'express';
import { requireStaff } from '../../authz/middleware.js';
import { rankRoutes } from './ranks.js';

// Administration : réservée au staff (admin ou fondateur). Les outils ouverts par les permissions sont au Commandement.
export function adminRoutes() {
  const router = Router();
  router.use('/admin', requireStaff);
  router.get('/admin', (req, res) => {
    const count = (sql) => req.app.locals.db.prepare(sql).pluck().get();
    const stats = { agents: count('SELECT COUNT(*) FROM users WHERE active = 1'), ranks: count('SELECT COUNT(*) FROM ranks'),
      announcements: count('SELECT COUNT(*) FROM announcements') };
    res.page('admin/dashboard', { title: 'Administration', wide: true, stats });
  });
  router.use('/admin', rankRoutes());
  return router;
}
